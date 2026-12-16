# Canvas panels — design → code map

Screens: 11, 12, 13, 14, 17, 18, 19, 20, 21, 22, 23, 39, 40, 41. All are right-hand panels (≈466px, rounded, floating
inside the canvas area, below the project toolbar) over `/p/[slug]`; on phones the panel replaces the canvas as a
full-screen sheet under the project toolbar (view tabs stay; hosting selector, Est. and Add service drop out).

## Group summary

- Replaces `src/components/inspector/**` (one `Inspector` shell + per-entity editors with tabs Config / Env & secrets /
  Connections / Operations / Danger, `service-editor.tsx:202-219`) with a **panel framework** + four service tabs
  (Summary / Configuration / Variables / Scaling) and nine task panels (connection, add-service catalogue, service setup,
  review changes, domains & networking, connect a domain, domain status, health checks, custom domains).
- Selection already lives in `src/components/map/system-map.tsx:88` (`target: InspectorTarget`) with deep links
  `?select=` / `?review=1` read once (`system-map.tsx:149-170`). The redesign makes it URL state:
  `?panel=<name>&service=<id>&tab=<tab>` (one `usePanelRoute()` hook, replaces `setTarget`).
- Every mutation today goes through `PlanFirst` (`inspector/plan-first.tsx:55`) → `planAction`/`executeAction`
  (`src/lib/client/api.ts:51,59`) → `POST /api/actions/[actionId]`. The design has **no per-field Apply button**: forms end
  in "Done", and all money/risk moves to **Review changes** (14). The working manifest *is* the draft
  (`Project.workingManifest`, types.ts:277); per-environment `Changeset` (types.ts:514) is the diff against the deployed
  revision. So: "stage" = execute a `system.*` manifest action; "Deploy" = `deploy.apply`. See Open question 1.
- Review changes (14) replaces `DeployDock` + `ChangesReview` (`src/components/deploy/deploy-dock.tsx`,
  `changes-review.tsx:61`) as a panel; the dock's resting pill becomes the canvas **Proposed change** chip.
- Biggest gaps (no manifest field and no backend): build/start commands + runtime, automatic deploys, autoscaling,
  CPU/memory usage, health-check timing (expected status, interval, timeout, grace, threshold), connection tests,
  private network hostname, primary address, the service catalogue entries MySQL/MongoDB/Persistent volume/Supabase.
- Custom domains backend **exists** (Platform family, Zenith-managed environments only, admin, browser session):
  `GET/POST /api/platform/v1/environments/:id/domains`, `/verify`, `/revoke` — but it proves ownership with a **TXT
  challenge**, is **environment-scoped (not per service)**, **refuses wildcards**, and has **no UI consumer today**.
  Per-host certificate status exists only as an unexposed library function (`managed-serving/readiness.ts:113`).
- All live numbers on these panels (instances running, latency, "Healthy", restart history) come from
  `GET /api/health/[envId]`, which is **always `simulated: true`** (`src/app/api/health/[envId]/route.ts:24-31`). Every
  such element must carry the existing simulated label.

## Screens

### 11 Service inspector  (states: 1) — and 20 Service summary (states: 1)

- Reference: screens/11-service-inspector.*.webp, screens/20-service-summary.*.webp
- Purpose: "Inspect a service, check its configuration and follow its connections." / "Check service health, cost,
  connections and the latest deployment." 11 and 20 are the **same panel, Summary tab**; 20 adds a "Service health ·
  Restart history" row. Implement once (20 is the full variant); 11 is the same panel with health row hidden when no
  deployment.
- Target route: `/p/[slug]?panel=service&service=<id>` (tab defaults to `summary`). Reached by clicking a service node,
  node `…` menu (`map/node-menu.tsx`), `?select=` deep links (Security findings), Overview service lists. Leaves:
  ✕ (clears `panel`), Domains › (→ 21), status chip › (→ incident/alerts, other group 27/28), CPU/Memory › (→ Metrics
  tab `/p/[slug]/metrics?service=`), connection rows › (→ 13), + Connect (→ bind mode on canvas, existing
  `exitBind`/bind flow in system-map), Revision 2 › (→ `/p/[slug]/deploys/<deploymentId>`), View logs / View metrics.
- Layout: PanelHeader (service mark 40px, name, status chip "● Online · Slow responses ›", mono hostname, "Domains ›"
  link, ✕) → InspectorTabs → KV rows (Service, Hosting, Instances, Monthly cost) → MetricTiles (CPU, Memory, 2-up,
  chevron) → [20: Service health row with "Restart history ›"] → Connections section (title + "+ Connect", ConnectionRow
  list `web → api`) → Revision row (`Revision 2 · 16 min ago ›`) → footer: two equal secondary buttons View logs / View
  metrics.
- Phone: full sheet; header + tabs identical; tabs scroll horizontally if needed; footer buttons stay side by side.
- Existing code: `inspector/inspector.tsx` (shell, header, focus, drawer <1400px — keep focus/a11y logic, replace
  layout), `inspector/service-editor.tsx` (`NodeLinks` :34 → footer links; `OpsPanel` :79 restart moves to node menu /
  Overview), `inspector/binding-list.tsx` (Connections list), `map/graph-model.ts:15` `HealthPayload`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Service mark (Node/Python/Next logos) | none; `Service.kind` (types.ts:88) + `source` only. Icon set in sheets/brand-services-tools | PARTIAL | `serviceMark(service, analysis?)` pure helper: kind→Lucide fallback; runtime logo only when known (see 17 Runtime) |
| Name `api` | `Service.name` | EXISTS | — |
| Hostname `api.atlas.app` | `Route.host` (types.ts:131) of route bound to service via `http` binding (`Binding.from=route.id,to=service.id`) | EXISTS (derive) | `primaryHostFor(manifest, serviceId)` pure selector |
| Status chip "Online · Slow responses" | `/api/health/[envId]` → `services[name].status` ok/degraded + `reason` (`lib/logsim/index.ts:24`) | PARTIAL (simulated) | none; must render SimulatedChip |
| "Domains ›" | → panel 21 | EXISTS (nav) | — |
| Service: "API service" | `Service.kind` web/worker/cron/static; "API" vs "Web" distinction does not exist | PARTIAL | `serviceKindLabel(service, routes)`: web+public route="Web service", web w/o route="Private API" |
| Hosting: "Zenith · us-east-1" | `Environment.target` (types.ts:339 provider/region) ?? connection provider + `Environment.region`; per-node override `ManifestV2.nodePlacement` | EXISTS | — |
| Instances "3 running" | `health.services[name].replicasReady` / `replicasDesired`; desired = `Service.replicas` (types.ts:97) | PARTIAL (simulated) | — |
| Monthly cost "$24" | `changeset.cost.perNodeMonthlyUsd[id]` (types.ts:507, env-priced) else `nodeMonthlyCostUsd` (`lib/cost/pricing.ts:31`) | EXISTS | — |
| CPU 94% / Memory 430 MiB tiles | nothing in Product A; logsim has no cpu/mem; LIMITATIONS: "Real metrics ingestion ⬜" | MISSING | `metrics.serviceUsage(envId, serviceId) → { cpuPct?: number; memoryMiB?: number; simulated: true; source }` |
| Service health / Restart history | `health.services[name].history: HealthEvent[]` (logsim :36) | PARTIAL (simulated; no restarts, only status changes) | — (label "Health changes, simulated") |
| Connections rows `web → api`, `api → Postgres` | `manifest.bindings` filtered by from/to (`binding-list.tsx`), `nodeLabel` (`inspector/logic.ts`) | EXISTS | — |
| "+ Connect" | canvas bind mode (system-map `exitBind`, bind flow) → `system.bind` (`defs/system/bindings.ts:30`) | EXISTS | — |
| Revision 2 · 16 min ago | `Environment.deployedRevisionId` → payload `revisions[]` meta (`api/projects/[id]/payload.ts`) `number`, `createdAt` | EXISTS | — |
| View logs | `/p/[slug]/observe?service=<id>` today (`service-editor.tsx:39`) → `/p/[slug]/logs?service=` | EXISTS (route rename by other group) | — |
| View metrics | Observe page; metrics tab is other group | PARTIAL | — |
| ✕ close / Esc | `Inspector onClose`, `map/keyboard.ts` Escape | EXISTS | — |

### 17 Service configuration  (states: 1)

- Reference: screens/17-service-configuration.*.webp
- Purpose: "Choose the source, build and start commands for a service."
- Target route: `?panel=service&service=<id>&tab=configuration`. Leaves: Change repository › (→ repo picker, GitHub
  group 04*/source), Ask Gimbal, Done (closes panel; changes staged).
- Layout: PanelHeader → tabs → Section "GitHub source" (title icon + "Change repository ›" button) → KV-select rows
  Repository (mono, ▾), Branch (mono, ▾) → ToggleRow "Automatic deploys / Deploy when this branch changes." → Section
  "{ } Build and run": Runtime (mono, read-only), Build (mono ▾), Start (mono ▾) → Collapsible "Advanced settings +"
  → PanelFooter (Ask Gimbal · Done).
- Phone: same stack, footer sticky.
- Existing code: `service-editor.tsx:221-358` (config tab: name, kind, source image/repo+ref, size, replicas, port,
  health path, schedule; `PlanFirst` system.updateService), `inspector/logic.ts` (`serviceDraft`,
  `serviceUpdateInput`, `serviceEditIssues`), `editor-parts.tsx` `useUpstreamGuard`/`StaleNotice` (keep).

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Section switches GitHub vs image | `Service.source.type` git/image/blueprint (types.ts:72) | EXISTS | — (image source shows "Container image" section with `source.image`) |
| Repository `team/atlas-api` ▾ | `source.repo` (git); write `system.updateService {repo}` (`defs/system/services.ts:109`) | EXISTS | — |
| Repository list for ▾ / "Change repository" | `GET /api/platform/v1/github/binding` (admin), `github/discovery`, `github/project-source` | PARTIAL (admin-only, workspace binding flow) | `sources.listRepositories(workspaceId) → {fullName, defaultBranch}[]` wrapper |
| Branch `main` ▾ | `source.ref` (types.ts:77); options `GET /api/platform/v1/github/branches?bindingId=&cursor=` | PARTIAL (needs bindingId, admin) | — |
| ⚠ updateService with `repo`/`ref` rebuilds `source` and **drops `dockerfile`, `contextDir`, `contextDigest`** (`services.ts:132`) | — | PARTIAL (bug for this form) | extend `system.updateService` to patch git fields in place |
| Automatic deploys toggle | none; GitHub webhook handles installation events only (`lib/sources/github/webhook.ts`) | MISSING | `sources.setAutoDeploy(projectId, serviceId, envId, enabled) → {enabled, branch}`; manifest has no field |
| Runtime "Node.js 20" | not in manifest; detected read-only by source analysis `SourcePlanBuild.language` (`lib/analysis/summary.ts:44`) | PARTIAL (read-only, analysis only) | `analysis.serviceBuildFacts(projectId, serviceId) → {language?, buildCommand?, startCommand?, confidence}` |
| Build `npm run build` ▾ | not in manifest (`Service` has no build field); detected `SourcePlanBuild.buildCommand` (summary.ts:46) | MISSING (as editable) | manifest field `source.buildCommand?` + `system.updateService` input |
| Start `node server.js` ▾ | not in manifest; detected `SourcePlanService.startCommand` (summary.ts:34) | MISSING (as editable) | manifest field `startCommand?` (argv) + updateService input |
| Advanced settings: name, kind, port, dockerfile, context dir, schedule (cron) | `Service.name/kind/port/schedule`, `source.dockerfile/contextDir` (types.ts:78-80); all via `system.updateService` except dockerfile/contextDir | PARTIAL | add `dockerfile`, `contextDir` to UpdateService input |
| Ask Gimbal | Navigator page `/p/[slug]/navigator` (`components/navigator/navigator-screen.tsx`), no prefill param | PARTIAL | `gimbal.open({ projectId, context: {panel, serviceId}, goal? })` client hook (shared with all groups) |
| Done | today `PlanFirst` "Apply change" | PARTIAL | see Open question 1 (`useStagedEdit`) |
| Stale guard when someone else edits | `useUpstreamGuard`, `StaleNotice` (`editor-parts.tsx`) | EXISTS | — |

### 18 Variables and secrets  (states: 1)

- Reference: screens/18-variables-and-secrets.*.webp
- Purpose: "Manage values and connect services without exposing credentials."
- Target route: `?panel=service&service=<id>&tab=variables` (`&kind=secrets` for the second segment).
- Layout: tabs → SegmentedControl (`{ } Variables` | `🛡 Secrets`) → section "Environment" + "⤓ Import .env" →
  VarRow list (mono KEY, value below; hover edit ✎ / delete 🗑; linked row "↔ Postgres · private URL ›") → dashed
  "+ Add variable" → helper text → footer (Ask Gimbal · Done).
- Phone: same; row actions always visible.
- Existing code: `inspector/env-panel.tsx` (`EnvPanel` :227, `EnvRow` :53, `StoreOffNotice` :32 — keep all logic,
  restyle rows), `lib/client/secrets` (`useSecrets`), `GET /api/secrets` (metadata only, never values).

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Variables list (NODE_ENV=production…) | `Service.env[]` with `value` (types.ts:102, `EnvVar` :64) | EXISTS | — |
| Secrets segment | `Service.env[]` with `secretRef`; metadata (version, updatedAt, by) from `GET /api/secrets` | EXISTS | — |
| Add variable / edit ✎ | `system.setEnvVar {serviceId,key,value}` (`defs/system/env-vars.ts:24`) — overwrites existing key | EXISTS | — |
| Delete 🗑 | `system.setEnvVar {value:null}`; secret: `system.removeSecret` (`defs/system/secrets.ts:545`) | EXISTS | — |
| Add secret | `system.setSecret {serviceId,key,secretValue}` (secrets.ts:225); store-off state `configured:false` | EXISTS | — |
| Rotate secret (not drawn, keep) | `system.rotateSecret` (secrets.ts:442) | EXISTS | — |
| Linked row `DATABASE_URL ← Postgres · private URL` | binding-injected env: `bindingEnv()` (`lib/domain/graph.ts:42`) → keys are `<TARGET>_URL/HOST/PORT/USER/PASSWORD/DATABASE` (e.g. `POSTGRES_URL`), **not** `DATABASE_URL`; aliasing not supported | PARTIAL | — show real injected keys read-only; aliasing would need `Binding.envAlias?` (manifest change) |
| Conflict hand-set vs injected key | validation error (`graph.ts:172-185`) | EXISTS | — |
| Import .env | none (no dotenv parser in product A) | MISSING | `env.importDotenv(projectId, serviceId, text) → plan of setEnvVar/setSecret items` (client-side parse + batched actions acceptable) |
| Helper "Changes take effect after deployment." | true: manifest edit → changeset | EXISTS | — |

### 19 Resources and scaling  (states: 1)

- Reference: screens/19-resources-and-scaling.*.webp
- Purpose: "Adjust capacity and review the monthly estimate before deploying."
- Target route: `?panel=service&service=<id>&tab=scaling`.
- Layout: tabs → usage strip (CPU 94% · Memory 430 MiB) → "Size per instance" SizeCard grid (2 cards, selected = orange
  border + ✓) → ToggleRow Autoscaling → Stepper row "Instances − 3 +" → Monthly estimate block ("$8 each", This
  service $24/mo, highlighted Project total $65/mo) → helper "Changes apply after you review and deploy." → footer.
- Phone: size cards stay 2-up; stepper right-aligned.
- Existing code: `service-editor.tsx:79` `OpsPanel` scale section, `editor-parts.tsx:71` `SizeField`, `:40` `CostHint`,
  `:60` `serviceCost` (keep), `lib/cost/pricing.ts:58` `SIZE_SPECS`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| CPU / Memory strip | none | MISSING | `metrics.serviceUsage` (same as 11) |
| Size per instance cards | `Service.size` nano/small/standard/performance (types.ts:95); specs `SIZE_SPECS` (pricing.ts:58): 0.25/0.5/1/2 vCPU, 256/512/1024/**4096** MB | PARTIAL (4 sizes, design shows 2; design "2 vCPU · 2 GB" ≠ performance 4 GB) | — render all four from SIZE_SPECS |
| Write size / instances | `ops.scaleService {serviceId,replicas?,size?}` (`defs/ops.ts:141`) or `system.updateService` | EXISTS | — |
| Instances stepper 0–10 | `Service.replicas` int 0..10 (types.ts:97); hidden for cron/static | EXISTS | — |
| Autoscaling toggle | no manifest field, no provider support | MISSING | manifest `autoscale?: {min,max,targetCpuPct}` + `system.updateService`; until then render disabled with reason |
| "$8 each" | `SERVICE_MONTHLY[size]` (pricing.ts:12; small=$7, standard=$14) — not exported per replica | PARTIAL | export `perReplicaMonthlyUsd(size)` from pricing.ts |
| This service $24/mo | `serviceCost(m,id,patch).projected` | EXISTS | — |
| Project total $65/mo | `changeset.projectedMonthlyUsd` (types.ts:518) for current; with local edit: `monthlyCostUsd(probe)` (pricing.ts:49) | EXISTS | — |
| Estimate provenance (catalog vs flat, simulated) | `CostBasisChips`, `CostProvenance` (`components/cost/cost-provenance.tsx:44,83`) | EXISTS | — (must stay visible: "estimate") |

### 13 Service connections  (states: 1)

- Reference: screens/13-service-connections.*.webp
- Purpose: "Inspect a link, test it or plan a change before deployment."
- Target route: `?panel=connection&binding=<bindingId>` (back ← returns to the service panel it came from). Reached by
  clicking an edge (`system-map.tsx:499 onEdgeClick`) or a Connections row in 11/20. Selected edge turns orange.
- Layout: header with ← "Connections" ✕ → ConnectionDiagram (two node marks, arrow, on dotted bg) → status "● Connected"
  + note sentence → KV rows Network / Protocol / Reference (mono) → card "Connection test / Check that api can reach
  Postgres." → footer: quiet "⦸ Disconnect" left, secondary "∿ Test connection" right.
- Phone: full sheet, diagram scales down.
- Existing code: `inspector/binding-editor.tsx` (capability select, note, `system.bind` update, `system.unbind`),
  `inspector/inspector.tsx:66-90` (staged-removal empty state — keep).

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| from → to marks | `Binding.from/to` (types.ts:148) + `nodeLabel` | EXISTS | — |
| "● Connected" | no binding-level health; only "deployed vs pending" via changeset item for binding id | PARTIAL | — show "Deployed" / "Not deployed yet" from `ChangeItem` (nodeType `binding`) instead of "Connected" |
| Note "The API reads and writes…" | `Binding.note` (types.ts:159); edit via `system.bind {from,to,note}` | EXISTS | — |
| Network "Private network" | implied by capability (resources are `subnetTier: private`, `resources/expand.ts:152`) | PARTIAL (derived constant) | `bindingFacts(manifest, binding) → {network, protocol, port?, envKeys}` pure helper |
| Protocol "PostgreSQL · 5432" | `Binding.capability` (sql/cache/blob/…/http); no port on Resource; service port `Service.port` for http | PARTIAL | same helper (default port by kind, labelled "default") |
| Reference `DATABASE_URL` | `bindingEnv(m,b)` keys (graph.ts:42) → `POSTGRES_URL` etc. | EXISTS (different names than design) | — |
| Capability change (not drawn) | `system.bind {capability}` | EXISTS | keep under "Advanced" |
| Test connection | none for bindings; `connection.check` (`defs/connection.ts:167`) is a *cloud account* check | MISSING | `bindings.test(envId, bindingId) → {steps:[{id,label,status}], ok, simulated}` |
| Disconnect | `system.unbind {bindingId}` (`defs/system/bindings.ts:112`) | EXISTS | — |

### 12 Add service  (states: 1)

- Reference: screens/12-add-service.*.webp
- Purpose: "Choose a service, check the estimated cost and stage it on Canvas."
- Target route: `?panel=add-service&category=<all|code|apps|data|storage|external|templates>&q=`. Not a side panel: a
  **large overlay** covering the canvas below the project toolbar. Reached from toolbar "Add service" (all screens),
  "Add another service" (14), canvas empty state (`system-map.tsx:443`), `toolbar.tsx:41 onAdd`. Leaves: ✕, card → 39
  Service setup (`?panel=service-setup&item=<catalogId>`), "Build a stack" (→ Gimbal / blueprint dialog), "Cloud
  accounts ›" (→ `/workspace/cloud-accounts`, other group).
- Layout: H1 "Add service" + breadcrumb "Atlas / Production" | right: "+ Build a stack", "Cloud accounts ›", search input
  with `/` hint, ✕ → CategoryTabs (pill segmented) → 4-col CatalogCard grid (logo, title, one-line, "+$8/mo" or "Billed
  separately", →).
- Phone: title + "Cloud accounts ›" + ✕; search and "Build a stack" side by side; category tabs wrap to two rows;
  cards become one-column list rows (logo, title, description, ›), price hidden.
- Existing code: `inspector/add-service-form.tsx`, `add-resource-form.tsx`, `add-route-form.tsx` (fold into 39),
  `map/dialogs.tsx` (blueprint dialog) + `page.tsx` passes `blueprints` cards, `lib/blueprints/index.ts`.

| Card / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Catalogue data (cards, categories, copy, icon) | none; scattered: `ServiceKind`, `ResourceKind` (types.ts:27-36), blueprints | MISSING | `catalog.items: CatalogItem[]` static module `{id, category, title, blurb, icon, action:{id, input}, defaults, available, unavailableReason?}` |
| Search `/` | client filter over catalog | MISSING (trivial) | part of catalog module |
| GitHub repository | `system.addService {repo,ref,dockerfile}` (`defs/system/services.ts:40`) | EXISTS | — |
| Docker image | `system.addService {image}` | EXISTS | — |
| Web service | `addService {kind:"web"}` + `system.addRoute {serviceId}` (`routes.ts:29`) | EXISTS | — |
| Private API | `addService {kind:"web"}` without route (validation warns "no route", `graph.ts:160`) | PARTIAL | — (needs the warning suppressed for intentional private web) |
| Background worker | `addService {kind:"worker"}` | EXISTS | — |
| Scheduled task | `addService {kind:"cron",schedule}` | EXISTS | — |
| PostgreSQL | `system.addResource {kind:"postgres"}` (`resources.ts:37`) | EXISTS | — |
| Redis | `addResource {kind:"redis"}` | EXISTS | — |
| Object storage | `addResource {kind:"object_store"}` | EXISTS | — |
| MySQL, MongoDB | not in `ResourceKind` | MISSING | card `available:false`, label "Not offered yet" |
| Persistent volume | no kind | MISSING | same |
| External database | `addResource {kind:"postgres", ownership:"referenced"|"external", externalRef}` (types.ts:39-44) | EXISTS | — |
| Supabase | none (no provider resource) | MISSING | `available:false` (or external postgres with preset) |
| Templates: Web app + database, Worker + queue | `project.applyBlueprint` (`defs/project.ts:171`) **replaces** the whole working copy (warning at :183) | PARTIAL | `project.mergeBlueprint(projectId, blueprintId) → plan` (additive) — or route template cards through Gimbal |
| "+$8/mo" per card | `nodeMonthlyCostUsd` on a probe manifest with default size (pricing.ts:31); env-priced via `estimateManifestCost` (`lib/cost/estimate.ts:137`) | PARTIAL | `catalog.estimate(envId, itemId) → {monthlyUsd, basis, simulated}` (or plan of the add action, which returns `costDeltaUsd`) |
| "Billed separately" | true for external/referenced (cost 0, pricing.ts:41) | EXISTS | — |
| Build a stack | blueprint dialog (`map/dialogs.tsx`) / Navigator | PARTIAL | `gimbal.open({goal:"Build a stack"})` |
| Breadcrumb "Atlas / Production" | project name + selected env | EXISTS | — |

### 39 Service setup  (states: 2)

- Reference: screens/39-service-setup-state1/2.*.webp
- Purpose: "Choose a service, adjust the defaults and review its monthly cost before deploying."
- States: state1 = configure (PostgreSQL card, Version segmented 16/17, Storage 10/20 GB, Connect to api/web/None,
  Advanced settings, Monthly estimate $65 → $83, Cancel / + Add to draft). state2 = "Testing connection · PostgreSQL":
  stepper list (✓ Connection details / ∿ Test connection "Waiting for a response…" / ⟲ Confirm access) + "Cancel test".
- Target route: `?panel=service-setup&item=<catalogId>` from a card in 12. ← returns to 12. Add to draft → closes and
  selects the new node (`onCreated` → `?panel=service&service=<newId>` as today `inspector.tsx:62`), canvas shows the
  Proposed change chip.
- Layout: PanelHeader (←, "Service setup", subtitle "Zenith · us-east-1", ✕) → item header (logo, name, "+$18/mo",
  one-liner) → SegmentedField rows → Collapsible Advanced → EstimateRow (`$65/mo → $83/mo`) → helper → footer (Cancel ·
  primary "+ Add to draft").
- Phone: full sheet, segmented controls full width.
- Existing code: `add-service-form.tsx`, `add-resource-form.tsx` (fields + `PlanFirst`), `components/ui/segmented-control.tsx`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Hosting subtitle "Zenith · us-east-1" | `Environment.target`/region | EXISTS | — |
| Version PostgreSQL 16/17 | `Resource.config.version` (types.ts:112); honored by `resources/expand.ts:148` and AWS `engine_version` (`providers/aws/terraform/emitters.ts:667`); `addResource {config}` accepts it | EXISTS | — (allowed values list is not declared anywhere → hardcode in catalog item) |
| Storage 10/20 GB | `Resource.config.storageGb` honored only by Kubernetes renderer (`providers/kubernetes/renderers/data.ts:60`); AWS uses `DB_STORAGE[size]` (emitters.ts:669) | PARTIAL | — show only when provider honors it, or note "applies on Kubernetes/Zenith" |
| Connect to api / web / None | `system.addResource {bindTo}` (resources.ts:32) | EXISTS | — (for services: follow-up `system.bind`) |
| Advanced: name, size, ownership | `addResource {name,size,ownership,externalRef}` | EXISTS | — |
| Monthly estimate $65 → $83 | `planAction("system.addResource")` → `ActionPlan.costDeltaUsd` + `changeset.projectedMonthlyUsd` | EXISTS | — |
| Add to draft | `executeAction("system.addResource"/"system.addService")` (manifest only; nothing deployed) | EXISTS | — |
| Cancel | close / back to 12 | EXISTS | — |
| state2 Testing connection (details / test / confirm access) | no pre-deploy resource connectivity test; a not-yet-deployed resource cannot be reached | MISSING | `resources.testAccess(envId, resourceId) → {steps, ok, simulated}`; only meaningful for external/referenced DBs — recommend restricting state2 to "External database" |

### 14 Review changes  (states: 1)

- Reference: screens/14-review-changes.*.webp
- Purpose: "Check the change, the affected services and the monthly estimate before deploying."
- Target route: `?panel=review` (replaces `?review=1`, `system-map.tsx:152-160`). Reached from the canvas Proposed
  change chip, toolbar Gimbal icon state, Security "review pending changes". Leaves: Simulate changes (→ screen 60,
  other group), View plan › (→ full plan `/p/[slug]/plan` other group, or existing ChangesReview detail), Add another
  service (→ 12), Discard, Keep draft (close), Deploy (→ live deployment: existing `DeploymentView` in dock →
  `/p/[slug]/deploys/<id>`).
- Layout: canvas shows "● Live now  Revision 2" top-left and a **Proposed change** chip bottom-centre (icon, "Proposed
  change / Add object storage", "+$6/mo"). Panel: H2 "Review changes" + breadcrumb "Atlas / Production" + "▷ Simulate
  changes" → section Draft ("+ Add another service", "View plan →"; ChangeItem rows icon/title/subtitle) → section
  Hosting (Provider, Region mono) → section Monthly estimate (Current → After deployment card, Change +$6/mo orange) →
  shield note "The current version stays live until health checks pass." → footer: quiet Discard · secondary Keep draft
  · primary 🚀 Deploy.
- Phone: same stack; "Simulate" shortened; footer 3 buttons in one row.
- Existing code: `deploy/changes-review.tsx:61` (plan, blocking, warnings, approval chip, prod typed confirm, revision
  message, `deploy.apply` with idempotency key :146 — **keep all of it**), `deploy/deploy-dock.tsx` (resting pill →
  Proposed change chip; live/landed views stay), `spatial/change-rehearsal.tsx:105` (rehearsal — moves to Simulate),
  `components/cost/running-cost-model.ts:120` `pendingChangeCount`, `screens/shared` `ChangeRow`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| "Live now · Revision 2" (canvas) | `Environment.deployedRevisionId` → `revisions[].number` | EXISTS | — |
| Proposed change chip + "+$6/mo" | `changesets[envId].items` / `totalCostDeltaUsd` (types.ts:514) | EXISTS | — |
| Draft rows "Add object storage / Connect with api" | `ChangeItem {op,nodeType,nodeName,explanation,costDeltaUsd}` (types.ts:476) — one row per node; resource + binding are 2 items | PARTIAL | `groupChangeItems(items) → {title, subtitle, items[]}[]` pure (fold a binding into the create of its endpoint) |
| Draft is project-wide; env is a target | `Project.workingManifest` vs per-env changeset | EXISTS (semantics note) | — |
| Add another service | → panel 12 | EXISTS | — |
| View plan → | `deploy.plan` (`defs/deploy.ts:157`) + `POST /api/environments/[id]/plan-steps` (step preview) | EXISTS | — |
| Simulate changes | `ChangeRehearsal` (read-only spatial diff) + plan-steps; full simulation = screens 60/61 (other group) | PARTIAL | — link to `?panel=simulate` |
| Hosting Provider / Region | `changeset.cost.provider/region` (types.ts:494) or env target | EXISTS | — |
| Current $65 → After $71, Change +$6 | `cost.currentMonthlyUsd`, `projectedMonthlyUsd`, `totalCostDeltaUsd` | EXISTS | — |
| Estimate provenance / simulated | `CostBasisChips`, `CostProvenance` | EXISTS | — (must remain) |
| "Stays live until health checks pass" | deployment `verify` phase (`DeploymentStep.phase`, types.ts:380); rollback on failure | PARTIAL (true for providers with verify; sandbox simulated) | — |
| Blocking problems / warnings / approval required | `ActionPlan.blocked`, `warnings`, `requiresApproval` (changes-review.tsx:119-131) | EXISTS (not drawn) | — must stay |
| Revision message input | `deploy.apply {message}` | EXISTS (not drawn) | keep, collapsed |
| Production typed confirmation | changes-review.tsx:136 (`needsTyped`) | EXISTS (not drawn) | see Open question 3 |
| Deploy | `deploy.apply` (`defs/deploy.ts:190`); approval envs → label "Request approval", `deploy.approve` (:320) elsewhere | EXISTS | — |
| Keep draft | close panel (working copy persists server-side) | EXISTS | — |
| Discard | no "reset working copy to deployed" action; possible via `project.updateManifest {manifest: deployedRevision.manifest, expectedHash}` (`defs/project-manifest.ts:94`) after `GET /api/revisions/:id`; never-deployed env → empty manifest | PARTIAL | `project.discardDraft(projectId, environmentId) → plan/result` thin action wrapping the above (plan lists what is lost) |

### 21 Domains and networking  (states: 1)

- Reference: screens/21-domains-and-networking.*.webp
- Purpose: "Manage the public address, HTTPS and private connections for a service."
- Target route: `?panel=domains&service=<id>`; from "Domains ›" in 11/20. ← back to service panel. Leaves: Manage
  domains › (→ 41), + Add domain (→ 22), copy / open ↗.
- Layout: header (←, "Domains & networking", "web / Production", ✕) → "Public address" + chip "🛡 HTTPS active" →
  AddressField (link icon, mono host, copy, open) → "Custom domain" text + NavRow "Manage domains / Root, wildcard,
  HTTPS and redirects ›" → divider → "Private network" (icon) + text + AddressField (mono `web.atlas.internal`, copy) →
  KV "Service port 3000 ✎" → footer (Ask Gimbal · primary "+ Add domain").
- Phone: full sheet.
- Existing code: `inspector/route-editor.tsx` (host, path prefix, tls, managedDns; `system.updateRoute`/`removeRoute`),
  `add-route-form.tsx`, `deploy/output-link.ts` (honest URL labelling, simulated outputs).

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Public address `atlas.zenith.app` | `Route.host` where `managedDns:true` (types.ts:144); live URL from last deployment `Output{kind:"url", simulated}` (types.ts:392-403) | EXISTS | — (sandbox URL must say simulated) |
| "HTTPS active" chip | `Route.tls` (types.ts:142) = *declared*; platform wildcard cert status `environmentServingStatus` (`managed-serving/readiness.ts:113`) not exposed by any route | PARTIAL | `domains.servingStatus(envId) → {host, cert:"ready"|"not_ready"|"missing"|"unknown", detail}[]` route wrapping readiness.ts:113 |
| Copy / Open ↗ | `components/ui/copy-button.tsx`; output-link | EXISTS | — |
| Manage domains › | → 41 | EXISTS (nav) | — |
| Private network address `web.atlas.internal` | none: no field, providers name internally (k8s service names); `.internal` is even a forbidden egress suffix (`providers/zenith/isolation-profile.ts:44`) | MISSING | `networking.privateAddress(envId, serviceId) → {host, port} | null` per provider; until then show injected env key (`<NAME>_URL`) instead |
| Service port 3000 ✎ | `Service.port` (types.ts:98); `system.updateService {port}` (null clears) | EXISTS | — |
| + Add domain | → 22 | EXISTS (nav) | — |

### 22 Connect a domain  (states: 1)

- Reference: screens/22-connect-a-domain.*.webp
- Purpose: "Choose a service and copy the DNS record for your domain."
- Target route: `?panel=domain-connect&service=<id>[&host=]`; from 21 "+ Add domain" or 41 "Set up DNS". Back → 21/41;
  Verify domain → 41 state2 → 23.
- Layout: header (←, title, "web / Production", ✕) → "Domain name" combobox (link icon, mono) → KV-select "Destination
  web ▾" → "DNS record" + help → DnsRecordTable (Type / Name / Target rows, each mono with copy) → "? Where do I add
  this?" link → footer (Back · primary "→ Verify domain").
- Phone: full sheet.
- Existing code: none for domain claims (no UI calls `/api/platform/v1/environments/:id/domains`); `add-route-form.tsx`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Domain name input | `POST /api/platform/v1/environments/:id/domains {hostname}` (admin, browser, Zenith-managed env only) → `ClaimAnswer` (`managed-serving/domain-service.ts:59-91`); validation `checkCustomHostname` (`managed-serving/domains.ts:43`) | EXISTS (platform family) | `domains.claim(envId, hostname)` client wrapper |
| Destination web ▾ | domain claim has **no service**; routing is a manifest `Route {host, managedDns:false}` + `http` binding (`system.addRoute {host, serviceId, managedDns:false}`, routes.ts:29) | PARTIAL (two systems) | `domains.connect(envId, serviceId, hostname)` orchestrating claim + addRoute |
| DNS record Type/Name/Target (CNAME app → atlas.zenith.app) | claim returns **TXT** `_zenith-challenge.<host>` + value **shown once** (`challenge.recordValue`); no CNAME/A target is returned anywhere | PARTIAL | extend ClaimAnswer with `routingRecord: {type:"CNAME"|"A", name, target}` from env gateway; until then show the TXT record and say "point the host at your Zenith address" |
| Copy buttons | `ui/copy-button.tsx` | EXISTS | — |
| Where do I add this? | none | MISSING (copy) | static help popover |
| Verify domain | `POST …/domains/verify {domainId}` → `VerifyAnswer {verification.outcome: verified|not_found|uncertain}` (domain-service.ts:93-123) | EXISTS | — |
| Non-managed env (AWS, sandbox…) | refused by `assertManagedProvider` (`managed-serving/access.ts:40`) | EXISTS (refusal) | panel must show the refusal reason, not hide |
| Role: admin only | `requireManagedEnvironment(...,"admin")` | EXISTS | disabled-with-reason for editors |

### 23 Domain status  (states: 1)

- Reference: screens/23-domain-status.*.webp
- Purpose: "Check DNS, follow certificate setup and open the connected site."
- Target route: `?panel=domain-status&domain=<domainId>`; from verify (22/41) or a domain row in 41. Leaves: Done, Open
  app, Ask Gimbal, "{ } DNS record" (→ 22 view of the record).
- Layout: header → DomainCard (host large, copy; "→ atlas.zenith.app" mono) → "Connection checks" + "{ } DNS record"
  link → CheckRow list (✓ DNS record Verified / ✓ HTTPS certificate Active / ✓ Public access Connected) → success text
  "Your domain is ready…" + Ask Gimbal → footer (Done · primary "↗ Open app").
- Phone: full sheet.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Domain host | `DomainView.hostname` (domain-service.ts:34) from `GET …/domains` | EXISTS | — |
| "→ atlas.zenith.app" | env managed host; not on DomainView | PARTIAL | from route/primaryHostFor |
| DNS record: Verified | `DomainView.state` pending/serving/renewal_due/in_grace/lapsed/revoked (`domains.ts:173 describeDomain`), `lastOutcome`, `lastCheckedAt` | EXISTS | — map states to copy |
| HTTPS certificate: Active | `environmentServingStatus(...customDomains)` → `custom_certificate` per host (readiness.ts:113) — no route | PARTIAL | `domains.servingStatus(envId)` (same stub as 21) |
| Public access: Connected | none (no probe of the host) | MISSING | `domains.probe(envId, domainId) → {reachable, status?, checkedAt}`; or omit row |
| Open app | `https://<hostname>` | EXISTS | — |
| Revoke (not drawn) | `POST …/domains/revoke` | EXISTS | keep in an overflow menu |
| Renewal / expiry (not drawn) | `expiresAt`, policy `renewalWindowDays`, `graceDays` (GET response) | EXISTS | surface on renewal_due/in_grace |

### 41 Custom domains  (states: 2)

- Reference: screens/41-custom-domains-state1/2.*.webp
- Purpose: "Point an address to a service, check DNS and manage HTTPS."
- States: state1 = "Choose an address" radio list (example.com Root / www Website subdomain / api API subdomain /
  *.example.com All subdomains), "Use another subdomain ›", KV "Primary address · Zenith address", footer ← Back · Set up
  DNS. state2 = "Verifying the domain · example.com": "Waiting for DNS" progress list (✓ Record details / ∿ Confirm target
  atlas.zenith.app / ⟲ Secure the connection — Issue an HTTPS certificate), note "Your Zenith address is available during
  this check.", footer "Cancel check".
- Target route: `?panel=custom-domains&service=<id>` (state2: `&domain=<id>&step=verify`). From 21 "Manage domains ›".
- Layout: header with icon tile (link), title, "Atlas / web", ✕ → section title with icon + help → RadioCardList → link
  → KV row → footer.
- Phone: full sheet.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Address suggestions (root/www/api) | none — the apex domain is not stored anywhere | MISSING (client) | derive from the typed domain; pure `suggestHostnames(apex)` |
| *.example.com (All subdomains) | **refused**: "wildcards … are not accepted" (`domains.ts:47`) | MISSING (by policy) | do not offer; see Open question 5 |
| Use another subdomain | free-text → `checkCustomHostname` | EXISTS | — |
| Primary address (Zenith vs custom) | no concept; redirects not supported ("Root, wildcard, HTTPS and redirects" in 21 too) | MISSING | `routes.setPrimary(envId, serviceId, host)` + redirect support (manifest `Route.redirectTo?`) |
| Existing domain list | `GET …/domains` → `DomainView[]`, max 10/env (`MAX_DOMAINS_PER_ENVIRONMENT`) | EXISTS | — |
| Set up DNS | → 22 with chosen host (claim on entry) | EXISTS (nav) | — |
| state2 Record details ✓ | claim exists | EXISTS | — |
| state2 Confirm target (∿ waiting) | verify polls TXT only (`verifyChallenge`, domains.ts:124); no routing-record check | PARTIAL | label step "Ownership record" |
| state2 Secure the connection | ACME HTTP-01 via cert-manager (catalog.ts:56); status only via readiness.ts:113 (no route) | PARTIAL | `domains.servingStatus` |
| Polling while waiting | client re-calls `/verify`; renewal job is server-side | PARTIAL | `useDomainVerification(envId, domainId)` hook with backoff, stops on `verified`/`not_found` |
| Cancel check | stop polling (claim stays pending; expires after 7 days `PENDING_TTL_MS`) | EXISTS (client) | — |

### 40 Health checks  (states: 2)

- Reference: screens/40-health-checks-state1/2.*.webp
- Purpose: "Test a service before it receives traffic and protect the live revision."
- States: state1 = settings (status card "● Healthy · HTTP 200 in 96 ms · GET /health"; Request: Path, Expected status,
  Check every, Request timeout; Deployment protection: Startup grace period, Stop after "3 in a row"; note "previous
  revision keeps serving"; "Test a slow startup / Simulate a service that needs 40 seconds" row; footer Run test · Save
  settings). (Text also contains "Disable health checks".) state2 = "● Starting · Checking the new revision before it
  receives traffic." step list (✓ Build ready / ∿ Waiting for a response /health / ⟲ Verify the response 200) + Request
  timeout 5 s, Startup grace 30 s, footer "Cancel test".
- Target route: `?panel=health&service=<id>`. Entry is not drawn on 11/20; recommend from Configuration → Advanced
  ("Health checks ›") and from the status chip when degraded.
- Layout: header with icon tile (∿), "Health checks", hostname → StatusCard → Section(icon) + KV-select rows → Section +
  rows → note → ActionRow (title, subtitle, icon) → footer.
- Phone: full sheet.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Status "Healthy · HTTP 200 in 96 ms" | `/api/health/[envId]` status + `latencyMs` (logsim) — simulated; no HTTP status code | PARTIAL (simulated) | — label simulated, drop "HTTP 200" |
| Path `/health` | `Service.healthPath` (types.ts:99); `system.updateService {healthPath}`; used by AWS (emitters.ts:977), GCP (cloud-run-service.ts:127), sandbox | EXISTS | — |
| Expected status 200 | none (providers accept any 2xx/defaults) | MISSING | manifest `health?: {path, expectStatus, intervalSec, timeoutSec, graceSec, failureThreshold}` + updateService input |
| Check every 15 s | hardcoded per provider (AWS interval 30, emitters.ts:979; GCP period 30, cloud-run-service.ts:139) | MISSING | same |
| Request timeout 5 s | hardcoded (GCP 5) | MISSING | same |
| Startup grace period 30 s | none | MISSING | same |
| Stop after 3 in a row | hardcoded threshold 3 (AWS :982, GCP :139) | MISSING | same |
| "Previous revision keeps serving" | deploy verify phase + `deploy.rollback` (`defs/deploy.ts:496`) | PARTIAL (provider-dependent) | — |
| Run test / state2 progress | none | MISSING | `health.runCheck(envId, serviceId) → {runId}` + `health.checkRun(runId) → {steps:[build_ready, waiting, verify], status, simulated}` |
| Test a slow startup | none (simulation group) | MISSING | route to Simulation (60) with preset; do not fake locally |
| Save settings | `system.updateService {healthPath}` only | PARTIAL | — |
| Disable health checks | `healthPath` cannot be cleared (`""` is stored as-is, services.ts:131) | MISSING | `healthPath: null` clears in UpdateService |
| Cancel test | — | MISSING | `health.cancelRun(runId)` |

## Shared components this group needs

| Component (proposed) | Used by screens | Exists today? | Notes / variants seen |
| --- | --- | --- | --- |
| `CanvasPanel` (shell: floating card, scroll body, sticky footer; phone = full sheet) | all 14 + other groups' panels (24–29, 37, 51–53, 60–62) | `inspector/inspector.tsx` (aside 400px / `ui/drawer.tsx` <1400px) | width ≈466; rounded; no left border; footer separated by rule. Keep focus-to-heading + sr-only status |
| `usePanelRoute()` (`?panel=&service=&tab=&binding=&domain=&item=`) | all; Overview/Security deep links | partial: `system-map.tsx:88,149-170` | one source of truth for selection; canvas node `selected` derives from it; Esc clears |
| `PanelHeader` | all | inline in inspector.tsx:231-266 | variants: (a) entity — 40px mark + title + StatusChip + mono subtitle + right link; (b) task — ← back + title + breadcrumb "web / Production"; (c) icon-tile — 36px tinted tile + title + subtitle; (d) page — H1 + breadcrumb (12, 14). All with ✕ |
| `StatusChip` ("● Online · Slow responses ›") | 11,17–20; canvas nodes | `ui/chip.tsx`, `ui/status-dot.tsx` | dot + text + secondary attention text + optional chevron; simulated suffix |
| `InspectorTabs` (underline tabs) | 11,17–20 | `ui/tabs.tsx` (used `service-editor.tsx:202`) | 4 tabs, orange underline; scrolls on phone |
| `KeyValueRow` | 11,13,14,17,19,20,21,23,39,40,41 | `Facts` in `editor-parts.tsx` | variants: static, mono value, select ▾ (inline dropdown), editable ✎, link ›, icon-label (Branch ⑂) |
| `SectionHeader` | 11,13,14,17,18,19,20,21,40 | `SectionTitle` (`screens/shared`) | title (+icon) + right action ("+ Connect", "Import .env", "View plan →", "Change repository ›") |
| `ToggleRow` | 17 (Automatic deploys), 19 (Autoscaling) | `ui/switch.tsx` | title + help + switch; disabled-with-reason state needed (both are MISSING backends) |
| `SegmentedField` | 18 (Variables/Secrets), 39 (Version, Storage, Connect to) | `ui/segmented-control.tsx` | full-width, 2–3 options, selected = white raised |
| `ChoiceCard` / `SizeCard` | 19 (size), 41 (radio list) | `SizeField` select (`editor-parts.tsx:71`) | selected = orange border + tint + ✓ / radio |
| `Stepper` (− n +) | 19 | none (`ui/input` number) | bounds 0–10 |
| `MetricTile` | 11,20 (CPU/Memory), 19 (strip) | `ui/meter.tsx`, `ui/sparkline.tsx` | 2-up with chevron; strip variant inline. Backend MISSING |
| `ConnectionRow` (`web → api ›`) | 11,20; 13 diagram | `binding-list.tsx` | two marks + arrow |
| `EstimateBlock` | 14 (Current→After card + Change), 19 (each / service / project total), 39 (inline $65 → $83) | `CostHint`, `ui/cost-delta.tsx`, `cost/cost-provenance.tsx` | must always carry estimate/simulated provenance |
| `ProgressChecklist` (✓ / ∿ / ⟲ rows) | 39 s2, 40 s2, 41 s2, 23 (checks) | `ui/phase-timeline.tsx` (closest) | statuses done/active/pending/failed; footer "Cancel …" |
| `AddressField` (mono host + copy + open) | 21, 22 (record rows), 23 | `ui/copy-button.tsx`, `deploy/output-link.ts` | readonly; simulated tag for sandbox URLs |
| `PanelFooter` | all | `PlanFirst` buttons inline | variants: `Ask Gimbal · Done`; `Ask Gimbal · primary`; `Cancel · primary`; `Back · primary`; `quiet · secondary · primary` (14); two equal secondaries (11); single full-width "Cancel test" |
| `AskGimbalButton` | 17,18,19,21,23 | none (Navigator is a page) | opens Gimbal with panel context; shared with every group |
| `ProposedChangeChip` (canvas) | 14 canvas; all after staging | DeployDock resting pill (`deploy-dock.tsx`) | bottom-centre card: icon tile, "Proposed change", title, "+$6/mo"; click → `?panel=review`; N>1 → "3 proposed changes" |
| `LiveRevisionBadge` (canvas "● Live now Revision 2") | 14, canvas | none | top-left of canvas |
| `CatalogCard` + `CategoryTabs` | 12 | `map/dialogs.tsx` blueprint cards | grid card vs phone list row |
| `useStagedEdit(actionId, input)` | 17,18,19,21,40 | `PlanFirst` (`plan-first.tsx:55`) | plan → show risk/cost inline → execute on Done; error stays in panel |
| `ServiceMark` | 11,12,13,14,17–20,39; canvas nodes | node icons in `map/nodes.tsx` | runtime/brand logo or Lucide fallback (sheets/brand-services-tools) |

## Stub list

| Stub | Signature | Used by | Nearest real backend to replace it | Honest UI label while stubbed |
| --- | --- | --- | --- | --- |
| `metrics.serviceUsage` | `(envId, serviceId) → {cpuPct?: number; memoryMiB?: number; simulated: boolean; source: string} \| null` | 11, 19, 20 | provider observability (`providers/azure/observability.ts`, OBS Prometheus `ZENITH_OBSERVE_*`) | "No usage data yet" (never a made-up %) |
| `serviceKindLabel` / `primaryHostFor` / `bindingFacts` | pure `(manifest, id) → …` | 11, 13, 21 | `lib/domain/graph.ts` | — (real derivations; label defaults as "default port") |
| `serviceMark` | `(service, buildFacts?) → IconId` | all | — | — |
| `analysis.serviceBuildFacts` | `(projectId, serviceId) → {language?, buildCommand?, startCommand?, confidence}` | 17 | `lib/analysis/summary.ts:28-48` (SourcePlan) | "Detected from source" + confidence |
| manifest `buildCommand` / `startCommand` + `system.updateService` input | `{buildCommand?: string; startCommand?: string[]}` | 17 | none (Dockerfile only today) | rows read-only "Set in your Dockerfile" |
| `system.updateService` git-field patch | add `dockerfile`, `contextDir`, keep digest on ref change | 17 | `defs/system/services.ts:109` | — |
| `sources.listRepositories` | `(workspaceId) → {fullName, defaultBranch}[]` | 17 | `api/platform/v1/github/discovery`, `binding` | "Connect GitHub to choose a repository" |
| `sources.setAutoDeploy` | `(projectId, serviceId, envId, enabled) → {enabled, branch}` | 17 | GitHub webhook (`lib/sources/github/webhook.ts`, installation only) | toggle disabled: "Automatic deploys are not available yet" |
| `env.importDotenv` | `(projectId, serviceId, text) → ActionPlan` (batched setEnvVar/setSecret, secret-like keys → setSecret) | 18 | `system.setEnvVar`, `system.setSecret` | — (client-side parse is real) |
| `Binding.envAlias` (optional) | `{alias: string}` per injected key | 18, 13 | `bindingEnv` graph.ts:42 | show real `POSTGRES_URL` names |
| `perReplicaMonthlyUsd` | `(size) → number` | 19 | `lib/cost/pricing.ts:12` | "estimate" |
| manifest `autoscale` | `{min, max, targetCpuPct}` | 19 | none | toggle disabled: "Autoscaling is not available yet" |
| `bindings.test` | `(envId, bindingId) → {steps, ok, simulated}` | 13 | none (`connection.check` is cloud accounts) | button disabled with reason, or result tagged "simulated" |
| `catalog.items` + `catalog.estimate` | static `CatalogItem[]`; `(envId, itemId) → {monthlyUsd, basis, simulated}` | 12, 39 | `system.addService/addResource` plans, `lib/cost/estimate.ts:137` | unavailable cards: "Not offered yet"; price "est." |
| `project.mergeBlueprint` | `(projectId, blueprintId) → ActionPlan` additive | 12 (Templates) | `project.applyBlueprint` (replaces) | if not built: warn "Replaces your current draft" |
| `resources.testAccess` | `(envId, resourceId) → {steps, ok, simulated}` | 39 s2 | none | restrict to external DBs; otherwise hide state2 |
| `groupChangeItems` | `(items: ChangeItem[]) → {title, subtitle, items}[]` | 14 | `Changeset.items` | — |
| `project.discardDraft` | `(projectId, environmentId) → ActionPlan/ActionResult` | 14 | `project.updateManifest` + `GET /api/revisions/:id` | — (real) |
| `domains.claim` / `verify` / `list` / `revoke` client | thin wrappers over `/api/platform/v1/environments/:id/domains[/verify|/revoke]` | 21, 22, 23, 41 | exists | admin-only + Zenith-managed-only refusals shown verbatim |
| `domains.connect` | `(envId, serviceId, hostname) → {domain, challenge, routeId}` | 22, 41 | claim + `system.addRoute {host, serviceId, managedDns:false}` | — |
| ClaimAnswer `routingRecord` | `{type:"CNAME"\|"A", name, target}` | 22 | env gateway / `providers/zenith/tls` | show TXT ownership record only |
| `domains.servingStatus` | `(envId) → {host, cert, detail}[]` | 21, 23, 41 s2 | `managed-serving/readiness.ts:113` | "Certificate status unknown" |
| `domains.probe` | `(envId, domainId) → {reachable, status?, checkedAt}` | 23 | none | omit "Public access" row |
| `routes.setPrimary` / `Route.redirectTo` | `(envId, serviceId, host)` | 41, 21 | none | hide "Primary address" control; show "Zenith address" read-only |
| `networking.privateAddress` | `(envId, serviceId) → {host, port} \| null` | 21 | provider renderers (k8s service names) | show injected env key instead of a hostname |
| manifest `health` block | `{path, expectStatus, intervalSec, timeoutSec, graceSec, failureThreshold}` | 40 | `Service.healthPath`; provider emitters | rows read-only "Provider default: 30 s / 3 failures" |
| `health.runCheck` / `checkRun` / `cancelRun` | `(envId, serviceId) → {runId}`; `(runId) → {steps, status, simulated}` | 40 | none | "Run test" disabled with reason |
| `UpdateService.healthPath: null` | clears path | 40 | services.ts:131 | — |
| `gimbal.open` | `({projectId, context, goal?}) → void` | 12,17,18,19,21,23 | `/p/[slug]/navigator` | — |

## Suggested work split

Four workers, disjoint ownership (new code under `src/components/panels/**`; the old `src/components/inspector/**`
is deleted by W1 at the end once nothing imports it).

| Worker | Owns | Screens | Size |
| --- | --- | --- | --- |
| W1 Panel framework | `src/components/panels/framework/**` (CanvasPanel, PanelHeader, PanelFooter, KeyValueRow, SectionHeader, ToggleRow, SegmentedField, ChoiceCard, Stepper, ProgressChecklist, AddressField, MetricTile, EstimateBlock, StatusChip), `usePanelRoute`, `useStagedEdit`, `ServiceMark`; edits to `components/map/system-map.tsx` selection wiring + `ProposedChangeChip`/`LiveRevisionBadge`; panel registry `panels/index.tsx` | framework + canvas chips | L (must land first, day 1; others build against its props) |
| W2 Service inspector | `src/components/panels/service/**` (summary, configuration, variables, scaling tabs), `lib/domain` pure selectors (`serviceKindLabel`, `primaryHostFor`), `perReplicaMonthlyUsd` in pricing.ts, UpdateService input additions (dockerfile/contextDir/healthPath null) | 11/20 (M), 17 (M), 18 (M, port env-panel logic), 19 (S) | L |
| W3 Add & review | `src/components/panels/add/**` (catalogue, setup), `src/lib/catalog/**` (CatalogItem data + estimate), `src/components/panels/review/**`, `project.discardDraft` action, `groupChangeItems`, `panels/connection/**` | 12 (M), 39 (M), 14 (M — reuse changes-review internals), 13 (S) | L |
| W4 Domains & health | `src/components/panels/domains/**`, `src/lib/client/domains.ts`, `src/components/panels/health/**`, `domains.servingStatus` route (`api/platform/v1/environments/[id]/domains/status`) | 21 (S), 22 (M), 23 (S), 41 (M), 40 (M, mostly stubs) | M–L |

Order: W1 publishes component signatures + a stub-registry file (`src/lib/stubs/canvas-panels.ts` exporting typed
stubs above, each returning `{ status: "unavailable", reason }`) in the first half-day; W2–W4 start from those.

## Open questions / conflicts

1. **Plan-first vs "Done".** PRODUCT.md: "Plan-first: cost deltas and risk on every change, before apply." The design
   has no per-field Apply/preview. Recommend `useStagedEdit`: edits are local until Done; Done runs `planAction`, and if
   risk is low and nothing is blocked, executes immediately (it only edits the working copy — nothing is deployed) while
   the footer shows the plan line ("1 change · +$8/mo est."); medium/high risk or blocked plans expand inline before
   staging. The real gate remains Review changes → `deploy.apply`. Orchestrator to confirm.
2. **Destructive ops have no home.** The design drops the Operations and Danger tabs (restart `ops.restartService` —
   itself simulated, `defs/ops.ts:65`; remove `system.removeService` with typed confirm). Recommend: node `…` menu
   (`map/node-menu.tsx`) + a "Remove service" row at the bottom of Configuration → Advanced.
3. **Production deploy ceremony.** Design 14 shows a plain orange "Deploy" on Production. Existing law
   (changes-review.tsx:136) requires typing the env name and uses danger styling; approval envs say "Request approval".
   Recommend keeping both: Deploy opens an inline confirm step in the panel for production / approval envs.
4. **Simulated health shown as fact.** "Online", "3 running", "Healthy · 96 ms", "Slow responses" come from logsim
   (always `simulated: true`). Every such element must carry `SimulatedChip`; CPU/Memory must not be rendered at all until
   a real source exists (no backend, not even simulated).
5. **Wildcard and root domains.** 41 offers `*.example.com`; the backend refuses wildcards by design (`domains.ts:47`).
   Recommend removing the wildcard option. Root (apex) domains cannot take a CNAME; the backend gives no A/ALIAS target —
   show the root option only with "needs an ALIAS/ANAME at your DNS provider".
6. **DNS record type.** Design shows CNAME → atlas.zenith.app; the backend proves ownership with TXT
   `_zenith-challenge.<host>` (value shown once). Recommend 22 shows both: the TXT ownership record (required) and the
   routing record (stub until `routingRecord` exists). Also: domains are per **environment**, the design frames them per
   service — the service binding is the manifest Route, created alongside.
7. **Domains only on Zenith-managed environments, admin-only.** For AWS/sandbox envs the panel must explain the refusal;
   for those envs the existing manifest-route path (`system.addRoute {host, managedDns:false}`, `tls`) is the only option
   and has no verification.
8. **Sizes.** Design shows two size cards with "2 vCPU · 2 GB"; the model has four sizes and performance = 2 vCPU · 4 GB.
   Recommend four cards from `SIZE_SPECS`, never hardcoded copy.
9. **11 vs 20 duplication.** They are one panel; treat 11 as the Summary tab without the health row when the env was
   never deployed.
10. **"Private API" kind.** No such kind; a web service without a route raises a validation warning (`graph.ts:160`).
    Either add `Service.visibility: "public"|"private"` or map Private API to `worker` with a port — needs a decision.
11. **Draft scope.** The draft is project-wide but the design labels it "Atlas / Production". Switching the env pill
    changes the diff target, not the draft — the panel copy should say "Draft · compared with Production".
