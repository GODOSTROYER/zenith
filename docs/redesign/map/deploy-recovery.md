# Deploy & recovery — design → code map

## Group summary
- Two halves. **Deploys-tab pages** (15/15b/15c, 16, 16b, 36, 38, 45, 50): one deployment's life — run, result, stop, build failure, retry, restore a revision, source pushes, details/recovery. **Recovery panels over the canvas** (28, 29, 37, 51, 52, 53): incident → choose a fix → restart/scale/restore, and database backups → restore to a copy → verify and switch over.
- The run screens map closely onto the real engine. Status follows `planning → awaiting_approval → applying → verifying → succeeded | failed | cancelled | rolling_back → rolled_back` (`src/lib/domain/types.ts:361-371`), and each step has `phase: "prepare"|"provision"|"release"|"verify"` (`types.ts:380`). Events are `status | step | log | output` with `seq`/`ts` (`types.ts:440-449`), streamed over SSE (`src/app/api/deployments/[id]/events/route.ts`). **Design Build = `prepare`, Deploy = `provision`+`release`, Verify = `verify`.** No new backend is needed for 15/15b/15c/16, only a pure grouping helper and new presentation.
- "Previous revision still live" is real state. `Environment.deployedRevisionId` only moves when a deployment *succeeds* (`engine.ts:721`), and `Deployment.previousRevisionId` is the revision that was live when this one started (`types.ts:423`). Failed and cancelled runs leave it untouched, so "Revision 2 is still live" is accurate for every non-success outcome.
- Existing code to replace or restyle: `src/app/(product)/p/[slug]/deploys/{deploys-workspace,deployment-detail,deployment-list}.tsx` (list plus detail rail becomes list (screen 08, another group) plus new `/deploys/[deploymentId]` page), `src/components/deploy/live-progress.tsx` (`DeploymentView` in the canvas dock moves to the Deploys page), `success-panel.tsx`, `src/components/ui/phase-timeline.tsx` (4 phases becomes 3 groups), `log-viewer.tsx` (compact live variant), and `src/app/(product)/p/[slug]/revisions/**` (screen 38 replaces the rollback dialog).
- **Biggest gaps.** (1) The engine has no *retry*: `deploy.apply` always snapshots the working copy into a new revision, and only `deploy.rollback(toRevisionId)` can redeploy an existing revision (labelled "Roll back to rN"). (2) Deployments have no commit SHA, commit message, pusher, trigger or attempt number. (3) GitHub push webhooks and automatic deploys do not exist: the webhook accepts only `installation*`/`ping` (`src/lib/sources/github/webhook.ts:150`). (4) Service health is the log simulator (`ok|degraded`, replicas, one latency number). There is no memory, exit code, restart count, p95 series, CPU or "crashed", and restart is a one-shot simulated action (`ops.ts:122 simulated: true`). (5) **Backups, restore-to-copy, verify and reconnect do not exist for Product A resources.** Only a manifest policy `backup: none|daily|hourly` exists (`manifest-v2.ts:92-98`). LIMITATIONS.md:10 says outright that "the product offers no restore". Hosted-app backup (`src/lib/hosted/backup/**`, `scripts/hosted/{backup,restore}.ts`) is install-wide operator tooling, not per-database. Platform `data.export`/`data.import` (`src/lib/execution/portability.ts`) is the only per-resource export and restore-into-new-target path, and it runs on workflow (real-cloud) environments only.
- Panels are URL state on `/p/[slug]`: `?panel=incident&alert=<eventId>`, `?panel=recovery&service=<id>`, `?panel=service&service=<id>&tab=summary` (37 is the inspector's Summary tab in a failure state), `?panel=backups&resource=<id>[&view=schedule|restore|verify][&backup=<id>]`.

## Screens

### 15 / 15b / 15c Deployment in progress → Deploy services → Verify health  (states: 3 screens, one live view)
- Reference: screens/15-deployment-in-progress.*, 15b-deploy-services.*, 15c-verify-health.* (desktop/phone, light/dark)
- Purpose: "Build, deploy and verify run automatically." 15b: "Start the new revision without interrupting the live one." 15c: "Check service health before switching traffic."
- Target route: `/p/[slug]/deploys/[deploymentId]` (status non-terminal). Reached from Review changes → Deploy (draft group), from the Deploys list row (08), from Retry (16b, 36, 50) and from a `?deployment=` deep link (kept: `deploys-workspace.tsx:33`). Leaves via Cancel deployment (stays on the page and shows 16b-style cancelled), and auto-transitions to 16 or 16b when the status turns terminal.
- States: 15 = group 1 Build running (bar segment 1 partial, "1 / 3"). 15b = Build done (duration "4s", subtitle "Release ready"), Deploy running ("2 / 3"). 15c = Build and Deploy done, Verify running ("3 / 3"). Log lines accumulate across all three.
- Layout: H1 "Deploying revision N" plus "k / 3" counter on the right. Breadcrumb "Production / <change title>". Two columns: left "Deployment steps" (3-segment progress bar; 3 numbered rows with title, subtitle and status text In progress/Waiting, or a duration when done), right "Live logs" card (terminal icon, a live green dot and elapsed `00:02`, rows `mm:ss · phase tag · message`, the current line in orange and a blinking caret). Footer rule, then "● Revision 2 is live · Traffic switches after the health checks pass." with the address (mono) on the right. "Cancel deployment" is a quiet text button, bottom right.
- Phone: tabs scroll horizontally. Steps sit above the logs, both full width. The log rows drop the phase tag column. The footer stacks (live line, then the sentence; Cancel on the right of the live line).
- Existing code: `src/components/deploy/live-progress.tsx` `DeploymentView` (SSE plus reconcile, keep the data logic and replace the render), `deployment-state.ts` `reconcileDeployment` (keep), `src/app/(product)/p/[slug]/deploys/deployment-detail.tsx` (SSE consumer, keep the logic), `src/components/ui/phase-timeline.tsx` (`totalMs`, `stepMs` keep; the 4-phase `PHASES` at :7-12 becomes 3 design groups), `src/components/ui/log-viewer.tsx` (too heavy: search and filters; add a compact `LiveLog`).

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| "Deploying revision 3" | `Deployment.revisionId` (`types.ts:410`) → `RevisionMeta.number` (`project-context.tsx:26`) | EXISTS | — |
| "1 / 3" counter, step rows Build/Deploy/Verify | `DeploymentStep.phase` (`types.ts:380`): prepare→Build, provision+release→Deploy, verify→Verify. Step titles come from the provider plan (`sandbox/provider.ts:130-220`) | PARTIAL: needs a pure grouping helper | `deployPhases.group(steps) → {key:"build"\|"deploy"\|"verify", label, subtitle, status:"waiting"\|"running"\|"done"\|"failed"\|"skipped", ms?}[]` plus `current: 1..3` (new pure fn, no backend) |
| Step subtitles "Prepare the release / Start the new revision / Check service health" and done-text "Release ready / New revision started / All health checks passed" | none (fixed copy per group and status) | EXISTS (static copy) | — |
| Per-group duration "4s", "9s" | `startedAt`/`endedAt` per step; `totalMs()` (`phase-timeline.tsx`) | EXISTS | — |
| Breadcrumb "Production / Add object storage" | env name; `Revision.message` (`types.ts:348`, set in `deploy.ts:251` from the user message or `tally()` "1 added, 1 changed") | PARTIAL: the title is a tally unless the user typed a message | `revisions.title(revisionId) → string`: the user message, else the first changeset item explanation |
| Live logs lines `00:00 build Received revision 3` | `log` events `{ts, stepId, line, stream}` over SSE `/api/deployments/:id/events` (`events/route.ts`). Phase tag = `steps[stepId].phase` → group. `mm:ss` = `ts − startedAt`. Lines are provider-native ("rollout api: surge 1…", `sandbox/provider.ts:345`), not the design's friendly lines | PARTIAL | `deployPhases.narrate(events) → LogLine[]`: synthesise a friendly line per `step` running/done event (the step title), and keep provider lines behind a "Raw" toggle |
| Live dot plus elapsed "00:02" | `Deployment.startedAt` plus client clock; stream open state from `useEventStream` | EXISTS | — |
| "Revision 2 is live" | `Environment.deployedRevisionId` (`types.ts:325`) → number | EXISTS | — |
| "Traffic switches after the health checks pass." | engine only commits `deployedRevisionId` in `finish()` after every step is done (`engine.ts:707-733`) | EXISTS (true statement) | — |
| Address "atlas.zenith.app" | `Deployment.outputs` kind `url` (`types.ts:392`) are empty until the release step; fallback is the manifest `routes[].host`, or `env.baseDomain` | PARTIAL: before outputs exist, read the route host from the working manifest. Must show the `simulated` badge when `Output.simulated` | — |
| Cancel deployment | action `deploy.cancel` (`deploy.ts:388`) → `engine.cancel` (`engine.ts:867`); workflow-run deployments route through `cancelWorkflowDeployment` | EXISTS | — |
| Awaiting approval (not in design) | status `awaiting_approval`, `deploy.approve` (`deploy.ts:320`) | EXISTS | The design has no approval state on this page. Reuse 53-state3 "Production approval" card styling |
| "Press F to simulate a failed health check" | sandbox `ZENITH_CHAOS=fail_once` env var on a service (`sandbox/provider.ts:123,355`); fails in *release*, not verify | n/a (prototype affordance) | none. See Open questions |

### 16 Deployment result  (states: 1)
- Reference: screens/16-deployment-result.*
- Purpose: "Confirm what went live, inspect the logs or restore the previous revision."
- Target route: `/p/[slug]/deploys/[deploymentId]` when `status === "succeeded"`. Leaves via Roll back (deploy.rollback confirm, then the new deployment's page), What changed? (Gimbal), View logs (`/p/[slug]/logs?deployment=`), Back to Canvas (`/p/[slug]`).
- Layout: green check plus H1 "Revision 3 is live", sentence. Left card: change icon, title "Add object storage", subtitle "Connect with api", then rows Address (orange mono link with external icon), Provider, Region, Monthly estimate, a rule, Previous revision. Right: "Deployment steps" with total "19s", 3 done rows with durations and done-subtitles. Footer: Roll back (outlined, history icon), "∞ What changed? ›" (Gimbal link), View logs (outlined), Back to Canvas (primary).
- Phone: the card stacks above the steps. Footer becomes two rows: [Roll back][What changed?], then [View logs][Back to Canvas] full-width.
- Existing code: `src/components/deploy/success-panel.tsx` (health chips, output link; restyle into the card), `deployment-detail.tsx:154-162` (succeeded → Roll back button, keep the logic).

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| "Revision 3 is live" | `status === "succeeded"` and `env.deployedRevisionId === d.revisionId` (`success-panel.tsx:148`) | EXISTS | — |
| "Health checks passed. Your app is now serving traffic…" | every `verify` step `done` | EXISTS | — |
| Card title/subtitle "Add object storage / Connect with api" | `Revision.message`; changeset items are not stored on the deployment (only `changeSummary` tally, `types.ts:415`) | PARTIAL | `revisions.title(revisionId)` (above) plus `revisions.changeLines(revisionId, previousRevisionId) → string[]` (client-side `diffManifests` over `GET /api/revisions/:id` manifests is possible today; compare.tsx does it) |
| Address | `Deployment.outputs[kind=url]` (+ `simulated`) | EXISTS | — |
| Provider "Zenith" / Region "us-east-1" | `q.connection(env.connectionId).provider` (displayName via `/api/health/:envId` `provider.displayName`); `env.region` (`types.ts:323`) | EXISTS | — |
| Monthly estimate "$71/mo" | `changesets[envId].cost.currentMonthlyUsd` in the project payload (`types.ts:503`), deployed-now estimate | EXISTS | — |
| Previous revision "Revision 2" | `Deployment.previousRevisionId` (`types.ts:423`) | EXISTS | — |
| Steps with total "19s" | `totalMs(steps)` | EXISTS | — |
| Roll back | `deploy.rollback {environmentId, toRevisionId: previousRevisionId}` (`deploy.ts:496`) via `ActionConfirm` (`deployment-detail.tsx:242-249`) | EXISTS | — |
| "What changed?" | Gimbal opener; today a link to `/p/[slug]/revisions?compare=prev,cur` (`deployment-detail.tsx:48`) | EXISTS (compare) / Gimbal prompt is another group's | — |
| View logs | `/p/[slug]/logs` (logs group); app logs SSE `/api/logs/:envId/:serviceId` (simulated) | EXISTS | — |
| Back to Canvas | link | EXISTS | — |
| (top bar) "Est. $71/mo" updates | project payload changesets | EXISTS | — |

### 16b Deployment stopped  (states: 1)
- Reference: screens/16b-deployment-stopped.*
- Purpose: "Keep the previous revision live, investigate the failure and retry."
- Target route: `/p/[slug]/deploys/[deploymentId]` when `status ∈ {failed, cancelled}` and the failed step is not in Build (Build failures render 36). Leaves via Review draft (`/p/[slug]/draft`), Why did it stop? (Gimbal → `ops.investigate`), View logs, Retry deployment (new deployment → 15), "Fix health check →" (service inspector Configuration tab: `?panel=service&service=<targetId>&tab=configuration`).
- Layout: as 16, but a red "!" icon, H1 "Deployment stopped" and the sentence "Revision 3 didn't respond in time. Revision 2 is still live." The card's last row is "Previous revision · Revision 2 · Live". Steps: Build ✓ 4s, Deploy ✓ 9s, Verify ! "Timed out" in red with an orange "Fix health check →" link and the detail "The new version didn't respond." Footer: Review draft, ∞ Why did it stop?, View logs, Retry deployment (primary).
- Phone: as 16.
- Existing code: `deployment-detail.tsx:132-150` (failed/cancelled callout with the Roll back button: keep the logic, restyle), `live-progress.tsx:39 STOPPED` and `STATUS_COPY`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| "Deployment stopped" | `status ∈ {failed, cancelled}` (`types.ts:361`) | EXISTS | — |
| "Revision 3 didn't respond in time." | `Deployment.error` / failed `step.error`, free text. The engine timeout message is long and operator-facing (`engine.ts:669-689`). There is no reason code | PARTIAL | `deployments.failure(deploymentId) → {kind:"timeout"\|"build_error"\|"health_check"\|"provider"\|"cancelled"\|"superseded"\|"unknown", group:"build"\|"deploy"\|"verify", stepId, headline, detail, firstErrorLine?, fix?: {label, href}}` (derive from step.phase plus error text plus status; the full text stays available under "Details") |
| "Revision 2 is still live" | `env.deployedRevisionId` unchanged by `failStep` (`engine.ts:691-705`) | EXISTS | — |
| Step "Timed out" plus "Fix health check →" | failed step `status:"failed"`, `error`; target `step.targetId` → service; health path is `Service.healthPath` (`types.ts:99`) | PARTIAL: the label comes from `deployments.failure().kind` | (same stub) |
| Remaining steps after the failure | engine marks pending steps `skipped` (`engine.ts:696-701`) | EXISTS | — |
| Review draft | the working copy still differs from deployed (`changesets[envId]`) → `/p/[slug]/draft` | EXISTS (draft group owns the page) | — |
| Why did it stop? | action `ops.investigate` (`navigator.ts:76`): reports the failed step, phase, error and skipped count | EXISTS | — |
| View logs | deployment event log (SSE replay from seq 0) filtered to the failed group | EXISTS | — |
| Retry deployment | **none.** `deploy.apply` would snapshot a *new* revision from the working copy (`deploy.ts:243-252`). `deploy.rollback {toRevisionId: d.revisionId}` redeploys the same revision but labels it "Roll back to rN" and marks the origin `rolling_back` (`engine.ts:936-944`) | MISSING | `deploy.retry({deploymentId}) → {deploymentId, revisionId, attempt}`: plan/execute action that calls `engine.start({revisionId: d.revisionId, changeSummary: "Retry rN"})`, with `attempt = count(deployments with same revisionId in env)+1`. Workflow environments use `startWorkflowDeployment` |
| Cancelled variant (not drawn) | `status === "cancelled"`; `STATUS_COPY.cancelled` (`live-progress.tsx:52`) | EXISTS | Copy: "Deployment cancelled. Steps that finished stay applied." |

### 36 Build failed  (states: 2)
- Reference: screens/36-build-failed-state1.*, -state2.*
- Purpose: "Find the first build error and retry the same commit while the live version keeps serving."
- Target route: state1 `/p/[slug]/deploys/[deploymentId]` when the failed step's group is Build. state2 is the retry's own deployment page (`/deploys/[newId]`) in the **compact progress** layout. Leaves via All deployments (`/deploys`), Why did it stop?, View build logs, Retry build (→ state2).
- States: state1 = failed in Build, Deploy and Verify "Skipped" with explanations. state2 = "● Attempt 2 / API · Retrying the build · Revision 2 is still live…", a 3-segment bar, rows Source (Done, "main · a82f1c4"), Build (Running, "Installing packages"), Verify (Next, "Check the API before switching"), and Cancel build.
- Layout state1: left card with GitHub mark, `team/atlas-api`, `main / a82f1c4`, "Add file uploads · Maya Rao", "Attempt 1" on the right; a rule; "● Package registry timeout", a red mono block `npm error ETIMEDOUT`, and an explanation. Right: Deployment steps 32s (Build ! 32s red, Deploy ○ Skipped "No new release was started", Verify ○ Skipped "The live version is unchanged"). Footer: ← All deployments, ∞ Why did it stop?, View build logs, Retry build (primary).
- Phone: the card above the steps; the footer stacks.
- Existing code: none specific. Reuse 16b shell plus `CompactProgress` (shared with 38-state2, 37-state2, 51-state3, 52-state2).

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| "Build failed" | failed step with `phase === "prepare"` (sandbox "Build <svc>"/"Pull image", `sandbox/provider.ts:145-157`) | EXISTS | — |
| "A package download timed out." | step.error free text | PARTIAL | `deployments.failure()` (16b) |
| Repo `team/atlas-api` / branch `main` | `Service.source {type:"git", repo, ref}` (`types.ts:74-78`) in the revision manifest; project binding `GET /api/platform/v1/github/project-source?projectId` (`repository/page.tsx:58`) | PARTIAL: per service, from the manifest | `deployments.source(deploymentId) → {repository, branch, commitSha?, commitMessage?, author?, trigger:"manual"\|"push"\|"rollback"\|"retry"\|"gimbal"}` |
| Commit `a82f1c4`, "Add file uploads · Maya Rao" | none for engine deployments. Workflow builds pin `commitSha` in the approved source snapshot (`execution/source-snapshot.ts:23`), which is not projected onto `Deployment` | MISSING | (same stub; render the row only when the SHA is present) |
| "Attempt 1" | none | MISSING | `deploy.retry` returns `attempt`. Persist as `Deployment.attempt?: number`, or derive by counting same-revision deployments |
| "Package registry timeout" / `npm error ETIMEDOUT` / explanation | step.error text plus `log` lines with `stream:"provider"` | PARTIAL | `deployments.failure().firstErrorLine` / `.headline` / `.detail` |
| Deploy/Verify "Skipped" with explanations | `skipped` step status (`engine.ts:698`) | EXISTS | — |
| View build logs | event log filtered to Build-group stepIds | EXISTS | — |
| Retry build | none | MISSING | `deploy.retry({deploymentId})` (16b) |
| Why did it stop? | `ops.investigate` | EXISTS | — |
| All deployments | `/p/[slug]/deploys` | EXISTS | — |
| state2 "Attempt 2 / API" (per-service build retry) | the engine always deploys the whole environment, so there is no single-service build | PARTIAL | Show `Attempt N` from `deploy.retry`. Drop "/ API" unless a single-service deploy exists (Open question) |
| state2 "Source · Done · main · a82f1c4" row | no source phase; `prepare` begins with "Resolve the system graph" | PARTIAL | Map the first prepare step to "Source" when `deployments.source().commitSha` exists, else show 3 groups as in 15 |
| state2 "Installing packages" | current running step title | EXISTS | — |
| Cancel build | `deploy.cancel` | EXISTS | — |

### 38 Restore a revision  (states: 2)
- Reference: screens/38-restore-a-revision-state1.*, -state2.*
- Purpose: "Compare healthy releases and review the impact before switching traffic."
- Target route: state1 `/p/[slug]/deploys/restore?to=<revisionId>`, reached from the Deploys list ("Restore a revision"), 50-state2 "Review rollback", and 29 "Restore revision 1". state2 is the resulting rollback deployment page `/deploys/[newId]` (compact progress, first group labelled **Prepare**). Leaves via ← Deploys, Review restore (confirm → state2), Cancel restore.
- Layout state1: H1 "Restore a revision" and "● Revision 3 is live in Production". Left "Earlier releases": selectable cards (✓ icon, "Revision 2", message, `sha · 09:41`, "Maya · Today"; the selected card is orange-tinted with a check) and a footnote "Only successful releases can be restored." Right: "Revision 3 → Revision 2" plus message, then a compare card (API commit, API capacity 3 → 3 instances, Monthly estimate $65 → $65/mo, "No change to your monthly estimate."), "🛡 Your data stays in place" with an explanation, and "View resource changes ›". Footer: ← Deploys, Review restore (primary). state2: "● Production / Atlas", "Restoring a revision", "The live version keeps serving…", bar, Prepare (Done, "Revision 2"), Deploy (Running, "Starting the selected version"), Verify (Next), Cancel restore.
- Phone: the release list becomes a horizontal or stacked card list above the comparison.
- Existing code: `src/app/(product)/p/[slug]/revisions/page.tsx` (483 lines: history list plus row actions), `dialogs.tsx` `RollbackDialog` (`deploy.rollback` confirm, keep the action wiring), `compare.tsx` `CompareView`/`EnvironmentCompare` (diff rendering, reuse for "View resource changes"), `use-revisions.ts` (paging, keep).

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| "Revision 3 is live in Production" | `env.deployedRevisionId` | EXISTS | — |
| Earlier releases list | `GET /api/projects/:id/revisions?limit&cursor` (`use-revisions.ts`), which returns `deployedTo[]` (`api/projects/[id]/revisions/route.ts:34`). `RevisionMeta` type omits it (`project-context.tsx:26-32`) | PARTIAL: add `deployedTo` to `RevisionMeta`; filter `deployedTo.includes(env.id)` and exclude the live one | — |
| "Only successful releases can be restored." | `Revision.deployedTo` is appended only on success (`engine.ts:725`) | EXISTS (true) | — |
| Card: message, time, author | `RevisionMeta.message/createdAt/author` | EXISTS | — |
| Card: commit `be27c91` | none | MISSING | `revisions.commit(revisionId) → {sha, repository}?` (same source as `deployments.source`); show the revision number when absent |
| "API commit" row | none | MISSING | (same) |
| "API capacity 3 → 3 instances" | diff of `services[].replicas` between `GET /api/revisions/:id` manifests (`revisions/[id]/route.ts`), as `CompareView` does | EXISTS (client diff) | — |
| "Monthly estimate $65 → $65/mo", "No change…" | `deploy.rollback` **plan**: `costDeltaUsd` plus details "Projected monthly cost after rollback" (`deploy.ts:530-537`) via `POST /api/actions/deploy.rollback` (plan mode) | EXISTS | — |
| "Your data stays in place … No migrations are required." | rollback plan warning "Rollback restores the system definition, not data…" (`deploy.ts:542`); `statefulDeletionBlock` refuses a stateful removal. There is no migration concept in Product A | EXISTS (data statement). "No migrations" is not a checked fact | Copy: drop "No migrations are required", or say "Zenith doesn't run migrations on restore." |
| View resource changes | `CompareView` (`compare.tsx:147`) | EXISTS | — |
| Review restore | `ActionConfirm actionId="deploy.rollback" input={environmentId, toRevisionId}` (`dialogs.tsx:41`) | EXISTS | — |
| state2 progress, "Prepare … Revision 2" | the rollback deployment's steps. The first group is relabelled Prepare when the deployment is a rollback: `StoredDeployment.rollbackOf` (`engine.ts:74`) is not on the public `Deployment` type | PARTIAL | Add `rollbackOf?: string` to `Deployment` (`types.ts:406`); fallback is `changeSummary.startsWith("Roll back to")` |
| Cancel restore | `deploy.cancel` on the rollback deployment; the engine hands the origin back (`engine.ts:372-428`) | EXISTS | — |

### 45 Source activity  (states: 2)
- Reference: screens/45-source-activity-state1.*, -state2.*
- Purpose: "Follow a push from GitHub to a deployment and retry failed deliveries."
- Target route: state1 `/p/[slug]/deploys/source`; state2 `/p/[slug]/deploys/source/[deliveryId]`. Reached from the Deploys list header ("Source activity"). Leaves via ← Deploys / ← Source activity, a row (→ state2, or the linked deployment), Retry delivery.
- Layout state1: ← Deploys, H1 "Source activity" and a sentence. Repo card: GitHub mark, `team/atlas-api`, branch `main`, then on the right "Automatic deploys / For pushes to this branch" and a toggle "On". "Recent pushes" with segmented filter All/Failed/Skipped. Rows: branch icon, commit title, `sha author`, branch (mono), `10:01 UTC`, status pill Delivered/Skipped/Failed, chevron. state2: ← Source activity, `GH-481` on the right, H1 "Delivery details", "Today · 09:48 UTC". Card: title plus Failed pill, explanation, rows Repository/Branch/Commit/Pushed by, a collapsible "Delivery report", and Retry delivery (primary).
- Phone: row columns collapse to title, `sha time` and a pill.
- Existing code: `src/app/(product)/p/[slug]/repository/page.tsx` (project-source binding and picker: the repo card's data source), `src/components/sources/repository-picker.tsx`. Nothing for pushes.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Repo `team/atlas-api`, branch `main` | `GET /api/platform/v1/github/project-source?projectId` → `{repository, ref, …}` (`repository/page.tsx:14-23,58`); admin-only today (`:33`) | PARTIAL: read must be allowed for viewers | — |
| Automatic deploys toggle | none | MISSING | `sources.autoDeploy.get(projectId) → {enabled, branch, environmentId}` / `sources.autoDeploy.set(projectId, {enabled, branch?, environmentId?})` |
| Recent pushes list + filter | none: the webhook rejects every event but `installation`, `installation_repositories`, `ping` (`sources/github/webhook.ts:150`) | MISSING | `sources.pushes(projectId, {status?:"all"\|"failed"\|"skipped", limit?, cursor?}) → {pushes: Push[], nextCursor?}` where `Push = {deliveryId, displayId, message, sha, branch, author, at, status:"delivered"\|"skipped"\|"failed", reason?, deploymentId?}` |
| Delivery details card | none | MISSING | `sources.delivery(projectId, deliveryId) → Push & {repository, report: {at, line}[]}` |
| Retry delivery | none | MISSING | `sources.retryDelivery(projectId, deliveryId) → {status, deploymentId?}` |
| "GH-481" | none | MISSING | `Push.displayId` |

### 50 Deployment details  (states: 3)
- Reference: screens/50-deployment-details-state1.*, -state2.*, -state3.*
- Purpose: "Follow each change, see which revision is live and recover a partial deployment."
- Target route: state1 `/p/[slug]/deploys/[deploymentId]` for a finished deployment opened from history (the details layout; 16/16b are the "just finished" layouts. Recommend one route with a `?view=details` toggle or details below the outcome; see Open questions). state2 `/p/[slug]/deploys/[deploymentId]/recovery`. state3 = focused-chrome variant of 15 (logo + project name only), reached from 50-state2 "Retry failed steps". Leaves via ← Deploys, View logs, View metrics, Audit trail, Review recovery, Retry failed steps, Review rollback (→ 38 with `to=`), Cancel deployment.
- States: state1 = details of a stopped multi-service deployment ("Revision 3 · Stopped", "PostgreSQL timed out…"). state2 = "Review recovery" (Service status list plus Production card: Live revision, Current estimate, After retry $125/mo, Retry failed steps (primary), Restore to Revision 2, After rollback $65/mo, Review rollback, and a footnote). state3 = "Deploying changes · Production / Revision 3 · 4 changes · 2 / 3", steps plus live logs (a log card footer with `main b9a421e` and `us-east-1`), "Revision 2 is live" footer with provider "Zenith", "Preview failure", Cancel deployment.
- Layout state1: ← Deploys, then top-right View logs / View metrics / Audit trail with Review recovery (primary) under them. H1 "Revision 3" plus a red "Stopped" pill and a sentence. Left "Services · 4 changes": rows (service logo, name, framework/size, `$12/mo` mono, status pill Ready/Failed/Waiting, expand chevron), then a footer "⚙ Zenith / us-east-1". Right "Release details" card: repo, branch·sha, Trigger, Started by, Approved by, Duration, Live revision, a rule, Current estimate, Before deployment, Planned estimate, footnote.
- Phone: actions collapse into a row of icon buttons; the Release details card sits under the services.
- Existing code: `deployment-detail.tsx` (header, `PhaseTimeline`, `ConnectedDetail` step selection, `LogViewer`, confirms; keep the data plumbing), `output-row.tsx`, `status.ts` (`STATUS_LABEL`: failed→"Failed"; the design says "Stopped").

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| "Revision 3" + "Stopped" pill | status `failed`/`cancelled` → label "Stopped" (`status.ts` `STATUS_LABEL` says "Failed"/"Cancelled") | EXISTS (relabel) | — |
| "PostgreSQL timed out. Revision 2 is still serving traffic." | failed step `targetId` → node name; `error` | PARTIAL | `deployments.failure()` |
| Services list with status Ready/Failed/Waiting | steps grouped by `targetId` (`types.ts:383`): all done → Ready, any failed → Failed, pending/skipped → Waiting, running → Deploying | PARTIAL: pure derivation | `deployments.nodeStatus(deployment, manifest) → {nodeId, name, kind, status:"ready"\|"failed"\|"waiting"\|"running"\|"unchanged"}[]` (new pure fn) |
| "4 changes" | `changeSummary` tally (`types.ts:415`) or a changeset diff of previous vs this revision | PARTIAL | `revisions.changeLines()` (16) |
| Framework "Next.js"/"Node.js", size "10 GB"/"256 MB" | `Service.kind/source` (no framework field); `Resource.config`/`size` (`types.ts:107-117`) | PARTIAL: framework only when detectable (blueprint/image name). Otherwise show the kind | — |
| Per-service "$12/mo" | `estimateForEnvironment(env, manifest).perNode` (`cost/environment.ts:19`, `cost/estimate.ts:48`), but no route exposes it | PARTIAL | `revisions.estimate(revisionId, environmentId) → {totalUsd, perNode: Record<nodeId, usd>, simulated, label}` as `GET /api/revisions/:id/estimate?environmentId=` |
| Expand chevron per service | that node's steps (`ConnectedDetail`, `deployment-detail.tsx`) | EXISTS | — |
| "Zenith / us-east-1" | connection provider + `env.region` | EXISTS | — |
| Repo/branch/sha | as 36 | PARTIAL / MISSING (sha) | `deployments.source()` |
| Trigger "Manual" | always a person or Gimbal today: `actor.type` `user`/`navigator` (`types.ts:452`) | PARTIAL | `deployments.source().trigger` |
| Started by "Arnav B." | `Deployment.actor.name` (`types.ts:417`) | EXISTS | — |
| Approved by "Owner" | not on the deployment; the audit log records `deploy.approve` (`GET /api/projects/:id/audit?action=deploy.approve`, `api/projects/[id]/audit/route.ts:88`) with `input.deploymentId` | PARTIAL | `deployments.approval(deploymentId) → {approvedBy?: Actor, at?}` (audit lookup) |
| Duration "9s" | `totalMs(steps)` | EXISTS | — |
| Live revision "Revision 2" | `env.deployedRevisionId` | EXISTS | — |
| Current estimate $65 | `changesets[envId].cost.currentMonthlyUsd` | EXISTS | — |
| Before deployment $65 | estimate of `previousRevisionId` | PARTIAL | `revisions.estimate(previousRevisionId, envId)` |
| Planned estimate $125 | `current + Deployment.estCostDeltaUsd` (`types.ts:416`) | EXISTS | — |
| View logs / View metrics | `/p/[slug]/logs`, `/p/[slug]/metrics` (other group) | EXISTS | — |
| Audit trail | project audit route `GET /api/projects/:id/audit` → `/workspace/audit?project=&deployment=` | EXISTS | — |
| state2 "Retry failed steps" + "Ready services stay in place…" | the engine has no resume-from-failure. Sandbox steps are idempotent ("Reconcile …" when the node existed, `sandbox/provider.ts:173`), so a full redeploy of the same revision is the honest equivalent | MISSING | `deploy.retry({deploymentId, scope:"failed_steps"})`: the first version redeploys the whole revision and the copy says "Zenith re-runs every step; finished ones are re-checked." |
| state2 "After retry $125/mo" | planned estimate (above) | EXISTS | — |
| state2 "Restore to Revision 2" / "After rollback $65/mo" / Review rollback | `previousRevisionId`; `deploy.rollback` plan `costDeltaUsd` | EXISTS | — |
| state2 "Existing data and backups are preserved…" | rollback warning (`deploy.ts:542`); there are no backups (see 51) | PARTIAL | Copy: drop "and backups" until backups exist |
| state3 log lines "Received deployment plan / Checked service connections / Applying changes" | step events plus provider log lines | PARTIAL | `deployPhases.narrate()` |
| state3 `main b9a421e` | — | MISSING | `deployments.source()` |
| state3 "Preview failure" | prototype affordance | n/a | none |

### 28 Incident details  (panel, states: 1)
- Reference: screens/28-incident-details.*
- Purpose: "Trace the slowdown through API metrics, logs and Gimbal's assessment."
- Target route: `/p/[slug]?panel=incident&alert=<alertEventId>`. Reached from a canvas node status ("Slow responses") click, the Overview alerts list (27, another group), or a notification. Leaves via ← (previous panel), ×, View logs, View metrics, Gimbal's assessment › (opens Gimbal), All alerts (`/p/[slug]/overview/alerts`), Review fix (→ 29).
- Layout: panel header (← "Incident details" ×). The service row (logo, `api`, amber "● Ongoing" pill), H2 "API responses are slow", "Since 09:51 UTC · Atlas / Production", an impact sentence. A "Response time · p95 1.8 s" area chart with a dashed "1 s limit" line and the breach shaded, x-axis times. View logs / View metrics. "∞ Gimbal's assessment ›" plus a paragraph. Sticky footer: "🔔 All alerts ›" and Review fix (primary). The canvas highlights the node with an orange ring and amber status.
- Phone: a full-screen sheet; the chart is full width.
- Existing code: `src/lib/alerts/index.ts` (rules, events, ack), `src/app/api/projects/[id]/alerts{,/events}/route.ts`, `src/app/(product)/p/[slug]/observe/health-strip.tsx`, platform `src/app/(product)/platform/environments/[id]/incidents/page.tsx` (workflow environments only).

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Incident record (title, since, ongoing) | `AlertEvent {summary, firedAt, resolvedAt?, severity, detail, simulated}` (`types.ts:592-615`) via `GET /api/projects/:id/alerts/events`; kinds `health_degraded\|deploy_failed\|budget_exceeded\|replicas_below` (`types.ts:556`) | PARTIAL: no `serviceId`, no latency kind | `incidents.get(alertEventId) → {id, serviceId?, title, impact, status:"ongoing"\|"resolved", since, environmentId, simulated}` (add `nodeId?` to `AlertEvent` when the condition names one service) |
| Service row `api` + "Ongoing" | `!resolvedAt`; service from `AlertEvent.detail` text only | PARTIAL | (same) |
| Impact sentence "Visitors may wait longer…" | none (detail is technical) | MISSING | `incidents.get().impact` |
| p95 response-time chart with "1 s limit" | logsim `ServiceHealth.latencyMs` is one number (`logsim/index.ts:24-33`); `healthHistory` holds state changes, not samples. No latency alert threshold | MISSING | `metrics.series(envId, serviceId, {metric:"latency_p95", window:"15m"}) → {points:{t, v}[], unit:"ms", limit?, simulated}` (shared with the metrics group) |
| View logs / View metrics | `/p/[slug]/logs?service=`, `/p/[slug]/metrics?service=` | EXISTS | — |
| Gimbal's assessment "CPU reached 94%…" | `ops.investigate` covers *failed deployments* only (`navigator.ts:21-75`); there is no CPU metric | MISSING | `incidents.assess(alertEventId) → {summary, evidence: string[], suggestion?: RecoveryOption, simulated}` (nearest: `ops.investigate`; platform `Investigation.hypotheses` at `src/lib/incidents/types.ts:142-164` for workflow environments) |
| All alerts | `/p/[slug]/overview/alerts` | EXISTS | — |
| Review fix | → 29 panel | EXISTS (navigation) | — |
| Canvas node "Slow responses" | `/api/health/:envId` `services[id].status==="degraded"`, `reason` (`api/health/[envId]/route.ts`, `simulated:true`) | EXISTS (simulated, must be labelled) | — |

### 29 Review recovery  (panel, states: 1)
- Reference: screens/29-review-recovery.*
- Purpose: "Check the impact, approve a change and verify that the API recovers."
- Target route: `/p/[slug]?panel=recovery&service=<id>[&alert=<eventId>]`. From 28 Review fix, or 37 "Review scaling". Leaves via Cancel, Simulate (→ simulation panel, another group), primary (action → deployment or restart progress).
- Layout: header (← Review recovery ×). Breadcrumb "api / Atlas / Production", H2 "Choose a fix" with a Simulate button, "This change affects your live API." Radio option cards: "Scale the API · Suggested · 3 to 4 instances · +$8/mo" (selected, orange), "Restart the API · Keep the current capacity", "Restore revision 1 · Return to one instance". "Expected impact · Monthly estimate" table: Capacity 3→4 instances, API cost $24→$32/mo, Atlas total $65→$73/mo. A Gimbal note. Footer: Cancel and a dynamic primary ("Scale to 4 instances" / "Restart service" / "Review restore").
- Phone: a full-screen sheet.
- Existing code: `src/lib/actions/defs/ops.ts` (`ops.restartService`, `ops.scaleService`), `deploy.rollback`, `ActionConfirm`/`useRunAction` (`src/components/screens/shared.tsx:8-9`), `src/components/inspector/plan-first` (plan preview).

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Option list + "Suggested" | none composes them; each action exists separately | PARTIAL | `recovery.options(environmentId, serviceId, {alertEventId?}) → RecoveryOption[]` where `RecoveryOption = {kind:"scale"\|"restart"\|"restore_revision", title, detail, suggested:boolean, input, impact:{capacity?:[from,to], serviceUsd:[from,to], totalUsd:[from,to]}}` |
| Scale the API 3→4, +$8/mo | `ops.scaleService {serviceId, replicas}` (`ops.ts:141`) is a **manifest edit**; its plan carries `costDeltaUsd` from `planFromDiff` (`system/shared.ts:64-90`). The change reaches prod only after `deploy.apply` | PARTIAL: two steps | `recovery.apply(option) → {deploymentId?, result}`: for scale it runs `ops.scaleService` then `deploy.apply`, which honours approval. The panel must say "This deploys a new revision." |
| Restart the API | `ops.restartService` (`ops.ts:65`): **always `simulated: true`**, no provider restart exists (`ops.ts:33-55`), refused for non-available adapters | EXISTS (simulated) | UI must show the plan's warning "Simulated: … nothing is restarted" |
| Restore revision 1 | `deploy.rollback {toRevisionId}` | EXISTS | Primary goes to 38 with `to=` |
| Expected impact: Capacity, API cost, Atlas total | scale plan `costDeltaUsd`; service cost `estimate.perNode`; total `changesets[env].projectedMonthlyUsd` | PARTIAL | `recovery.options().impact` (needs `revisions.estimate`) |
| Gimbal note "More capacity can reduce wait times…" | none | MISSING | `incidents.assess().summary` |
| Simulate | simulation panel (another group) | — | — |
| Cancel | close the panel | EXISTS | — |

### 37 Service health  (panel = service inspector Summary tab, states: 2)
- Reference: screens/37-service-health-state1.*, -state2.*
- Purpose: "See why the API stopped, restart it and verify that requests are getting through."
- Target route: `/p/[slug]?panel=service&service=<id>&tab=summary` when health is crashed. state2 is the same panel during a restart. Leaves via Domains ›, tabs, Restart history, Why did it stop?, Review scaling (→ 29 preselected to scale, or the Scaling tab), View logs, Restart service (→ state2), Cancel restart.
- States: state1 = "api ● Crashed", "API stopped" with explanation, Memory meter `512 / 512 MiB` (red bar, "Limit reached at 10:03 UTC"), rows Revision, Health checks 0 of 3 passing, Last exit "Out of memory · 137", Restarts "2 since 10:00", links, footer View logs / Restart service. state2 = "api ● Restarting", "API / Revision 2 · Restarting the API", a step list Start (Done, "API process started"), Health check (Running, "Waiting for a response"), Connect (Next, "Resume website requests"), Cancel restart.
- Phone: a full-screen sheet; tabs scroll.
- Existing code: service inspector (canvas group owns its shell and tabs), `ops.restartService`, `/api/health/:envId`, `observe/health-strip.tsx`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| "Crashed" status | logsim `ServiceHealth.status: "ok"\|"degraded"` (`logsim/index.ts:25`) only; sandbox `fail_once` logs "CrashLoopBackOff" during a deploy (`sandbox/provider.ts:355-361`) | PARTIAL | `services.health(envId, serviceId) → {status:"online"\|"degraded"\|"crashed"\|"restarting"\|"absent", reason, revisionNumber, checks:{passing, total}, memory?:{usedMb, limitMb, limitReachedAt?}, lastExit?:{reason, code, at}, restarts?:{count, since}, simulated}` |
| "API stopped" + explanation | `ServiceHealth.reason` | PARTIAL | (same) |
| Memory 512/512 MiB, limit reached at | limit only: `SIZE_SPECS[size].memoryMb` (`cost/pricing.ts`, used in `ops.ts:153`); there is no usage | MISSING | `services.health().memory` |
| Revision "Revision 2" | `env.deployedRevisionId` | EXISTS | — |
| Health checks "0 of 3 passing" | `replicasReady/replicasDesired` (replicas, not checks) | PARTIAL | label "0 of 3 replicas ready" until checks exist |
| Last exit "Out of memory · 137" | none | MISSING | `services.health().lastExit` |
| Restarts "2 since 10:00" / Restart history | none (restart records nothing durable; the audit log has `ops.restartService` entries) | MISSING | `services.restartHistory(envId, serviceId) → {at, by: Actor, reason?, simulated}[]` (nearest: audit `?action=ops.restartService`) |
| Why did it stop? | Gimbal; `ops.investigate` is deploy-only | PARTIAL | `incidents.assess()` |
| Review scaling | → 29 or the Scaling tab (`ops.scaleService`) | EXISTS | — |
| "Restarting keeps the same version and monthly cost." | restart plan `costDeltaUsd: 0`, "no revision, no deployment" (`ops.ts:85-87`) | EXISTS | — |
| Restart service | `ops.restartService` (simulated) | EXISTS (simulated) | — |
| state2 Start / Health check / Connect progress | restart returns at once and emits no events | MISSING | `services.restart(envId, serviceId) → {restartId}` and `services.restartStatus(restartId) → {steps:{key:"start"\|"health"\|"connect", status}[], status, simulated}` |
| Cancel restart | none | MISSING | `services.cancelRestart(restartId)` |

### 51 Backups  (panel, states: 3)
- Reference: screens/51-backups-state1.*, -state2.*, -state3.*
- Purpose: "Manage automatic backups and choose a recovery point."
- Target route: `/p/[slug]?panel=backups&resource=<id>` (state1), `&view=schedule` (state2), `&backup=<id>&view=progress` (state3). Reached from the Postgres inspector (a "Backups" entry; canvas group) and 53 "Backups". Leaves via a row (→ 52), Automatic backups › (→ state2), Back up now (→ state3), Done.
- States: state1 = header "← Postgres ×". "Backups · ● Protected". A "Last successful backup · Today, 02:00 UTC · Automatic · 6.4 GB" tile. An "Automatic backups · Daily at 02:00 UTC · 7 days ›" row. "Restore to a copy · UTC" list (Today 02:00 Automatic 6.4 GB; Yesterday; 13 Dec Archived). Footer Done / Back up now. state2 = "Backup schedule": radio cards Daily backup time 02:00/14:00 UTC, Keep backups for 7/14 days, summary rows (Daily at, Retention, Storage estimate "Included"), a "What changes" note, Cancel / Save schedule. state3 = "Backing up Postgres · Your app can keep using the database." with "Saving a snapshot · Running", Database postgres, Previous backup, Next step note, Cancel backup.
- Phone: a full-screen sheet.
- Existing code: **none for Product A.** Manifest policy `PoliciesV2.backup: none|daily|hourly` (default daily, `src/lib/resources/manifest-v2.ts:92-98`) flows into Postgres/Redis specs (`resources/expand.ts:150,164`). AWS RDS gets a fixed 7-day retention (`providers/aws/drivers/data/rds-compile.ts:147-150`). The Zenith provider configures **no** scheduled backups and says so (`providers/zenith/database.ts:204`). Hosted apps: `src/lib/hosted/backup/**` (install-wide sealed bundles, CLI `scripts/hosted/backup.ts`), not per resource. Platform: `data.export` capability (`capabilities/catalog.ts:101`, `execution/portability.ts`), records in `platform.portability` exports (`controlplane/db/repos/portability.ts:21-42`), read via `GET /api/platform/v1/environments/:id/portability`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| "Protected" pill | `policies.backup !== "none"` is a *request* only; whether a provider honours it varies (`zenith/database.ts:204`) | PARTIAL | `backups.policy(envId, resourceId) → {requested:"none"\|"daily"\|"hourly", enforcedBy:"provider"\|"zenith"\|"none", schedule?:{dailyAtUtc, retentionDays}, note}` |
| Last successful backup tile | none | MISSING | `backups.list(envId, resourceId) → {backups: Backup[], lastSuccessful?: Backup}` where `Backup = {id, at, sizeBytes, kind:"automatic"\|"manual", tier:"recent"\|"archived", status:"ready"\|"running"\|"failed"}` (nearest: portability exports, workflow environments) |
| "Automatic backups · Daily at 02:00 UTC · 7 days" | policy granularity only (`daily`), no time; retention fixed at 7 on AWS | PARTIAL | `backups.policy().schedule` |
| Recovery point list (Today / Yesterday / 13 Dec Archived) | none | MISSING | `backups.list()` |
| Back up now | none (nearest: propose `data.export` via `POST /api/platform/v1/capabilities/propose`, approve, then `POST /operations/:id/start-portability`) | MISSING | `backups.create(envId, resourceId) → {backupId, status:"running"}` |
| Done | close the panel | EXISTS | — |
| state2 Daily backup time / Keep backups for | none. Only `policies.backup` is editable via `project.updateManifest` (`project-manifest.ts:94`) | MISSING | `backups.setPolicy(envId, resourceId, {dailyAtUtc:"02:00"\|"14:00", retentionDays:7\|14}) → BackupPolicy` (must go through plan → deploy if it becomes a manifest field) |
| state2 Storage estimate "Included" | none in the catalog (`LIMITATIONS.md:48`: no backup copy prices) | MISSING | `backups.policy().storageEstimate?: {usdMonthly, basis}`. Show "Not estimated" |
| state3 progress "Saving a snapshot · Running", Previous backup | none | MISSING | `backups.status(backupId) → {status, startedAt, step:"snapshot"\|"upload"\|"verify", previous?: Backup}` |
| Cancel backup | none | MISSING | `backups.cancel(backupId)` |

### 52 Restore to a copy  (panel, states: 3)
- Reference: screens/52-restore-to-a-copy-state1.*, -state2.*, -state3.*
- Purpose: "Create a separate database while the original stays live."
- Target route: `/p/[slug]?panel=backups&resource=<id>&backup=<backupId>&view=restore`. From a 51 list row. Leaves via Back (→ 51), Create copy (→ state2), Cancel restore, state3 Backups / Retry restore, and on success → 53.
- States: state1 = review (Recovery point tile "Today, 02:00 UTC · Daily backup · 6.4 GB"; rows Source postgres, New database postgres-restore, Location Zenith · us-east-1, Test copy $0 est., After switching $65/mo; a "Check the recovery time" note). state2 = "Creating a copy · The original database is still live." ("Restoring Postgres · Running", From, To, Next step note, Cancel restore). state3 = "Restore stopped · The archived backup took too long to respond." (postgres Live, Copy Not created, Project estimate $65/mo, "It's safe to retry" note, Backups / Retry restore).
- Phone: a full-screen sheet.
- Existing code: none for Product A. Nearest real path: platform `data.import`, which "writes into a NEW, EMPTY, managed target, then verifies by reading the target back" (`execution/portability.ts:7-9`), recorded as `PortabilityRestore {status:"verified"\|"mismatch", targetResourceId, exportId}` (`controlplane/db/repos/portability.ts:120-138`). The target resource must first exist (`system.addResource` + deploy). Hosted `restoreBackup` (`hosted/backup/restore.ts:138`) is a clean-host install restore, not a copy.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Recovery point tile | none | MISSING | `backups.get(backupId) → Backup` |
| Source / New database name / Location | resource name, `env.region`, connection provider | PARTIAL: names exist; "postgres-restore" is proposed | `backups.restorePlan(envId, resourceId, backupId) → {source, newName, location, testCopyUsdMonthly, afterSwitchUsdMonthly, notes[]}` |
| Test copy "$0 est." / After switching $65/mo | adding a resource can be priced through a `system.addResource` plan (`costDeltaUsd`), but "$0 for a test copy" is not a modelled fact | MISSING | (same; price the copy honestly, never assert $0) |
| Create copy | none (nearest: `system.addResource` + `deploy.apply` + platform `data.import`) | MISSING | `backups.restoreToCopy(envId, resourceId, {backupId, newName}) → {restoreId, targetResourceId}` |
| state2 progress From/To | none | MISSING | `backups.restoreStatus(restoreId) → {status:"running"\|"stopped"\|"ready", from: Backup, to: string, error?, safeToRetry: boolean}` |
| Cancel restore | none | MISSING | `backups.cancelRestore(restoreId)` |
| state3 "Restore stopped", "postgres Live", "Copy Not created" | none | MISSING | `backups.restoreStatus()` |
| Retry restore | none | MISSING | `backups.restoreToCopy()` again |

### 53 Verify and reconnect  (panel, states: 4)
- Reference: screens/53-verify-and-reconnect-state1..4.*
- Purpose: "Test the copy and review the production connection."
- Target route: `/p/[slug]?panel=backups&resource=<id>&restore=<restoreId>&view=verify`. From 52 success. Leaves via Discard copy, Run checks, Back, Switch connection (→ state3 when the environment needs approval, else → state4 via a deployment), Withdraw, Review as owner, View audit event, Backups, Return to Canvas.
- States: state1 = "Verify and reconnect" (api → postgres-restore card; Live database postgres; Recovery point; "API checks · Not tested · Run a read-only query before switching."; Discard copy / Run checks). state2 = "Review switch · Atlas · Production" (`API / DATABASE_URL`, Current postgres, After switch postgres-restore, Recovery point, Project estimate $65/mo; a "Newer changes stay in the original…" note; an "I understand…" checkbox; Back / Switch connection). state3 = "Production approval · Atlas / API / PostgreSQL" (Requested by You, Current database postgres, "Waiting for an owner", "The API stays connected to postgres until the request is approved."; Withdraw / Review as owner). state4 = "Connection verified" (api → postgres-restore with "● Live" and "Read and write checks passed"; Recovery point, Previous database, Approved by Workspace owner, Project estimate; an "Original saved" note; View audit event; Backups / Return to Canvas).
- Phone: a full-screen sheet.
- Existing code: bindings `system.bind` / `system.unbind` (`actions/defs/system/bindings.ts:30,112`), injected env key `bindingEnv()` → `<NAME>_URL` (`src/lib/domain/graph.ts:42-68`), `deploy.apply`, approval `deploy.approve` / `deploy.cancel`, audit route.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| api → postgres-restore card | bindings in the manifest | PARTIAL (the copy does not exist) | — |
| API checks "Not tested" / Run checks | none for Product A. Platform restore readback verdict `verified\|mismatch` (`portability.ts:131`) is the nearest | MISSING | `backups.verifyCopy(restoreId) → {status:"not_tested"\|"running"\|"passed"\|"failed", checks:{name, ok, detail}[]}` |
| Discard copy | `system.removeResource` + deploy (stateful deletion policy applies, `statefulDeletionBlock`) | PARTIAL | `backups.discardCopy(restoreId)` |
| "API / DATABASE_URL" current → after | `bindingEnv()` derives the key from the target name (`graph.ts:53`), so the key would be `POSTGRES_RESTORE_URL`, not `DATABASE_URL` | PARTIAL | `backups.switchPlan(restoreId, serviceId) → {envKey, current, after, projectUsdMonthly, notes[]}` (rebinding must keep the env key stable) |
| "Zenith will pause writes and back up the original before switching" | none | MISSING | part of `backups.switchConnection` (honest label until real) |
| Checkbox acknowledgement | UI only | EXISTS | — |
| Switch connection | `system.unbind` + `system.bind` (manifest) then `deploy.apply` | PARTIAL | `backups.switchConnection(envId, {serviceId, fromResourceId, toResourceId, acknowledged:true}) → {deploymentId, status:"awaiting_approval"\|"applying", finalBackupId?}` |
| state3 "Production approval … Waiting for an owner" | `env.policies.approvalRequired` → deployment `awaiting_approval` (`engine.ts:834-838`) | EXISTS | — |
| Withdraw | `deploy.cancel` on the parked deployment | EXISTS | — |
| Review as owner | `deploy.approve` (admin, `deploy.ts:320`) | EXISTS | — |
| state4 "Connection verified · Live · Read and write checks passed" | deployment `succeeded` (verify steps done); read/write checks none | PARTIAL | `backups.verifyCopy()` after the switch |
| Approved by "Workspace owner" | audit `deploy.approve` | PARTIAL | `deployments.approval()` |
| "Original saved" (final backup) | none | MISSING | `switchConnection().finalBackupId` |
| View audit event | `/workspace/audit?…` via `GET /api/projects/:id/audit` | EXISTS | — |
| Backups / Return to Canvas | navigation | EXISTS | — |

## Shared components this group needs

| Component (proposed) | Used by screens | Exists today? | Notes on variants |
| --- | --- | --- | --- |
| `deployPhases` (pure lib: `group`, `current`, `narrate`, `failure`, `nodeStatus`) in `src/lib/deploy/phases.ts` | 15, 15b, 15c, 16, 16b, 36, 38s2, 50 | partly in `phase-timeline.tsx` (`phaseState`, `totalMs`, `stepMs`) | One source of truth for the Build/Deploy/Verify mapping. Rollback relabels group 1 "Prepare"; retry adds "Source" when a SHA exists |
| `StepProgress` (segmented bar + numbered rows) | 15, 15b, 15c, 50s3 (full); 16, 16b, 36 (finished, check/! icons + durations); 36s2, 38s2, 37s2, 51s3, 52s2 (compact, radio icons, Done/Running/Next) | `phase-timeline.tsx` (4 phases, different look) | Three densities: `live`, `summary`, `compact`. Status text colours: In progress orange, Done green, Timed out/failed red, Skipped/Waiting/Next grey |
| `LiveLog` (terminal card) | 15, 15b, 15c, 50s3 | `log-viewer.tsx` (full viewer) | Header: live dot + elapsed. Optional footer (branch·sha, region). Current line orange with caret. Phone drops the phase column |
| `LiveRevisionBar` ("● Revision N is live · sentence · address") | 15, 50s3, (36s2, 38s2 as a subtitle) | none | Right slot: address or provider |
| `OutcomeHeader` (icon + H1 + sentence) | 16, 16b, 36, 53s4, 52s3 | none | Tones: success (green check), stopped (red !), and the compact eyebrow form "● Attempt 2 / API" |
| `DetailCard` / `KeyValueRows` | 16, 16b, 36, 38, 45s2, 50, 52, 53 | `Card`, `output-row.tsx` | Mono values, a link value with an external icon, a divider row, a "from → to" value |
| `FlowFooter` (left secondary + Gimbal link / right secondary + primary) | 16, 16b, 36, 38; panel footers 28, 29, 37, 51-53 | none | Phone: two full-width rows |
| `GimbalLink` ("∞ What changed? ›") | 16, 16b, 36, 37, 28 | none (assistant group) | Opens Gimbal with a seeded prompt (deployment/alert id) |
| `StatusPill` | 50 (Ready/Failed/Waiting), 45 (Delivered/Skipped/Failed), 28 (Ongoing), 37 (Crashed/Restarting), 51 (Protected), 53 (Live), 50 (Stopped) | `ui/status-dot.tsx`, `ui/chip.tsx` | Dot + label, tinted background |
| `OptionCard` radio list | 29, 51s2, 38 (release picker) | none | Orange selected tint; "Suggested" tag; trailing radio or check |
| `ImpactTable` (label · from → to) | 29, 38, 53s2 | `ui/cost-delta.tsx` | Header "Expected impact · Monthly estimate" |
| `PanelShell` (← title × / body / sticky footer / phone sheet) | 28, 29, 37, 51, 52, 53 | owned by the canvas group | Header variant with a resource logo ("← 🐘 Postgres") |
| `ServiceRow` (logo, name, sub, $/mo, pill, chevron) | 50, 50s2 (and overview/canvas groups) | none | — |
| `ThresholdChart` (area + dashed limit + breach shading) | 28 | none (metrics group) | — |

## Stub list

| Stub | Signature | Used by | Nearest real backend | Honest UI label while stubbed |
| --- | --- | --- | --- | --- |
| `deploy.retry` | `({deploymentId, scope?:"all"\|"failed_steps"}) → {deploymentId, revisionId, attempt}` | 16b, 36, 50s2 | `engine.start` (`engine.ts:758`) with the same `revisionId`; `deploy.rollback(toRevisionId)` (`engine.ts:886`) | Small backend addition; until then, disable with "Retry isn't available yet — deploy the draft again or roll back." |
| `deployments.failure` | `(deployment) → {kind, group, stepId, headline, detail, firstErrorLine?, fix?}` | 16b, 36, 50 | failed `DeploymentStep.error`, `Deployment.error` (`types.ts:389,421`) | none needed (derived); always offer the raw error under "Details" |
| `deployments.source` | `(deploymentId) → {repository, branch, commitSha?, commitMessage?, author?, trigger}` | 36, 50, 38 | `Service.source` git repo/ref (`types.ts:74-78`); approved source snapshot `commitSha` (`execution/source-snapshot.ts:23`) | Hide the SHA/message rows; Trigger shows "Manual" or "Gimbal" from `actor.type` |
| `deployments.attempt` | field `Deployment.attempt?: number` | 36 | count of same-revision deployments | Omit "Attempt N" |
| `deployments.approval` | `(deploymentId) → {approvedBy?: Actor, at?}` | 50, 53s4 | audit `deploy.approve` (`api/projects/[id]/audit/route.ts:88`) | "—" when not found |
| `deployments.nodeStatus` | `(deployment, manifest) → {nodeId, name, kind, status}[]` | 50 | steps by `targetId` (`types.ts:383`) | derived; no label |
| `deployPhases.narrate` | `(steps, events) → LogLine[]` | 15-15c, 50s3 | `step`/`log` events (`types.ts:445-447`) | none (derived) |
| `revisions.title` / `revisions.changeLines` | `(revisionId[, previousId]) → string / string[]` | 15, 16, 16b, 50 | `Revision.message`; `diffManifests` (`domain/graph.ts`) over `GET /api/revisions/:id` | none |
| `revisions.estimate` | `GET /api/revisions/:id/estimate?environmentId= → {totalUsd, perNode, simulated, label}` | 50, 29, 38 | `estimateForEnvironment` (`cost/environment.ts:19`) | "Estimate" (already the product term); "simulated" on sandbox |
| `revisions.commit` | `(revisionId) → {sha, repository}?` | 38 | as `deployments.source` | show "Revision N" instead of a SHA |
| `RevisionMeta.deployedTo` | add the field to the type | 38 | already on the wire (`revisions/route.ts:34`) | — |
| `Deployment.rollbackOf` | expose the existing stored field | 38s2 | `StoredDeployment.rollbackOf` (`engine.ts:74`) | — |
| `sources.autoDeploy.get/set` | `(projectId[, {enabled, branch?, environmentId?}]) → {enabled, branch, environmentId}` | 45 | none (GitHub binding: `/api/platform/v1/github/project-source`) | Toggle disabled: "Automatic deploys aren't available yet. Deploy from Review changes." |
| `sources.pushes` | `(projectId, {status?, limit?, cursor?}) → {pushes: Push[], nextCursor?}` | 45 | none (webhook accepts only installation events, `sources/github/webhook.ts:150`) | Empty state: "Zenith doesn't receive GitHub pushes yet." Never show sample rows |
| `sources.delivery` / `sources.retryDelivery` | `(projectId, deliveryId) → Push & {report}` / `→ {status, deploymentId?}` | 45s2 | none | route renders "Not available yet" |
| `incidents.get` | `(alertEventId) → {id, serviceId?, title, impact, status, since, environmentId, simulated}` | 28, 29 | `AlertEvent` (`types.ts:592`), `GET /api/projects/:id/alerts/events` | "Simulated" chip when `simulated` (health-derived alerts always are) |
| `incidents.assess` | `(alertEventId) → {summary, evidence[], suggestion?: RecoveryOption, simulated}` | 28, 29, 37 | `ops.investigate` (`navigator.ts:76`); platform `Investigation` (`incidents/types.ts:142`) | "Gimbal can't assess this yet. Open Gimbal to ask." |
| `metrics.series` | `(envId, serviceId, {metric, window}) → {points, unit, limit?, simulated}` | 28 | logsim `latencyMs` single value (`logsim/index.ts:28`) | "Simulated" chip; shared with the metrics group |
| `recovery.options` | `(envId, serviceId, {alertEventId?}) → RecoveryOption[]` | 29 | `ops.scaleService`/`ops.restartService`/`deploy.rollback` plans | No "Suggested" tag until real; list all three neutrally |
| `recovery.apply` | `(option) → {deploymentId?, result: ActionResult}` | 29 | `ops.scaleService` + `deploy.apply`; `ops.restartService`; `deploy.rollback` | Restart: "Simulated — nothing is restarted" (from the plan warnings) |
| `services.health` | `(envId, serviceId) → {status, reason, revisionNumber, checks, memory?, lastExit?, restarts?, simulated}` | 37, 28 | `/api/health/:envId` (`simulated:true`) | "Simulated health" chip; hide memory/exit/restarts rows when absent |
| `services.restartHistory` | `(envId, serviceId) → {at, by, reason?, simulated}[]` | 37 | audit `ops.restartService` entries | "Restarts Zenith ran" (from audit), not process restarts |
| `services.restart` / `restartStatus` / `cancelRestart` | `→ {restartId}` / `(restartId) → {steps, status, simulated}` / `(restartId) → void` | 37s2 | `ops.restartService` (one-shot, simulated) | "Simulated restart"; no Cancel button |
| `backups.policy` / `backups.setPolicy` | `(envId, resourceId) → BackupPolicy` / `(envId, resourceId, {dailyAtUtc, retentionDays}) → BackupPolicy` | 51, 51s2 | `PoliciesV2.backup` (`manifest-v2.ts:98`), `backupRetentionFor` (`rds-compile.ts:147`), `zenith/database.ts:204` | Show the policy truthfully: "Requested: daily. AWS keeps 7 days; Zenith doesn't schedule backups." Time and retention choices disabled |
| `backups.list` / `backups.get` | `(envId, resourceId) → {backups, lastSuccessful?}` / `(backupId) → Backup` | 51, 52 | platform portability exports (`GET /api/platform/v1/environments/:id/portability`) | Empty state: "Zenith doesn't list backups yet. AWS: use RDS automated backups in the console." |
| `backups.create` / `status` / `cancel` | `(envId, resourceId) → {backupId}` / `(backupId) → {status, step, previous?}` / `(backupId) → void` | 51, 51s3 | `data.export` capability (`capabilities/catalog.ts:101`) via propose → approve → `start-portability` | "Back up now" disabled: "Not available yet" |
| `backups.restorePlan` / `restoreToCopy` / `restoreStatus` / `cancelRestore` | see 52 table | 52 | `data.import` into a new empty managed target (`execution/portability.ts:7-9`), `PortabilityRestore` (`repos/portability.ts:120`) | Whole flow behind "Restore isn't offered by Zenith yet" (LIMITATIONS.md:10) |
| `backups.verifyCopy` / `discardCopy` | `(restoreId) → {status, checks}` / `(restoreId) → void` | 53 | restore readback `status: verified\|mismatch` | as above |
| `backups.switchPlan` / `switchConnection` | `(restoreId, serviceId) → {envKey, current, after, projectUsdMonthly, notes}` / `(envId, {serviceId, fromResourceId, toResourceId, acknowledged}) → {deploymentId, status, finalBackupId?}` | 53s2-4 | `system.unbind`/`system.bind` + `deploy.apply` (+ approval) | Switching a binding is real; the "pause writes + final backup" promise must not be shown until it exists |

## Suggested work split

| Worker | Owns (files/folders) | Screens | Size |
| --- | --- | --- | --- |
| W1 Deploy run core | `src/lib/deploy/phases.ts` (new pure lib + tests), `src/components/deploy/{step-progress,live-log,live-revision-bar,outcome-header}.tsx` (new), `src/components/deploy/live-progress.tsx`, `deployment-state.ts`, `src/components/ui/phase-timeline.tsx`, new `src/app/(product)/p/[slug]/deploys/[deploymentId]/page.tsx` + `run-view.tsx` + `result-view.tsx` | 15/15b/15c (M), 16 (S), 16b (S) | L |
| W2 Failure, retry, details | `src/app/(product)/p/[slug]/deploys/[deploymentId]/{failed-build-view,details-view}.tsx`, `.../[deploymentId]/recovery/page.tsx`, `src/app/(product)/p/[slug]/deploys/{deployment-detail,status,output-row}.tsx`, stub module `src/lib/stubs/deployments.ts` (`deploy.retry` client stub, `deployments.source/approval/attempt`, `revisions.estimate`) | 36 (M), 50 ×3 states (L) | L (starts after W1 lands `phases.ts` + `StepProgress`; can build on their props contract on day 1) |
| W3 Restore + source | `src/app/(product)/p/[slug]/deploys/restore/**`, `src/app/(product)/p/[slug]/deploys/source/**`, `src/app/(product)/p/[slug]/revisions/**` (fold into or redirect to restore), `src/components/shell/project-context.tsx` (`RevisionMeta.deployedTo` only), `src/lib/stubs/sources.ts` | 38 (M), 45 ×2 (M) | M-L |
| W4 Incident & service recovery panels | `src/components/panels/{incident,recovery,service-health}/**`, `src/lib/stubs/{incidents,recovery,services}.ts` | 28 (M), 29 (M), 37 ×2 (M) | L |
| W5 Data recovery panels | `src/components/panels/backups/**` (list, schedule, progress, restore, verify, switch), `src/lib/stubs/backups.ts` | 51 ×3 (M), 52 ×3 (M), 53 ×4 (M) | L (mostly stub-driven honest empty and disabled states) |

Shared primitives (`StatusPill`, `DetailCard`, `FlowFooter`, `OptionCard`, `ImpactTable`, `PanelShell`) should come from the design-system worker. If they are not ready, W1 owns `DetailCard`/`FlowFooter` and W4 owns `OptionCard`/`ImpactTable`.

## Open questions / conflicts

1. **Backups and restore vs LIMITATIONS.md:10** ("Zenith does not back up or restore `aws:rds_instance` databases, and the product offers no restore"). Screens 51–53 present a full backup/restore product. *Recommend:* build the panels, but drive them only from stubs that render honest empty and disabled states, plus the real manifest backup policy. Show no recovery points, sizes or "Protected" claim unless a provider reports them. Gate the panels behind a feature flag until there is a real backend (likely platform `data.export`/`data.import` for workflow environments).
2. **"Retry" semantics.** The design retries *the same revision* ("Retry the same commit", "Attempt 2", "Retry failed steps"). The product can only deploy a new revision from the working copy, or redeploy an old revision labelled as a rollback. *Recommend:* add a real `deploy.retry` action (small: `engine.start` with the same `revisionId`) rather than faking it with `deploy.rollback`. "Retry failed steps" ships as a full idempotent redeploy, with copy that says so.
3. **Single-service builds ("Attempt 2 / API").** The engine deploys whole environments. *Recommend:* drop the "/ API" scope until per-service deploys exist.
4. **"Press F / Preview failure" affordances** (15, 50s3) are prototype controls. *Recommend:* do not ship them. Failure rehearsal already exists honestly through `ZENITH_CHAOS` on sandbox services.
5. **Restart is always simulated** (`ops.ts:33-55`), yet 37-state2 shows a 3-step live restart with Cancel. *Recommend:* show a single simulated result with the action's own warning text. No progress steps and no Cancel until a provider implements restart.
6. **Metrics shown as measurements** (p95 1.8 s chart, CPU 94%, memory 512/512 MiB, exit 137). The only data is the seeded log simulator (`/api/health` `simulated:true`). *Recommend:* every number carries the "Simulated" chip. Rows with no source at all (memory usage, exit code, restarts, CPU) are hidden, not invented.
7. **Two layouts for one deployment.** 16/16b ("just finished") and 50-state1 ("details") both describe a finished deployment at the same draft route. *Recommend:* `/deploys/[id]` shows the 16/16b/36 outcome layout when opened within a few minutes of the end *from the live view*, and the 50 details layout from history. Alternatively, always render 50 with the outcome header on top. The orchestrator should pick one.
8. **50-state3 uses focused chrome** (logo + project, no tabs) while 15 uses the full project chrome for the same "deploying" content. *Recommend:* one component with a `chrome="focused"|"project"` prop. Use focused only when launched from a recovery flow (`/deploys/[id]/recovery` → retry).
9. **"Stopped" vs "Failed".** The design calls failed and cancelled deployments "Stopped". *Recommend:* relabel in `status.ts`. Keep "Rolled back" distinct. Note that `rolled_back` is set on the *origin* deployment (`engine.ts:728-731`), not on the rollback.
10. **"Your data stays in place… No migrations are required"** (38). Product A has no migration concept to check. *Recommend:* keep the data sentence (true by the rollback contract) and drop the migrations claim.
11. **53 env key "DATABASE_URL".** Bindings derive `<TARGETNAME>_URL` (`graph.ts:53`), so a switch to `postgres-restore` changes the key. *Recommend:* the switch flow must keep the consumer's key stable (an alias on the binding) before it can be real. Flag it for the backend backlog.
12. **Source activity route.** The draft puts it at `/p/[slug]/deploys/source`, while `/p/[slug]/source` already exists as the "system as code" manifest editor (`source/page.tsx`). *Recommend:* keep `/deploys/source` as drafted to avoid the clash, and rename nothing.
