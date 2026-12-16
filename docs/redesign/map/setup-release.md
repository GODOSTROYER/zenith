# Setup & release flows — design → code map

## Group summary
- 13 focused full-page flows (minimal top bar: `zenith` mark + project name, theme toggle, avatar/close; no project tabs). Two families: **first service** (04–04e, 33, 34, 46) and **plan / draft / release** (35a, 35b, 47, 48, 49).
- **"Draft" already exists in the model**: it is `Project.workingManifest` (`src/lib/domain/types.ts:277`), saved via `project.updateManifest` / `system.*` actions with optimistic `manifestHash` (`src/app/api/projects/[id]/payload.ts:114`). The **pending changeset** per environment is `diffManifests(deployed, working, environmentPricer(env))` (`src/lib/domain/graph.ts:272`), computed and cached server-side and shipped in the project payload as `changesets[envId]` (`payload.ts:57-66,95-97`). `Changeset` (`types.ts:514`) carries `items[]` (op, nodeName, fields before/after, explanation, costDeltaUsd, risk — `types.ts:476`), `totalCostDeltaUsd`, `projectedMonthlyUsd`, and `cost: ChangesetCost` (`types.ts:491`: `currentMonthlyUsd`, `perNodeMonthlyUsd`, `simulated`, `label`). Every "Est./Current/After/Change $/mo" in this group is wirable from that payload; no new cost engine is needed.
- **Deploy pipeline exists end to end**: `deploy.plan` (read-only, `src/lib/actions/defs/deploy.ts:157`) → `deploy.apply` (snapshots a Revision, starts engine; `deploy.ts:190`) → engine/SSE (`src/app/api/deployments/[id]/events/route.ts`) → `deploy.approve` (admin, separation of duties; `deploy.ts:320`). 04b–04e and 49 are re-skins of this.
- Replaces/extends: `/onboarding` (`src/components/screens/onboarding-flow.tsx`, step-system creates project + blueprint/import), `/p/[slug]/source` (JSON manifest editor, **not YAML**), `/p/[slug]/repository` (GitHub attach), `/platform/source` + `/platform/connections` (admin pages), `/p/[slug]/observe/drift-card.tsx` (read-only drift), `/p/[slug]/settings/connections.tsx`. `/platform/readiness` is **install/provider readiness, not release readiness** — 49 needs a new composition.
- **Biggest gaps**: (1) no release-readiness aggregate (checks must be composed from deploy.plan `blocked`/warnings, `validateManifest`, security findings, secrets presence, drift); (2) no drift remediation actions (restore / keep live) — drift is read-only by design; (3) GitHub connection is per-repository GitHub-App binding, not the org-level "authorize 2 repositories" consent the design shows; (4) cloud-account "Session expired"/"Reconnect" model does not exist (keyless connections are `pending_verification|verified|failed|revoked`); GCP/Azure are **Planned** and must not look connectable for deploys; (5) no explicit "request approval" verb (approval is implicit in `deploy.apply` on an `approvalRequired` env), no commit SHA on Revision; (6) no YAML serialisation of the manifest (js-yaml is already a dependency).

## Screens

### 04 First service  (states: 1)
- Reference: screens/04-first-service.{desktop,phone}-{light,dark}.webp; text/04-first-service.txt
- Purpose: Bring code or data into the project; review each choice before it goes live.
- Target route: `/p/[slug]/setup` — reached from 03 New project (after `project.create`) and from Canvas empty state (project with empty `workingManifest` and no `deployedRevisionId`). Leaves: `← Projects` → `/overview`; each row → next step (GitHub → 33 then 04b; PostgreSQL/Supabase/Docker → inline config sheet then 04b).
- States: single.
- Layout: minimal top bar (wordmark | project name … Share, theme, avatar) → `← Projects` back link → hero illustration (orange "+" stack with GitHub/Docker/Supabase/Postgres marks) → H1 "Add your first service" + subtitle → ChoiceList card of 4 rows (mark, title, subtitle, chevron).
- Phone: wordmark collapses to mark; illustration scales; card full width; Share stays as small outlined button.
- Existing code: `src/components/screens/onboarding/step-system.tsx` (blueprint/import/blank modes, creates project + manifest — keep the import logic, drop the 3-mode UI), `src/app/onboarding/page.tsx` (server-side blueprint pricing pattern), `src/components/sources/repository-picker.tsx`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Project name "Meridian" in top bar | `useProjectData().project.name` (`src/components/shell/project-context.tsx:71`) | EXISTS | — |
| Share button | workspace sharing `src/app/api/workspace/sharing/` (owned by team/sharing group) | EXISTS | — |
| `← Projects` | link to `/overview` | EXISTS | — |
| Import from GitHub | `system.addService` with `repo`/`ref`/`dockerfile` (`src/lib/actions/defs/system/services.ts:40`, source `{type:"git"}`) after GitHub binding (33) + `inspect` build detection (`src/app/api/platform/v1/github/inspect/route.ts:27`) | PARTIAL — needs repo-binding first and admin role (all github routes are `workspaceRole:"admin"`) | — (compose in flow) |
| Add PostgreSQL | `system.addResource {kind:"postgres", ownership:"managed"}` (`system/resources.ts:37`) | EXISTS | — |
| Connect Supabase | `system.addResource {kind:"postgres", ownership:"external", externalRef}` + `system.setSecret` for the URL (`system/secrets.ts:225`) | PARTIAL — no Supabase-specific kind/flow | `firstService.connectExternalDatabase(projectId, {provider:"supabase", name, connectionStringSecret})` → `{resourceId, secretRef}` |
| Use a Docker image | `system.addService {image}` (`services.ts:52-55`) | EXISTS | — |
| Which first-service option is available | none (all four always shown) | MISSING | none — static list; GitHub row disabled with reason when `boot.role !== "admin"` |

### 04b Review first service  (states: 1)
- Reference: screens/04b-review-first-service.*; text/04b-review-first-service.txt
- Purpose: Review the selected service, hosting and cost before deploying it.
- Target route: `/p/[slug]/setup/review?env=<envId>` — from 04 after the service is added to the draft; from 04e "Review draft". Leaves: "Simulate changes" → simulation group (60–62); "Explain" → Gimbal panel; "Change" (hosting) → 34; "View infrastructure plan" → 35b; "Edit draft" → Canvas `/p/[slug]` (or back to 04); "Deploy service" → `deploy.apply` → 04c.
- Layout: top bar; row with `← Projects` left and `Simulate changes` (outlined, play icon) + `Explain` (Gimbal mark) right; centred H1 "Review changes" + "First deployment to Production"; card: header (service mark, "Web service", `+$8/mo` in accent) → KeyValueList (Project, Source, Hosting + `Change` link, Region) → divider → (Current estimate, After deployment) → `View infrastructure plan →` → two buttons Edit draft / Deploy service (primary).
- Phone: action row compresses to "Simulate" + "Explain"; card full-width; buttons stay side by side.
- Existing code: `src/components/screens/action-confirm.tsx` + `ChangeRow` (`src/components/screens/shared.tsx`), `src/components/ui/cost-delta.tsx`, deploy confirm in `src/app/(product)/p/[slug]/deploys/` — restyle into ReviewCard.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| "First deployment to Production" | `env.name` + `!env.deployedRevisionId` (`types.ts:325`) | EXISTS | — |
| Service name + mark | `changeset.items[0].nodeName`, node kind from `workingManifest.services[]` | EXISTS | — |
| `+$8/mo` | `ChangeItem.costDeltaUsd` (`types.ts:486`) | EXISTS | — |
| Project | `project.name` | EXISTS | — |
| Source "GitHub repository" | `Service.source.type` (`git`/`image`) | EXISTS | — |
| Hosting "Zenith" | `q.connection(env.connectionId).provider` → bootstrap `connections` (`src/app/api/bootstrap/route.ts:181`) | EXISTS | — |
| Hosting `Change` | `env.setConnection` (`src/lib/actions/defs/env.ts:616`) via 34 | EXISTS | — |
| Region "us-east-1" | `env.region` / `env.target` (`types.ts:323,339`) | PARTIAL — Zenith-managed region id is `zenith-managed` (`src/lib/providers/zenith/adapter.ts:29`), not a cloud region | — (render label from provider regions list) |
| Current estimate $0/mo | `changeset.cost.currentMonthlyUsd` | EXISTS | — |
| After deployment $8/mo | `changeset.projectedMonthlyUsd` | EXISTS | — |
| Blocked / disabled reason on Deploy | `deploy.plan` → `ActionPlan.blocked`, `requiredRole` (`deploy.ts:111-146`) | EXISTS | — |
| Deploy service | `deploy.apply {environmentId}` (`deploy.ts:190`) → `data.deploymentId` | EXISTS | — |
| Simulate changes | simulation group | PARTIAL (other group) | — |
| Explain (Gimbal) | navigator `src/app/api/navigator/` | PARTIAL (other group) | — |
| Simulated-cost honesty | `changeset.cost.simulated` + `cost.label` | EXISTS | — (must render "Simulated · not billed" when true) |

### 04c Deploy first service  (states: 1; 04d / 04e are its terminal states)
- Reference: screens/04c-deploy-first-service.*; text/04c-*.txt
- Purpose: Start revision 1 and watch the health check.
- Target route: `/p/[slug]/setup/deploy/[deploymentId]` — one route renders 04c / 04d / 04e from `deployment.status`. Leaves: `← Projects`.
- Layout: centred H1 "Deploying service" + "Checking your service before it goes live." → DeploymentStatusCard (mark, name, source line, divider, dot+status, `$8 / month`) → caption "Revision 1 · Production".
- Phone: same, card full width.
- Existing code: `src/app/(product)/p/[slug]/deploys/deployment-detail.tsx`, `status.ts` (`STATUS_DOT`, `STATUS_LABEL` lines 15-37), `src/components/ui/phase-timeline.tsx`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Live status (Deploying) | `GET /api/deployments/[id]` + SSE `events` (`useEventStream`, `src/lib/client/api.ts:403`) | EXISTS | — |
| Status dot colour | `STATUS_DOT` (`deploys/status.ts:15`) | EXISTS | — |
| $8 / month | `deployment.estCostDeltaUsd` or changeset per-node cost | EXISTS | — |
| Revision 1 · Production | `deploy.apply` result `revisionNumber`, `env.name` | EXISTS | — |
| "Checking your service…" (verify phase) | `DeploymentStep.phase === "verify"` | EXISTS | — |

### 04d First service live  (states: 1)
- Reference: screens/04d-first-service-live.*
- Purpose: Show the first running service; return to projects.
- Target: same route, `status === "succeeded"`. Leaves: `Back to projects` → `/overview` (design) — recommend also "Open canvas".
- Layout: H1 "Revision 1 is live" + "Production · All health checks passed" → status card (green dot "Online") → `Back to projects`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| "Revision 1 is live" | deployment `succeeded`, revision number | EXISTS | — |
| "All health checks passed" | verify steps all `done` | EXISTS | — |
| "Online" | `succeeded` — real health on sandbox is simulated (LIMITATIONS: sandbox starts no container) | PARTIAL | — (show "Online (simulated)" when `cost.simulated`/sandbox) |
| Back to projects | link `/overview` | EXISTS | — |

### 04e First deployment stopped  (states: 1)
- Reference: screens/04e-first-deployment-stopped.*
- Purpose: Keep the draft; choose to change the service or retry.
- Target: same route, `status ∈ {failed, rolled_back, cancelled}`. Leaves: `Review draft` → 04b; `Retry deployment` → `deploy.apply` again → new deploymentId.
- Layout: H1 "Deployment stopped" + reason line ("The health check timed out. Your draft is saved.") → status card (orange dot "Stopped") → Review draft / Retry deployment.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Reason sentence | `Deployment.error` (`types.ts:421`) | EXISTS | — |
| "Your draft is saved" | true by construction: working manifest unchanged, `deployedRevisionId` not advanced | EXISTS | — |
| Retry deployment | `deploy.apply` (re-snapshots revision N+1; old failed revision stays) | EXISTS | — |
| Review draft | route to 04b | EXISTS | — |

### 33 Connect GitHub  (states: 1)
- Reference: screens/33-connect-github.*; text/33-connect-github.txt
- Purpose: Choose a repository and branch, then check how Zenith will build it.
- Target route: `/p/[slug]/setup/github` (project flow) with `returnTo`; the workspace-level entry stays `/platform/source` → restyled later. Reached from 04 "Import from GitHub", Canvas Add service → GitHub. Leaves: `← Back`/Cancel → 04; "Authorize GitHub" → github.com install (external) → `/api/platform/v1/github/callback` → back to repo/branch picker → 04b.
- Layout: top bar (no Share) → `← Back` → GitHub↔Zenith link icon pair → H1 "Connect GitHub" + subtitle → card: account row (org avatar, "team", "GitHub organization", pill "2 repositories") → permission rows ("Read code and branches — Only team/atlas-api and team/meridian-web.", "Receive push events — Notify Zenith when you push to the branch you choose.") → shield note "Zenith can't make changes to your code." → Cancel / Authorize GitHub →.
- Phone: stacked; buttons side by side full width.
- Existing code: `src/components/sources/repository-picker.tsx` (binding view, inspection, build candidates — keep logic), `src/app/(product)/p/[slug]/repository/page.tsx` (attach/detach to project), `src/app/(product)/platform/source/source-panel.tsx`, `docs/github-auth.md` (sign-in vs App are separate).
- Note: the design's single screen is a *consent* page; the real flow has a second step (repo + branch + build root). Recommend reusing the same shell for a "Choose repository & branch" step (design text: "Choose a repository and branch, then check how Zenith will build it").

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Org name / "GitHub organization" | binding `owner` (`github/binding/route.ts:36-41`); discovery session repos have owner | PARTIAL — no installation account type (org vs user) | `github.installationSummary(workspaceId)` → `{account, accountType:"organization"\|"user", repositoryCount, repositories:string[]}` |
| "2 repositories" + named repos | `GET /api/platform/v1/github/discovery?session=` (`discovery/route.ts:13`) lists repos of an install session; `GET /binding` lists bound repos | PARTIAL | same stub |
| Permission rows (read code, push events) | static; GitHub App scopes documented in `docs/platform/operations/BUILDS.md`; webhook `github/webhook/route.ts` | PARTIAL (copy only) | — (static copy, must match App manifest) |
| "Zenith can't make changes to your code" | true: read-only installation tokens (`github-auth.md` "scoped read tokens") | EXISTS | — |
| Authorize GitHub | `POST /api/platform/v1/github/binding {repository:"owner/name", returnTo}` → install URL (`binding/route.ts:50-62`); or `POST /discovery` (no repositoryId) for install-first discovery (`discovery/route.ts:27-40`) | PARTIAL — admin only; binding is per repository | `github.beginAuthorization(workspaceId, returnTo)` → `{installUrl}` (wrap discovery POST) |
| Branch choice | `GET /api/platform/v1/github/branches?bindingId=` (`branches/route.ts:12`) | EXISTS | — |
| Build check | `GET /api/platform/v1/github/inspect?ref&root` (`inspect/route.ts:27`) → BuildCandidate[] | EXISTS | — |
| Attach to project | `POST /api/platform/v1/github/project-source` (`project-source/route.ts`, used `repository/page.tsx:64-70`) | EXISTS | — |
| App not configured | `GET /binding` → `appConfigured` (`binding/route.ts:44`) | EXISTS | — (render honest "GitHub App not configured on this install") |
| Non-admin | role from `useShell().boot.role` | EXISTS | — ("Ask a workspace admin…") |

### 34 Cloud accounts  (states: 1)
- Reference: screens/34-cloud-accounts.*; text/34-cloud-accounts.txt
- Purpose: Choose who hosts your services and verify access to your cloud account.
- Target route: `/p/[slug]/cloud-accounts?env=<envId>` (project/env scoped — the design shows project name and a "Current" row, which is an environment property). Workspace variant `/workspace/cloud-accounts` without the Current row (see Open questions). Reached from 04b Hosting "Change", project toolbar hosting selector, Settings. Leaves: ✕ (close) → back; row → provider connect flow (`/platform/connections/aws` today) or `env.setConnection` when a connection exists; "Connection health" → 46.
- Layout: top bar with ✕ instead of avatar → H1 "Cloud accounts" + "Choose an account and region for hosting." → card: "Current · Zenith managed · us-east-1" → ChoiceList rows (Zenith-managed / Amazon Web Services / Google Cloud / Microsoft Azure; mark, title, subtitle, chevron) → Gimbal recommendation note → full-width outlined "Connection health" button.
- Phone: identical stack.
- Existing code: `src/components/screens/onboarding/step-provider.tsx` (provider list with availability honesty — reuse its rules), `src/app/(product)/p/[slug]/settings/connections.tsx`, `src/app/(product)/platform/connections/{page.tsx,connection-admin.tsx,aws/aws-flow.tsx}`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Current: provider · region | `env.connectionId` → connection `{provider, region}`; `env.target` | EXISTS | — |
| Provider rows + availability | bootstrap `providers[] {id, displayName, availability, tagline, regions}` (`bootstrap/route.ts:63-70`); AWS `available` only when execution-plane ready else `preview` (`src/lib/providers/aws/provider.ts:324`); GCP/Azure `planned` (`src/lib/providers/planned.ts:37-50,79`) | EXISTS | — (labels Available/Preview/Planned mandatory) |
| Provider is up right now | `GET /api/providers/[id]/health` (`src/app/api/providers/[id]/health/route.ts`) | EXISTS | — |
| Zenith-managed row | `zenithProvider` (`src/lib/providers/zenith/adapter.ts:25-35`), preflight checks substrate config | EXISTS | — |
| Connect an AWS account | `connection.createAws` (`src/lib/actions/defs/connection-aws.ts:144`) via `/platform/connections/aws/aws-flow.tsx` | EXISTS | — |
| Connect GCP / Azure | platform verbs exist (`connection-lifecycle.ts`, `createProviderConnection` `src/lib/connections/service.ts:216`) but product deploy is refused for Planned providers | PARTIAL | — (row disabled, "Planned" chip; never "Connect") |
| Select account for this env | `env.setConnection {environmentId, connectionId}` (`env.ts:616`) | EXISTS | — |
| Region choice | provider `regions[]`; `env.setTarget` (`src/lib/actions/defs/env-target.ts:130`) | EXISTS | — |
| Gimbal recommendation | `placement.recommend` (`src/lib/actions/defs/placement.ts:41`) | PARTIAL — returns placement, not this sentence | — (static copy or placement summary) |
| Connection health | → 46 | EXISTS (route) | — |

### 35a Application manifest  (states: 1)
- Reference: screens/35a-application-manifest.*; text/35a-application-manifest.txt
- Purpose: Inspect the service configuration or read the generated YAML.
- Target route: `/p/[slug]/plan/manifest?env=<envId>&node=<nodeId>` — from 35b "Open manifest". Leaves: `← Back to plan` → 35b; "Explain with Gimbal".
- Layout: back link → H1 "Application manifest" + "Production · Add object storage" (env · change title) + `Explain with Gimbal` (right) → SegmentedTabs Visual / Manifest (YAML) + file name `zenith.yaml` (mono) → two columns: left = node header (icon, name, mono id `storage`) + KeyValueList mono values (Source, Runtime, Dependencies | Scaling, Network, Secret reference) + "Advanced settings" disclosure (+); right = Hosting card (Provider, Region, Account | Planned change `Create` accent, Before, After) + shield note "Only secret names appear in the manifest. Values stay in the secret store."
- Phone: single column; hosting card below; tabs full width.
- Existing code: `src/app/(product)/p/[slug]/source/{page,working-tab,deployed-tab}.tsx` (JSON editor with validation, save through `project.updateManifest`), `src/components/ui/code-block.tsx`, inspector field renderers on the map.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Node fields (source, runtime/kind, dependencies, scaling, network, secret refs) | `workingManifest.services[]/resources[]/bindings[]`; secrets as `vault:<KEY>` refs (LIMITATIONS §Secrets) | EXISTS | — |
| "Runtime: Object storage", "Network: Private", "Scaling: On demand" | kind/size/replicas exist; "network" and "scaling mode" are not manifest fields | PARTIAL | `manifest.describeNode(manifest, nodeId)` → `{rows:{label,value}[]}` (pure, client) |
| Manifest (YAML) tab | JSON only (`source/working-tab.tsx`); `js-yaml` in `package.json:130` | MISSING | `manifest.toYaml(manifest, {nodeId?})` → `string` (pure); read-only in this screen |
| `zenith.yaml` file name | none | MISSING | — (constant; see Open questions) |
| Hosting Provider/Region/Account | env + connection | EXISTS | — |
| Planned change Create / Before / After | `ChangeItem.op` + `fields[{before,after}]` for that node | EXISTS | — |
| Advanced settings | other node fields (healthPath, port, config) | EXISTS | — |
| Explain with Gimbal | navigator | PARTIAL (other group) | — |

### 35b Infrastructure plan  (states: 1; tabs Summary / Terraform / Drift)
- Reference: screens/35b-infrastructure-plan.*; text/35b-infrastructure-plan.txt
- Purpose: Check resources, permissions and cost before deploying.
- Target route: `/p/[slug]/plan?env=<envId>&tab=summary|terraform|drift` — from 04b "View infrastructure plan", 49 "View plan", Canvas review panel. Leaves: `← Back to review`; "Open manifest" → 35a; Drift tab → 47 (or inline).
- Layout: back link → H1 "Infrastructure plan" + `Simulation` badge + subline "Production · Zenith · us-east-1" + `Open manifest` (right) → SegmentedTabs → change header ("Add object storage" / "Connect with api" / `Create` green pill) → table Resource | Before | After (name + mono address `zenith_bucket.files`) → "Deployment checks" list (Downtime, Destructive changes, Permissions, each icon + title + sentence). Right column: MonthlyEstimateCard (Current → After deployment, Change +$6/mo) + Deployment target (Provider, Region, Account, Billed by) → `Explain with Gimbal`.
- Phone: `+$6/mo` moves to subline; table becomes stacked rows; checks list; sticky bottom bar Open manifest / Ask Gimbal.
- Existing code: `src/components/screens/export-panel.tsx` (Terraform files), `src/app/api/environments/[id]/plan-steps/route.ts` (real provider plan steps), source/deployed-tab diff, `deploy.plan`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| `Simulation` badge | `changeset.cost.simulated` (sandbox/LocalStack) (`types.ts:497`) | EXISTS | — |
| Env · provider · region | env + connection | EXISTS | — |
| Change list (title, op pill) | `changeset.items[]` (op, nodeName, explanation) | EXISTS | — |
| Resource address `zenith_bucket.files` | plan steps `POST /api/environments/[id]/plan-steps` (`ProviderPlanStep`) / export bundle resource names | PARTIAL — no node→IaC address map | `plan.resourceAddresses(envId)` → `Record<nodeId, string>` |
| Before / After | `ChangeItem.fields[{before,after}]`; create = "Not provisioned" | EXISTS | — |
| Terraform tab | `GET /api/environments/[id]/export` → files; exports **deployed revision** when one exists, working copy only before first deploy (`export/route.ts:37-52`) | PARTIAL | `plan.terraformPreview(envId, {source:"working"})` → `{files, source}` (add `?source=working` to export route) |
| Drift tab | `GET /api/environments/[id]/drift` | EXISTS | — (see 47) |
| Downtime check | none; derivable from `ChangeItem.op` + node kind (replace of stateful) | MISSING | `plan.checks(changeset)` → `{id:"downtime"\|"destructive"\|"permissions", status, sentence}[]` (pure, labelled "estimate") |
| Destructive changes | `statefulDeletionBlock` in deploy (`deploy.ts:249-256`), `op === "delete"` items | PARTIAL | same stub |
| Permissions | `deploy.plan.requiredRole` + provider `accessExplanation()` / connection `grantedPermissions` (`types.ts:253`) | PARTIAL | same stub |
| Monthly estimate Current / After / Change | `cost.currentMonthlyUsd`, `projectedMonthlyUsd`, `totalCostDeltaUsd` | EXISTS | — |
| Billed by | provider = zenith → Zenith, else cloud account; `cost.simulated` → "Not billed" | EXISTS (derived) | — |
| Open manifest | → 35a | EXISTS | — |

### 46 Cloud connection health  (states: 2)
- Reference: screens/46-cloud-connection-health-state{1,2}.*; text/46-cloud-connection-health.txt
- Purpose: Check hosting permissions and reconnect an account without moving services.
- Target route: state1 `/p/[slug]/cloud-accounts/health` (or `/workspace/cloud-accounts/health`); state2 `…/health/[connectionId]`. From 34 "Connection health"; readiness check "connection expired". Leaves: `← Cloud accounts`, ✕, row chevron → state2; state2 `← Connections`, Cancel, Reconnect.
- States: state1 = list of accounts with status pills (Managed green, Expired red, Disconnected grey) + "Last checked · 09:54 UTC" + `Check again`, right aside "Deployment access" explainer. state2 = single connection detail: H1 provider, "AWS · •••• 4821", card (label, `Session expired` pill, sentence, Deployment role `ZenithDeploy` mono, "Permission details" disclosure) → Cancel / Reconnect AWS.
- Phone: aside moves under list; state2 buttons full width.
- Existing code: `src/app/(product)/platform/connections/connection-admin.tsx` (verify/rotate/revoke), `src/lib/connections/service.ts`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Account rows | product `connections` (bootstrap) + platform `listConnections` (`service.ts:161`, `ConnectionView` `:57`) | EXISTS | — |
| Status pill | product `status: connecting\|healthy\|degraded\|disconnected` (`types.ts:251`); platform `pending_verification\|verified\|failed\|revoked` (`src/lib/credentials/types.ts:194`) | PARTIAL — no "expired"; keyless OIDC has no saved session | `connections.health(workspaceId)` → `{checkedAt, accounts:{connectionId?, provider, label, availability, state:"managed"\|"ok"\|"needs_attention"\|"not_connected"\|"planned", detail}[]}` |
| Last checked | `CloudConnection.lastCheckedAt` / `ConnectionView.verifiedAt` | EXISTS | — |
| Check again | `connection.check` per connection (`connection.ts:167`) / `connection.verify` (`connection-lifecycle.ts:152`) | EXISTS (per-connection loop) | — |
| Rows for unconnected providers (GCP/Azure "Disconnected") | no connection exists → nothing to show | PARTIAL | covered by `connections.health` (`not_connected` / `planned`) |
| "•••• 4821" account id | `ConnectionView.identity.accountId` (`service.ts:79`) | EXISTS | — (mask client-side) |
| Deployment role `ZenithDeploy` | AWS config `deployRoleArn` (`src/lib/connections/schemas.ts:130`) — not exposed in `identity` | PARTIAL | add `deployRole` name to `ConnectionView.identity` |
| Permission details | `grantedPermissions` / `declaredPermissions` (`types.ts:253-255`), provider `accessExplanation()` | EXISTS | — |
| Reconnect AWS | `connection.verify`; for changed trust `connection.rotate` (`connection-lifecycle.ts:198`, `rotateConnection` `service.ts:494`) | PARTIAL | `connections.reconnect(connectionId)` → `{status, detail}` (= verify, falls back to guided rotate) |
| "running services stay online" | true: verification failures don't touch running envs | EXISTS (copy) | — |

### 47 Infrastructure drift  (states: 2)
- Reference: screens/47-infrastructure-drift-state{1,2}.*; text/47-infrastructure-drift.txt
- Purpose: Compare recorded settings with the running project and resolve differences.
- Target route: state1 `/p/[slug]/plan/drift?env=` (= 35b Drift tab expanded); state2 `/p/[slug]/plan/drift/restore?env=&node=&field=`. From 35b Drift tab, 49 "Review" on drift check, Canvas drift chip. Leaves: `← Plan`; Keep live value; Restore setting → state2 → Cancel / Restore setting.
- States: state1 = env header ("Production", `Revision 2` mono) + DriftItem card (icon, "API logging", `Changed` pill, sentence, Saved in Zenith `info` / Running now `debug`, "Configuration details" disclosure) + Keep live value / Restore setting; right "Project check" key-values (Hosting, API settings "1 difference", Monthly cost "No change") + note "This check excludes the changes in your draft…" + "Checked just now"; `Check again`. state2 = confirm: "Restore the saved value?", card with `debug → info`, Monthly cost No change, note "Only this setting changes. Your draft stays separate.", Cancel / ✓ Restore setting.
- Phone: single column; aside after card.
- Existing code: `src/app/(product)/p/[slug]/observe/drift-card.tsx`, `src/lib/drift/index.ts` (`computeDrift` :84, `DriftItem` :26, `DriftResponse` :45), `src/app/api/environments/[id]/drift/route.ts`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Drift items, fields expected/observed | `GET /api/environments/[id]/drift` → `items[{kind, nodeName, severity, detail, fields[{field, expected, observed}]}]` | EXISTS | — |
| Revision 2 | `DriftResponse.revision.number` | EXISTS | — |
| Simulated honesty | `DriftResponse.simulated` (sandbox drift is seeded demo; AWS legacy refuses) | EXISTS | — (must show "Simulated drift" badge) |
| Hosting / differences count | `provider.displayName`, `items.length` | EXISTS | — |
| Monthly cost impact | none | MISSING | covered by `drift.previewRestore` |
| Checked just now / Check again | `observedAt`; re-fetch (`DRIFT_POLL_MS` 60s) | EXISTS | — |
| Keep live value | write observed value into working manifest via `system.setEnvVar` (`system/env-vars.ts:24`) / `system.updateResource` (`resources.ts:90`) | PARTIAL — no one-step verb | `drift.acceptLive(envId, nodeId, fields[])` → `ActionResult` (plan-first, edits draft) |
| Restore setting | none: drift is read-only end to end; re-deploying same revision is refused ("already runs this exact system", `deploy.ts:241-246`) | MISSING | `drift.restore(envId, nodeId, fields[])` → `ActionPlan`/`ActionResult` (`{deploymentId}`) |
| Restore preview (debug → info, cost) | DriftField expected/observed | PARTIAL | `drift.previewRestore(envId, nodeId, field)` → `{from, to, costDeltaUsd, affects:string}` |

### 48 Multi-service draft — "Release draft"  (states: 2)
- Reference: screens/48-multi-service-draft-state{1,2}.*; text/48-multi-service-draft.txt
- Purpose: Add services, connect them and see the combined monthly estimate.
- Target route: state1 `/p/[slug]/draft?env=`; state2 `/p/[slug]/draft/[nodeId]`. From Canvas (review/draft pill), project toolbar Est. $/mo. Leaves: `← Canvas`, `Add service` (→ Canvas add-service panel or 04 chooser), row chevron → state2, `Review changes` → 49.
- States: state1 = H1 "Release draft" + env pill (Production green) + `Add service` → left "Pending changes · 4 changes" ServiceRows (mark, name, framework/size, `$12/mo` mono, chevron); right MonthlyEstimateCard (Live project $65, Draft changes +$60 accent, After deployment $125 bold) + primary `Review changes` + "✓ Revision 2 is live", then "Connections" list (Web → API · Connected) with Gimbal link. state2 = "Edit service": service header, "Service size" radio options with prices (10 GB $18/mo, 20 GB $22/mo), "Estimated monthly cost $125 → $125", Cancel / Save changes, red "Remove from draft".
- Phone: single column; estimate card after list; Review changes full width.
- Existing code: map review/changes UI (`ChangeRow` in `src/components/screens/shared.tsx`), service inspector forms on the map, `src/components/ui/cost-delta.tsx`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Pending changes + count | `changesets[envId].items` | EXISTS | — |
| Row framework ("Next.js", "Node.js") | none in manifest (image/git source only) | PARTIAL | `manifest.describeNode` (above); framework from analysis origin when present |
| Row size ("10 GB", "256 MB") | `size: nano\|small\|standard\|performance` (`types.ts:47`), `SIZE_SPECS` (`src/lib/cost/pricing.ts:58`) | PARTIAL — sizes are tiers, not GB | — (render tier + spec) |
| Row $/mo | `changeset.cost.perNodeMonthlyUsd[nodeId]` | EXISTS | — |
| Live project / Draft changes / After | `currentMonthlyUsd` / `totalCostDeltaUsd` / `projectedMonthlyUsd` | EXISTS | — |
| "Revision 2 is live" | `env.deployedRevisionId` → `revisions[].number` | EXISTS | — |
| Connections list | `workingManifest.bindings[]` | EXISTS | — |
| "Connected" status | binding exists in draft (not a live probe) | PARTIAL | — (label "In draft"/"Connected" only if deployed revision has it) |
| Add service | `system.addService` / `system.addResource` | EXISTS | — |
| Service size options + prices | `nodeMonthlyCostUsd` (`pricing.ts:31`) flat table; env pricer `pricerFor` (`src/lib/cost/estimate.ts:241`) | PARTIAL | `cost.priceNodeVariants(envId, nodeId, sizes[])` → `{size, monthlyUsd}[]` |
| Save changes | `system.updateService` (`services.ts:109`) / `system.updateResource` (`resources.ts:90`) | EXISTS | — |
| Remove from draft | `system.removeService` (`services.ts:152`) / `system.removeResource` (`resources.ts:118`) — for a node new in draft this is exact; for a deployed node it is a delete | PARTIAL | `draft.revertNode(projectId, envId, nodeId)` → restore node from deployed revision (or remove if new) |
| Gimbal (Connections) | navigator | PARTIAL (other group) | — |

### 49 Deployment readiness  (states: 3)
- Reference: screens/49-deployment-readiness-state{1,2,3}.*; text/49-deployment-readiness.txt
- Purpose: Check the whole release, resolve blockers and review the plan.
- Target route: state1 `/p/[slug]/draft/readiness?env=`; state2 `/p/[slug]/draft/release-plan?env=`; state3 `/p/[slug]/draft/approval?env=`. From 48 Review changes. Leaves: `← Edit draft` → 48; `Simulate changes` → simulation; `Check again`; check `Fix` → secret panel (Variables tab) / `Review` → 47; `View plan` → state2 (design) — recommend state2 = release summary and 35b remains the per-resource plan; `Back to checks`; deploy CTA → deploy.apply or state3 when env requires approval; state3 Cancel / Request approval.
- States: state1 = "2 checks need attention" list (icon tile, title, sentence, Fix/Review button), "Show passed checks" disclosure, "Ask Gimbal"; right estimate card (Current, This draft, After deployment) + `View plan` + disabled `Resolve checks to continue` + "Arnav B. can deploy to Production." state2 = "Release plan" "Resource changes · Revision 2 → Revision 3" rows (mark, name, "New web service → Next.js", $/mo), "Show technical details" disclosure; right estimate + "Zenith · us-east-1" + "Existing services stay online until the new revision passes its checks." + `Back to checks`; `Edit draft` top-right. state3 = "Request approval" confirm: card (project, `4 changes` pill, Requested by, Current release Revision 2, Commit `b9a421e`, per-service rows, Monthly estimate $65 → $125), Cancel / → Request approval, note "Approval applies once…".
- Phone: single column; estimate card follows checks.
- Existing code: `deploy.plan` (`deploy.ts:111-146` — `blocked`, `warnings`, `requiresApproval`, `requiredRole`), `src/lib/security/rules.ts` (`analyze` :33, plaintext-secret :94, prod-without-approval :163), `/api/secrets` (`src/app/api/secrets/route.ts`), drift route, `deploys/deployment-detail.tsx:184` (approve UI), `/platform/readiness` (provider readiness — not this).

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Checks list (attention / passed) | pieces: `deploy.plan` `blocked`+`warnings`; `validateManifest` (`graph.ts:83`, issues with `fix`); `findings` in payload (`payload.ts:118`); secret refs vs `GET /api/secrets` (presence only, LIMITATIONS says missing refs are only reported at deploy); drift route | PARTIAL — no aggregate | `readiness.check(projectId, envId)` → `{checks:{id, kind:"secret"\|"drift"\|"validation"\|"security"\|"budget"\|"connection"\|"provider", status:"pass"\|"attention"\|"blocker", title, detail, fix?:{actionId,input}\|{href}}[], checkedAt}` (server route `GET /api/environments/[id]/readiness`) |
| "Missing API secret — APP_TOKEN" + Fix | `vault:` refs in manifest vs `/api/secrets` list; fix = `system.setSecret` | PARTIAL | part of `readiness.check`; Fix opens Variables panel |
| "API logging changed" + Review | drift item (47) | EXISTS (data) | — |
| Check again | refetch | EXISTS | — |
| Estimate card | changeset cost | EXISTS | — |
| Resolve checks to continue (disabled CTA) | `ActionPlan.blocked` | EXISTS | — |
| "Arnav B. can deploy to Production" | `deploy.apply.requiredRole:"editor"`, `deploy.approve` admin; members `GET /api/workspace/members` | PARTIAL | `release.deployers(envId)` → `{canDeploy:{name}[], canApprove:{name}[], youCan:"deploy"\|"request"\|"none"}` |
| Revision 2 → Revision 3 | `revisions` max number + 1 (same rule as `deploy.ts:258`) | EXISTS (derived) | — |
| Resource change rows ("New web service → Next.js") | `changeset.items[]` (op, explanation, costDeltaUsd) | EXISTS | — |
| Show technical details | `ChangeItem.fields`, plan steps route | EXISTS | — |
| "Existing services stay online…" | engine verify phase semantics | EXISTS (copy) | — |
| Request approval | `deploy.apply` on env with `policies.approvalRequired` → status `awaiting_approval` (`deploy.ts:282-299`); on an env without approval this **deploys immediately** | PARTIAL | `release.requestApproval(projectId, envId, message?)` → `{deploymentId, status:"awaiting_approval"}` (refuses if env has no approval policy) |
| Requested by | `ctx.actor` / `Deployment.actorName` | EXISTS | — |
| Current release Revision 2 | `env.deployedRevisionId` | EXISTS | — |
| Commit `b9a421e` | Revision has no commit (`types.ts:343-357`); only `project.origin.commitSha` for github-analysis imports (`types.ts:285`) and project-source ref | MISSING | `revision.sourceCommit(projectId)` → `{sha?, repository?, ref?}` (omit row when absent) |
| "Approval applies once…" | `deploy.approve` with `planDigest`/`semanticsDigest` (`deploy.ts:309`) | EXISTS (semantics) | — |

## Shared components this group needs

| Component | Used by screens | Exists today? | Notes |
| --- | --- | --- | --- |
| `FocusedFlowShell` (minimal top bar + back link + title/subtitle + right actions + optional aside column) | all 13 (+03 New project) | partial: `onboarding-flow.tsx` header, `src/components/shell/wordmark.tsx`, `ThemeToggle` | Variants: top-right = Share+avatar (04*), avatar only (33), ✕ close (34, 46), theme only (35*, 47–49), extra action (Simulate changes on 49). Width: narrow centred (04*, 33, 34, confirm pages) vs two-column 1072px (35*, 46s1, 47s1, 48s1, 49s1–2). Dotted background on 04b–04e, 33. |
| `ChoiceList` / `ChoiceRow` (mark, title, subtitle, chevron, optional trailing pill, disabled+reason) | 04, 34, 46s1 | no | 34 adds a "Current" header row; 46 trailing status pill |
| `MonthlyEstimateCard` (current → after, delta accent, optional CTA slot + footnote) | 04b (inline), 35b, 48, 49s1, 49s2, 49s3 (inline), 48s2 | partial: `src/components/ui/cost-delta.tsx` | Takes a `Changeset`; must show simulated/flat-fallback provenance (`cost.label`). Shared with Canvas toolbar "Est. $65/mo" and review panel. |
| `KeyValueList` (label left, value right; mono variant; divider groups; inline action like "Change") | 04b, 35a, 35b, 46s2, 47, 49s3 | no (ad hoc) | |
| `StatusPill` (dot + label; ok/attention/failed/neutral/accent) | 35b (Create), 46 (Managed/Expired/Disconnected/Session expired), 47 (Changed), 48 env pill, 49s3 (4 changes) | partial: `src/components/ui/chip.tsx`, `status-dot.tsx` | Restyle Chip to design; one tone map shared with deploy statuses (`deploys/status.ts`). |
| `ServiceRow` (service mark, name, subtitle, mono $/mo, chevron) | 48, 49s2, 49s3, 04c-e card header | no | Also used by Canvas/Overview groups. |
| `ServiceMark` / `ProviderMark` (GitHub, Docker, Supabase, Postgres, Redis, Next.js, Node, AWS, GCP, Azure, Zenith) | all | partial: provider logos? check `brand-services-tools` sheet | Single icon registry keyed by provider id / service kind. |
| `DeploymentStatusCard` (service, source, dot+status, $/month) | 04c, 04d, 04e | no | Status → dot via `STATUS_DOT`. |
| `CheckList` / `CheckItem` (icon tile, title, sentence, action button) + "Show passed" disclosure | 35b (deployment checks), 49s1, 47 aside | no | |
| `BeforeAfter` (Before/After rows or `a → b` mono) | 35a, 35b, 47s1, 47s2, 48s2 | partial: `ChangeRow` in `screens/shared.tsx` | |
| `ConfirmPage` (back link + right meta, H1, sentence, card slot, note, Cancel/Primary) | 46s2, 47s2, 48s2, 49s3, 33 | partial: `action-confirm.tsx` (plan → confirm logic) | Keep ActionConfirm's plan/blocked/role logic underneath. |
| `SegmentedTabs` | 35a, 35b (also project toolbar) | yes: `src/components/ui/segmented-control.tsx`, `tabs.tsx` | Restyle; URL-bound via `?tab=`. |
| `Disclosure` ("Configuration details", "Permission details", "Show technical details", "Advanced settings", "Show passed checks") | 35a, 46s2, 47, 49 | no | |
| `GimbalButton` ("Explain with Gimbal" / "Ask Gimbal" / "Explain") | 04b, 34, 35a, 35b, 48, 49 | partial: `src/components/navigator/` | Owned by Gimbal group; this group consumes it with a context payload (changeset/node). |
| `useDraft(slug, envId)` hook → `{working, deployedRevision, changeset, cost, revisions, manifestHash}` | 04b, 35a, 35b, 48, 49 | partial: `useSelectedEnv` (`src/components/screens/project-data.ts:27`) | Thin selector over existing payload; no new fetch. |

## Stub list

| Stub | Signature | Used by | Nearest real backend | Honest UI label while stubbed |
| --- | --- | --- | --- | --- |
| `firstService.connectExternalDatabase` | `(projectId, {provider:"supabase", name, connectionStringSecret}) → {resourceId, secretRef}` | 04 | `system.addResource` ownership external + `system.setSecret` | "External database — Zenith stores the URL as a secret and never manages it" |
| `github.installationSummary` | `(workspaceId) → {account, accountType, repositoryCount, repositories[]}` | 33 | `GET /platform/v1/github/discovery`, `GET …/binding` | "Repository list comes from your GitHub App installation" |
| `github.beginAuthorization` | `(workspaceId, returnTo) → {installUrl}` | 33 | `POST /platform/v1/github/discovery` / `…/binding` | — (real once wired; show "GitHub App not configured" when `appConfigured:false`) |
| `manifest.toYaml` | `(manifest, {nodeId?}) → string` | 35a | `js-yaml` dep; JSON view in `source/working-tab.tsx` | "Generated view — edit in Source" (read-only) |
| `manifest.describeNode` | `(manifest, nodeId) → {rows:{label,value}[]}` | 35a, 48 | manifest node fields | — (pure; omit rows without data, never invent "Next.js") |
| `plan.resourceAddresses` | `(envId) → Record<nodeId,string>` | 35b | plan-steps route, export bundle | hide mono address when unknown |
| `plan.terraformPreview` | `(envId, {source:"working"}) → {files, source}` | 35b | `GET /api/environments/[id]/export` | "Terraform for the deployed revision" until working-copy export exists |
| `plan.checks` | `(changeset, env, connection) → {id, status, sentence}[]` | 35b, 49 | `deploy.plan`, `statefulDeletionBlock`, `ChangeItem.risk` | "Estimated from the plan" |
| `connections.health` | `(workspaceId) → {checkedAt, accounts:{connectionId?, provider, label, availability, state, detail}[]}` | 46s1, 34 | `listConnections`, bootstrap providers, `connection.check` | Planned providers: "Planned — not available for deploys" |
| `connections.reconnect` | `(connectionId) → {status, detail}` | 46s2 | `connection.verify` / `connection.rotate` | "Re-verify access" (not "Reconnect" unless rotation) |
| `ConnectionView.identity.deployRole` | field add | 46s2 | `schemas.ts:130 deployRoleArn` | hide row when absent |
| `drift.previewRestore` | `(envId, nodeId, field) → {from, to, costDeltaUsd, affects}` | 47s2 | `DriftItem.fields` | "Preview" |
| `drift.restore` | `(envId, nodeId, fields[]) → ActionResult {deploymentId}` | 47 | none (drift read-only; LIMITATIONS §Drift) | Disabled: "Restoring a single setting isn't available yet — redeploy the saved revision" |
| `drift.acceptLive` | `(envId, nodeId, fields[]) → ActionResult` | 47 | `system.setEnvVar`, `system.updateResource` | — (plan-first; edits draft only, says so) |
| `cost.priceNodeVariants` | `(envId, nodeId, sizes[]) → {size, monthlyUsd}[]` | 48s2 | `pricerFor` (`estimate.ts:241`), `nodeMonthlyCostUsd` | "Est." + `cost.label` provenance |
| `draft.revertNode` | `(projectId, envId, nodeId) → ActionResult` | 48s2 | `system.remove*`, deployed revision manifest | "Remove from draft" only for nodes new in draft until wired |
| `readiness.check` | `(projectId, envId) → {checks[], checkedAt}`; route `GET /api/environments/[id]/readiness` | 49s1, 04b (blocked reason) | `deploy.plan`, `validateManifest`, findings, `/api/secrets`, drift route | Each check labelled with its source; secret presence "checked against the secret store" |
| `release.deployers` | `(envId) → {canDeploy[], canApprove[], youCan}` | 49s1 | `/api/workspace/members`, roles in `actions/core.ts:131` | — |
| `release.requestApproval` | `(projectId, envId, message?) → {deploymentId, status}` | 49s3 | `deploy.apply` + `policies.approvalRequired` | Only shown when env requires approval |
| `revision.sourceCommit` | `(projectId) → {sha?, repository?, ref?}` | 49s3 | `project.origin.commitSha`, `/platform/v1/github/project-source` | Omit Commit row when unknown |

## Suggested work split
Prerequisite (shared, owned by the design-system/shell group, consumed here): `FocusedFlowShell`, `StatusPill`/Chip restyle, `SegmentedTabs`, `ServiceMark`/`ProviderMark`, `GimbalButton`. If not owned elsewhere, Worker A owns them.

| Worker | Screens (size) | Owns |
| --- | --- | --- |
| A — Flow kit + first service | shared `ChoiceList`, `KeyValueList`, `MonthlyEstimateCard`, `DeploymentStatusCard`, `ConfirmPage`, `Disclosure`, `useDraft` (M); 04 (S), 04b (M), 04c/d/e (M) | `src/components/flow/**` (new), `src/app/(product)/p/[slug]/setup/{page,review,deploy/[deploymentId]}/**`, `src/lib/client/draft.ts` (new hook) |
| B — GitHub + cloud accounts | 33 (M), 34 (M), 46 s1+s2 (M) | `src/app/(product)/p/[slug]/setup/github/**`, `src/app/(product)/p/[slug]/cloud-accounts/**`, `src/app/(product)/workspace/cloud-accounts/**`, `src/lib/stubs/{github,connections}.ts` |
| C — Plan & manifest & drift | 35a (M), 35b (L incl. Terraform tab), 47 s1+s2 (M) | `src/app/(product)/p/[slug]/plan/**`, `src/lib/stubs/{plan,drift,manifest}.ts`, `CheckList`, `BeforeAfter` |
| D — Release draft & readiness | 48 s1+s2 (M), 49 s1–s3 (L) | `src/app/(product)/p/[slug]/draft/**`, `src/lib/stubs/{readiness,release,cost-variants}.ts`, `ServiceRow` |

Ordering: A's kit lands first (½ day), B/C/D build against it in parallel; C and D share `CheckList` (C owns) and `MonthlyEstimateCard` (A owns). Old routes (`/onboarding` step 3, `/p/[slug]/source`, `/p/[slug]/repository`) stay until their replacements ship — no deletions in this group.

## Open questions / conflicts
1. **GCP / Azure shown as connectable (34, 46).** LIMITATIONS §Providers: GCP/Azure are Planned, "not selectable", and AWS is Preview unless execution-plane readiness passes (`aws/provider.ts:324`). Recommend: keep the rows (design parity) with a `Planned` chip, no chevron action; AWS row carries `Preview` chip when `availability === "preview"`.
2. **"Session expired" / "Reconnect AWS" (46s2)** describes a stored session; keyless connections hold none (ADR-0006). Recommend status text "Verification failed" / "Needs attention" and button "Check access again" (→ `connection.verify`), with rotation as the advanced path.
3. **Cloud accounts scope.** Brief drafts `/workspace/cloud-accounts`, but 34 shows the project name and a per-environment "Current" row, and choosing changes `env.setConnection`. Recommend project route `/p/[slug]/cloud-accounts?env=` plus a workspace list at `/workspace/cloud-accounts` (no Current row) sharing the same component.
4. **Zenith-managed "us-east-1".** The managed provider exposes a single region `zenith-managed`. Recommend showing the provider's region label, not a fabricated AWS region.
5. **GitHub org-level consent (33)** vs real per-repository GitHub App binding, admin-only. Recommend design copy stays, but the permission list is generated from the actual App permissions and the repository list from the installation; non-admins see "Ask a workspace admin". Note docs/github-auth.md: sign-in GitHub ≠ repository App — this screen is the App.
6. **"Restore setting" (47)** implies a targeted remediation write; drift is "read-only end to end" by product rule. Recommend shipping state1 with "Keep live value" (draft edit, real) and "Restore" disabled-with-reason until `drift.restore` exists; sandbox drift must carry a "Simulated" badge.
7. **Request approval (49s3)** has no dedicated verb; `deploy.apply` on a non-approval env deploys immediately. Recommend the CTA be computed: "Deploy" when `requiresApproval === false` and user ≥ editor; "Request approval" only when the plan says `requiresApproval`. The Commit row is omitted unless a source commit is known.
8. **`zenith.yaml`** — no such file exists; the manifest is stored JSON and the Source page edits JSON. Recommend YAML as a read-only generated view labelled "Generated YAML", file name shown only if/when a repo-file convention is adopted. Orchestrator decision: keep JSON editing in Source, or move to YAML?
9. **Sizes as GB (48s2 "10 GB / 20 GB")** vs manifest tiers `nano|small|standard|performance`. Recommend options rendered from tiers with `SIZE_SPECS` (vCPU/memory) and storage where the resource config has it; never invent GB.
10. **49 "View plan" → "Release plan" (state2)** vs 35b "Infrastructure plan": two plan screens. Recommend 49s2 = service-level release summary (own route under `/draft`), 35b = resource-level plan; both share `MonthlyEstimateCard` and changeset source.
11. **04d "Online"** on sandbox is simulated (no container started). Must show a "Simulated" marker when `cost.simulated` / provider sandbox.
12. `docs/PRODUCT.md` referenced by the brief does not exist in the repo; honesty rules were taken from LIMITATIONS.md, `src/lib/providers/types.ts:1-8` and BRANDING.md.
