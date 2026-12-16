# Guided onboarding, Simulation, Gimbal, legacy routes and foundation — design → code map

## Group summary
- **Guided onboarding (54–56)** is an *overlay layer*, not new pages: dark coach-marks anchored to controls on Projects (`/overview`), New project, First service, Review changes and Canvas, plus an "Explain this screen" mode. Nothing like it exists in the product today. The closest code is the `/guide` page (`src/components/guide/workspace-guide.tsx:13-24`, a static list of ten screens) and the **landing-only** walkthrough engine (`src/app/_landing/gimbal-guide.ts:52-66`, `WalkthroughStep{chapter,text,highlight}`), which is the right *shape* to copy but is wired to landing state.
- **Simulation (60–62)** is a "what-if" mode on the Canvas (state 1, scale a service) and a focused 3-step flow (states 2–4: first deployment, current draft, production release). The **cost half is real today**: every action has a side-effect-free `plan` mode (`src/lib/actions/core.ts:40-60`, `ActionPlan.costDeltaUsd`), so `ops.scaleService` (`src/lib/actions/defs/ops.ts:141`) and `deploy.plan` (`src/lib/actions/defs/deploy.ts:157`) already give "$65 → $73 +$8" without changing anything. The **load half is missing**: there is no CPU/request-rate data in Product A (simulated health has `latencyMs` and replicas only, `src/lib/logsim/index.ts:24-33`), no traffic presets, no projection model, no outcome scenarios. The only existing "simulation" of traffic is the landing's illustrative sizing table (`src/app/_landing/scenario.ts:147-166`), explicitly labelled as not computed by the product.
- **Gimbal** in the design is the product's *assistant* (Ask Gimbal button, floating `Gimbal /` pill, panel-footer links, assessments). In code Gimbal is a *mascot/character* (`src/components/navigator/gimbal-character.tsx`) and the assistant is **Navigator** — a goal→typed-action planner (`src/lib/navigator/planner.ts`, `run.ts`, `server-actions.ts:97 createRunAction(projectId, goal)`), whose LLM only translates grammar (`src/lib/navigator/llm.ts:1-10`; README says "a general conversational assistant is not introduced by this surface"). Every Gimbal surface maps to Navigator runs, `ops.investigate`, or deterministic `ChangeItem.explanation` text — never to a chat model.
- **Legacy**: 60 `page.tsx` routes exist; the design supersedes 10 and partly covers ~10 more. Proposal below keeps every path (redirect only where a new screen supersedes it) and gives every orphan a home under **Settings sub-nav**, **avatar menu**, **project ⋯ menu** or **command palette** — no new top-level tabs.
- **Foundation**: tokens are warm-olive, dark-first, 3–5 px radii, violet Navigator accent, serif page titles; the design is neutral-grey, light-first, 12 px radii, a single `#ff5e1e` orange, sans (Manrope) titles. Manrope and JetBrains Mono are **already loaded**; Instrument Serif and Space Grotesk are only needed by landing/auth/admin. Nine of the design's service marks are missing from the repo.
- Biggest gaps: (1) load projection data for simulation, (2) an assistant surface for "Ask Gimbal" (design never draws the opened state), (3) tour/explain infrastructure + per-control copy registry, (4) the Gimbal ∞ mark and service logos, (5) vocabulary collision: "Simulation" already means the **Sandbox provider** throughout the product (`src/components/guide/progress.ts:55`, health route `simulated: true`).

## Screens

### 54 Workspace tour  (states: 3)
- Reference: `screens/54-workspace-tour-state{1,2,3}.{desktop,phone}-{light,dark}.webp`; text `text/54-workspace-tour.txt`; sheet `sheets/guided-onboarding-components.webp`.
- Purpose: "Find your projects, check usage and manage workspace settings."
- Target route: overlay on `/overview` (Projects tab). Offered (not forced) on first sign-in when the user has no tour state; re-openable from avatar menu "Take the tour" and command palette. Optional deep link `/overview?tour=workspace`. `/guide` redirects here. Leaves via Skip tour / ✕ / last step / New project.
- States: s1 = empty workspace ("My workspace", hero stack illustration, New project spotlighted, coach "Workspace · 1 of 4 — Start your first project", buttons Skip tour / **Show me around**). s2 = populated Projects (Atlas/Orbit/Meridian cards, Recent deployments), Atlas card spotlighted, coach "Projects · 1 of 3 — Open a project", Skip tour / Next; top bar now shows **Ask Gimbal**. s3 = viewer with no shared projects: minimal top bar (no tabs, no avatar), empty state "No projects shared yet" + "How to get access" → single-step coach "Workspace access — Ask your workspace owner", **Got it** only.
- Layout: top bar (mark + workspace name | Projects/Usage/Settings | Ask Gimbal, theme, avatar) → page content dimmed by a light scrim (`#fafafa` → `#f1f1f1`) → target gets a 2 px orange ring + halo → coach-mark (`#353331`, 12 px radius, ~350 px wide) placed beside the target with a caret.
- Phone: tabs collapse to icon buttons (Usage, Settings) in the top bar; the coach-mark docks to the bottom as a full-width sheet (16 px inset), no caret.
- Existing code: `src/components/guide/workspace-guide.tsx` (replace — static list page); `src/components/guide/progress.ts:13-58` (keep `guideStorageKey` pattern and `guideProgress` "what is set up" facts; drop the page); `src/app/_landing/gimbal-guide.ts:52-66` (copy the step-registry shape, not the code); `src/components/ui/popover.tsx` (anchoring helper; coach-mark itself is non-modal so not `useModal`).

| Element / control | Backing today (path:line) | Status | Stub needed |
| --- | --- | --- | --- |
| Workspace name ("My workspace", "Kepler Labs") | `Bootstrap.workspace.name` via `useShell()` (`src/components/shell/shell-context.tsx`) | EXISTS | — |
| Decide whether to offer the tour (first sign-in, no projects) | `guideProgress()` `src/components/guide/progress.ts:47-58` (projects, env, connection facts) | EXISTS | — |
| Tour progress "1 of 4" / step content | none in product; landing-only `WALKTHROUGHS` `src/app/_landing/gimbal-guide.ts:62` | MISSING | `tours.definition(tourId) → {steps:[{id,target:string,title,body,primary,secondary}]}` (static client registry, no backend) |
| Skip tour / Show me around / Next / Got it / ✕ — remember outcome | localStorage pattern `guideStorageKey()` `src/components/guide/progress.ts:15-17`; no server preference store (`/api/account/profile` accepts only `name`, `src/app/api/account/profile/route.ts:22`) | PARTIAL | `tours.getState() → Record<TourId,{status:'not_started'\|'in_progress'\|'skipped'\|'done', step:number}>`, `tours.setState(tourId, patch)` (localStorage first, per user+workspace) |
| New project (spotlight target) | `/onboarding?step=3` → `project.create` `src/lib/actions/defs/project.ts:106` | EXISTS | — (route moves to `/projects/new`, see 03 group) |
| Explore sample projects | `blueprints` `src/lib/blueprints/index.ts:90` + `project.applyBlueprint` `src/lib/actions/defs/project.ts:171` (applies into an existing project) | PARTIAL | `samples.list() → Blueprint[]` = blueprints; "create project from blueprint" = `project.create` then `project.applyBlueprint` |
| Atlas card target (s2), project cards, Recent deployments | owned by 01 Projects map (`src/app/(product)/overview/page.tsx:47-233`) | EXISTS | — |
| Ask Gimbal (top bar, s2) | see Gimbal section | PARTIAL | `gimbal.ask` |
| s3 viewer-without-projects detection | `Bootstrap.role` + `projects` (`canEditGuide` `src/components/guide/progress.ts:42`) | EXISTS | — |
| How to get access → "Ask your workspace owner" | static copy; owners are listable via `GET /api/workspace/sharing` (`src/app/api/workspace/sharing/route.ts:5`, viewer role) | PARTIAL | optional: name the owner(s) from sharing GET |
| Theme toggle, avatar | `ThemeToggle` `src/components/ui/theme-toggle.tsx`; `/account` | EXISTS | — (toggle becomes binary, see Part 3) |

### 55 Project walkthrough  (states: 4)
- Reference: `screens/55-project-walkthrough-state{1..4}.*`; text `text/55-project-walkthrough.txt`.
- Purpose: "Guide the first deployment and explore a connected Canvas."
- Target route: contextual **tips** overlaid on the real screens: s1 `/projects/new` (03), s2 `/p/[slug]/setup` (04), s3 review-first-service (04b), s4 Canvas `/p/[slug]` (05). Tips appear once each ("Skip tips" ends all, "Got it" ends this one). s4 is a multi-step tour ("Canvas · 1 of 4", Skip tour / Next).
- States: s1 New project form, tip "New project — Name your project" anchored to the name input; s2 Add your first service list (Import from GitHub / Add PostgreSQL / Connect Supabase / Use a Docker image) spotlighted, tip "First service — Choose one part of your app"; s3 Review changes card, cost rows spotlighted, tip "Review changes — Check the monthly estimate… Only Deploy service starts the rollout", an **Explain** link (Gimbal ∞) top-right; s4 full project chrome + canvas, web node spotlighted, tip "Start with a service".
- Layout: identical to the target screens; tip placed right of the target (left if no room), caret on the near edge.
- Phone: tip becomes a bottom sheet over the screen; spotlight ring stays on the target; canvas is a vertical list (`56` phone).
- Existing code: onboarding wizard `src/components/screens/onboarding-flow.tsx` + `onboarding/step-system.tsx` (replaced by 03/04 group); map nodes `src/components/map/nodes.tsx` (needs stable `data-tour`/`data-explain` anchors); `src/components/deploy/changes-review.tsx` (04b/14 group).

| Element / control | Backing today (path:line) | Status | Stub needed |
| --- | --- | --- | --- |
| Project name input / Create project (disabled until valid) / Cancel | `project.create` `src/lib/actions/defs/project.ts:106` | EXISTS | — |
| Suggest a name | none | MISSING | `projects.suggestName(workspaceId) → {name}` (pure client word-list; must avoid existing slugs from `Bootstrap.projects`) |
| Tip content per screen + "Skip tips" (global) / "Got it" (this tip) | none | MISSING | `tours.definition('tips')`, `tours.setState('tips', {dismissed:[tipId]})` |
| First-service options list (s2) | owned by 04 First service map (GitHub: `src/lib/analysis/github.ts`; Postgres: `system.addResource`; Docker: `system.addService`) | PARTIAL | (04 group) |
| Web service +$8/mo; Current estimate $0/mo; After deployment $8/mo | `deploy.plan` → `Changeset.cost.currentMonthlyUsd` / `projectedMonthlyUsd` (`src/lib/domain/types.ts:497-520`, `src/lib/actions/defs/deploy.ts:110-113`) | EXISTS | — |
| Project / Source / Hosting Zenith · Change / Region | project, service source, `env.setTarget` (`src/lib/actions/defs/env-target.ts`) | EXISTS | — (04b group) |
| View infrastructure plan | `POST /api/environments/[id]/plan-steps` (writes nothing) | EXISTS | — |
| Edit draft / Deploy service | working copy edit; `deploy.apply` `src/lib/actions/defs/deploy.ts:190` | EXISTS | — |
| Explain (∞ link, s3) | enters 56 Explain mode | MISSING | client-only `explain.enter(screenId)` |
| Canvas tour target (web node) + steps 2–4 | map nodes `src/components/map/nodes.tsx` have no tour anchors; only step 1 of 4 is drawn | MISSING | `tours.definition('canvas')` — steps 2–4 must be written (see Open questions) |
| Gimbal / pill, Connect services, Find service, Share | see Gimbal; 05/13/32 groups | — | — |

### 56 Explain this screen  (states: 3)
- Reference: `screens/56-explain-this-screen-state{1,2,3}.*`; text `text/56-explain-this-screen.txt`.
- Purpose: "Use Gimbal to explore controls without changing your project."
- Target route: a **mode**, not a route: `?explain=1` on any screen (s1 Canvas, s2 Projects, s3 Deployment review). Entered from the Explain link (55 s3), the Gimbal pill/Ask Gimbal menu, or command palette "Explain this screen". Leaves via Exit help / ✕ / Esc.
- States: s1 Canvas, s2 Projects, s3 Deployment review — same coach-mark "Explain · <Screen> — Explore this screen. Choose a button or a card to see what it does. Your project stays as it is." docked bottom-right, secondary **Move tip** (moves the dock to the other corner), primary **Exit help**. No spotlight until the user picks a control; then the coach-mark re-anchors to that control with its explanation.
- Layout: page unchanged (no scrim); coach-mark floating bottom-right (24 px inset).
- Phone: coach-mark docks bottom above the canvas bottom bar (zoom / Gimbal / Connect).
- Existing code: none. Nearest copy sources: `workspace-guide.tsx:13-24` (one-line description per area), `command-palette.tsx:34-74` (where each action lives), and `ActionPlan.summary/details` from `planAction` (`src/lib/client/api.ts:51`).

| Element / control | Backing today (path:line) | Status | Stub needed |
| --- | --- | --- | --- |
| Context label "Explain · Canvas / Projects / Deployment review" | route → screen-name map; none today (`product-chrome.tsx:332` has a 4-way title switch) | MISSING | `explain.screenFor(pathname, searchParams) → {id,label}` (client) |
| "Choose a button or a card to see what it does" — explanation of a static control | none | MISSING | `explain.describe(targetId) → {title, body}` (client copy registry keyed by `data-explain` ids) |
| …explanation of an action button (Deploy service, Add service, Scale…) | real, read-only: `planAction(actionId, call)` `src/lib/client/api.ts:51` → `ActionPlan{summary,details,costDeltaUsd,risk,requiresApproval,blocked,requiredRole}` `src/lib/actions/core.ts:40-60` | EXISTS | — (call plan mode; never execute in explain mode) |
| "Your project stays as it is" guarantee | must be enforced client-side: capture-phase click interception while `explain=1` | MISSING | `ExplainProvider` contract + test that no `executeAction` fires |
| Move tip / Exit help / ✕ | client | MISSING | — (UI only) |

### Gimbal (everywhere)
- Design uses: workspace top-bar **Ask Gimbal** (01, 54 s2, 56 s2); floating **Gimbal /** pill on every canvas (05, 17–23, 28, 29, 37, 39, 51, 52, 55 s4, 56 s1) and plain **Gimbal** pill in simulation (60–62); panel footers **Ask Gimbal** (17, 18, 19, 21, 23, 26, 35b, 49), **Ask Gimbal about this alert** (27); **Gimbal's assessment** (28) with a chevron; **Explain with Gimbal** (35a, 35b destructive-changes row); **Why did it stop?** (36 build failed); Gimbal note blocks in simulation results (62) with Run again / How it works / Learn more; copy "Gimbal recommends Zenith for a quick start" (34) and "Gimbal follows the same permissions" (32, 43). Icon is an orange ∞ (`brand-services-tools` "Gimbal").
- The **opened** Gimbal surface is never drawn. Recommendation: one right-hand canvas panel `?panel=gimbal&context=<kind>:<id>` (phone: full-screen sheet) that hosts the existing Navigator command bar + run panel; at workspace level the same panel opens over Projects with a project picker.
- Existing code: `src/components/navigator/navigator-screen.tsx` (524 lines — split: keep `command-bar.tsx`, `run-panel.tsx`, `step-card.tsx`, `run-history.tsx`, `autonomy-dial.tsx`; drop the page frame), `src/lib/navigator/*` (keep as-is), `src/app/(product)/p/[slug]/navigator/page.tsx` (redirect), `glyph.tsx` (replace with ∞ mark), `gimbal-character.tsx` (keep for `/gimbal` and landing only; design shows no character).

| Element / control | Backing today (path:line) | Status | Stub needed |
| --- | --- | --- | --- |
| Ask Gimbal (workspace top bar) | none workspace-scoped; Navigator runs need a project: `createRunAction(projectId, goal)` `src/lib/navigator/server-actions.ts:97` | PARTIAL | `gimbal.ask({scope:{workspaceId,projectId?,environmentId?,serviceId?,deploymentId?,alertId?}, prompt}) → {kind:'run',runId} \| {kind:'answer',text,basis:'deterministic'\|'llm'} \| {kind:'unavailable',reason}` |
| Gimbal / pill + "/" shortcut (canvas) | Navigator `CommandBar` `src/components/navigator/command-bar.tsx`; "/" is already **Find** on the map (`src/components/map/keyboard.ts:85-86`) | PARTIAL | same `gimbal.ask`; shortcut conflict to resolve |
| Planner mode disclosure (deterministic vs language parsing) | `plannerMode()` `src/lib/navigator/config.ts:6` | EXISTS | — (must stay visible in the panel) |
| Run list / run status inside panel | `GET /api/navigator/runs?projectId=` `src/app/api/navigator/runs/route.ts:13`; `GET /api/navigator/runs/[id]` | EXISTS | — |
| Autonomy level | `workspace.setAutonomy` `src/lib/actions/defs/workspace.ts:34`; `setAutonomyAction` `server-actions.ts:152` | EXISTS | — (move to Settings › Gimbal) |
| Ask Gimbal (panel footers, with service/env context) | Navigator goal text only; no structured context param | PARTIAL | `gimbal.ask({scope:{…serviceId}})` |
| Ask Gimbal about this alert (27) | alerts `src/app/api/projects/[id]/alerts/route.ts`; `ops.investigate` | PARTIAL | `gimbal.ask({scope:{alertId}})` |
| Gimbal's assessment (28) "CPU reached 94% across three instances…" | Product A: `ops.investigate` `src/lib/actions/defs/navigator.ts:76` (last failed deployment + simulated health only); control plane: `investigate()` `src/lib/incidents/investigate.ts:107` + model-safe `summarize.ts`; **no CPU data** in Product A (`src/lib/logsim/index.ts:24-33`) | PARTIAL | `incidents.assessment(projectId, envId, incidentId) → {text, evidence:[{kind,ref}], basis, simulated:boolean}` |
| Explain with Gimbal (35a/35b) | deterministic `ChangeItem.explanation` `src/lib/domain/types.ts:485`; `ActionPlan.details` | EXISTS | — (label as Zenith's explanation, not a model) |
| Why did it stop? (36) | `ops.investigate` summarises the **most recent** failed deployment, failed step and error (`navigator.ts:27-73`) | PARTIAL | `deployments.investigate(deploymentId) → {summary, failedStep:{phase,title,error}, liveRevisionNumber, rollbackAvailable}` (add `deploymentId` input) |
| "Gimbal recommends Zenith…" (34) | `placement.recommend` `src/lib/actions/defs/placement.ts:41` (viewer, non-mutating) | EXISTS | — |
| "Gimbal follows the same permissions" (32, 43) | `roleBlock` `src/lib/navigator/shared.ts:89`; run refused when steps outrank the actor | EXISTS | — |
| Gimbal note in simulation results (62) | none | MISSING | `simulation.assess(result) → {text, basis:'rules'}` |
| Gimbal ∞ mark | `NavigatorGlyph` is a ring/visor glyph `src/components/navigator/glyph.tsx:14`; `public/gimbal/icon*.svg` violet `#a78bfa` | MISSING | asset `GimbalMark` (orange ∞) |

### 60 Simulation setup  (states: 4)
- Reference: `screens/60-simulation-setup-state{1..4}.*`; text `text/60-simulation-setup.txt`.
- Purpose: "Choose a traffic level or use the current draft. Production stays untouched."
- Target route: s1 canvas variant `/p/[slug]?mode=simulate&panel=simulate&service=<id>&step=setup` (entered from the service inspector Scaling tab / a "Simulate" entry in the service ⋯ menu / Gimbal); s2–s4 focused variant `/p/[slug]/simulate?subject=first-deploy|draft|release&step=setup`, entered from Review first service (04b), Multi-service draft (48) and Deployment readiness (49) respectively (breadcrumb "← Review"). Leaves via Exit simulation, Cancel, ✕, Back to review.
- States: s1 = Scale the API (canvas with Live/**Simulation** segmented toggle + "Production unchanged", api node orange "Scaling 3 → 4 replicas", affected edges orange; right panel: replica card 3 → 4, Traffic to simulate Current/+25%/+50%, Monthly estimate $65 → $73 +$8, "This estimate won't start servers or change your bill", Cancel / ▷ Run simulation). s2 = First deployment (Meridian): stepper 1 Setup·2 Simulate·3 Results, centre flow strip Source → Service → Hosting, panel key/values Project/Service/Source, **Scenario Pass checks / Time out**, $0 → $8. s3 = Current draft (Atlas, "Add object storage", Details "Connect with api"), $65 → $71 +$6. s4 = Production release (Atlas / Production · 4 changes, Status "2 checks need attention", flow Project → Checks → Target, "Who can approve this release? Arnav B. can deploy to Production.", "The simulation uses the current check results.", $65 → $125 +$60).
- Layout: s1 project top bar with **Exit simulation** replacing Share/Connect, env pill without chevron; toolbar keeps view tabs, right shows "Live $65/mo" + **Review** (orange). Canvas left, 468 px floating panel right. s2–4: no project toolbar; Back to review + stepper; centred flow strip + estimate line; same right panel.
- Phone: tabs remain; canvas hidden while the panel is open — panel is a full-screen sheet under the tabs; top bar "Exit" text button.
- Existing code: map `src/components/map/system-map.tsx`, `graph-model.ts:90 buildGraph({manifest, changeset, health…})` (pure: can render an *unsaved* manifest); `src/components/spatial/change-rehearsal.tsx:105` (read-only current vs proposed projection — reuse its model `rehearsal-model.ts:38` for "affected nodes"); `src/components/ui/cost-delta.tsx`; landing growth `src/app/_landing/scenario.ts:118-166` (illustrative only — do **not** reuse its sizing rules as product data).

| Element / control | Backing today (path:line) | Status | Stub needed |
| --- | --- | --- | --- |
| Exit simulation / Exit | client mode state | MISSING | — (UI only; URL param) |
| "Live $65/mo" | current estimate `Changeset.cost.currentMonthlyUsd` `src/lib/domain/types.ts:507`; workspace total in project data | EXISTS | — |
| Review (toolbar primary) | opens Review changes panel (14) | EXISTS | — |
| Live / Simulation toggle | none | MISSING | — (client mode; see vocabulary question) |
| Production unchanged | guaranteed: plan mode never mutates (`src/lib/actions/core.ts:6`, `:40`); `plan-steps` writes nothing | EXISTS | — |
| api card 3 replicas → 4 replicas | `Service.replicas` in working manifest; `ops.scaleService` input `replicas` 0–10 (`src/lib/actions/defs/ops.ts:132-137`) | EXISTS | — |
| Canvas: api "Scaling 3 → 4", orange affected edges | `buildGraph` `src/components/map/graph-model.ts:90` with a hypothetical manifest + `diffManifests` `src/lib/domain/graph.ts:272`; bindings `from/to` (`types.ts:150-153`) give dependents | PARTIAL | `simulation.affected(manifest, changeset) → nodeIds[]` (pure client); new node state "Scaling" |
| Traffic to simulate Current / +25% / +50% | none (no request-rate metric in Product A; sandbox health has no traffic) | MISSING | `simulation.trafficPresets({environmentId, serviceId}) → {presets:[{id:'current'\|'p25'\|'p50', factor:1\|1.25\|1.5}], currentRps:number\|null, source:'measured'\|'simulated'\|'unavailable'}` |
| "Use the same number of requests as today." | observability query `src/lib/observability/query.ts` (real only for Prometheus/CloudWatch sources); sandbox none | PARTIAL | same stub (`currentRps`) |
| Monthly estimate $65 → $73 +$8 | `planAction('ops.scaleService',{input:{serviceId,replicas}})` → `ActionPlan.costDeltaUsd` (`core.ts:45`, `ops.ts:140-168`) | EXISTS | — |
| "This estimate won't start servers or change your bill." | true of plan mode | EXISTS | — |
| Cancel / ✕ | client | EXISTS | — |
| ▷ Run simulation | none | MISSING | `simulation.run(subject, options) → SimulationResult` (composition: plan calls + projection stubs below) |
| s2 Project/Service/Source; flow strip Source → Service → Hosting | project, service source, environment target/connection (`Bootstrap.environments/connections`) | EXISTS | — |
| s2 Scenario Pass checks / Time out | sandbox-only chaos flag `ZENITH_CHAOS=fail_once\|degrade` `src/lib/providers/sandbox/provider.ts:123-124` (it mutates the manifest and really fails a sandbox deploy — not a preview) | MISSING | `simulation.deployOutcome({environmentId, scenario:'pass'\|'timeout'}) → {steps:[{phase,title,projected:'done'\|'failed'\|'skipped'}], liveAfter:'new'\|'previous', summary}` built from `plan-steps` |
| s2/s3/s4 $0→$8, $65→$71, $65→$125 | `deploy.plan` changeset `currentMonthlyUsd`/`projectedMonthlyUsd`/`totalCostDeltaUsd` (`types.ts:513-520`) | EXISTS | — |
| "No resources will be created. Your draft and bill stay as they are." | `plan-steps` route doc + plan mode | EXISTS | — |
| s3 Draft "Add object storage", Details "Connect with api" | `ChangeItem{op,nodeName,explanation}` from `diffManifests`; no named-draft entity (48 group) | PARTIAL | `drafts.current(projectId) → {title, items}` (48 group) |
| s4 Release "Atlas / Production · 4 changes" | env name + `changeset.items.length` | EXISTS | — |
| s4 Status "2 checks need attention" | `deploy.plan` `warnings`/`blocked` (`deploy.ts:110-113`, `validateManifest`); platform `release-safety` (control plane only) | PARTIAL | `releases.checks(environmentId) → {items:[{id,label,status:'pass'\|'attention'\|'fail',fix?}], attentionCount}` (49 group) |
| s4 Who can approve this release? "Arnav B. can deploy to Production." | `ManifestPolicies.approvalRequired` `types.ts:165`; `deploy.approve` requires `admin` `deploy.ts:320-324`; members via `/api/workspace/sharing` | PARTIAL | `approvals.eligibleApprovers(environmentId) → {required:boolean, approvers:[{userId,name,role}]}` (43 group) |
| "The simulation uses the current check results." | — | — | copy |

### 61 Simulation Canvas  (states: 4)
- Reference: `screens/61-simulation-canvas-state{1..4}.*`; text `text/61-simulation-canvas.txt`.
- Purpose: "Follow the affected services and compare the proposed change with what's live."
- Target route: same URLs as 60 with `step=run`. Leaves to Results automatically, or Stop → back to setup.
- States: s1 canvas variant — panel closed, bottom progress card "Simulating traffic — Comparing load across four replicas" with orange progress bar and **Stop**, Gimbal pill below; s2–s4 focused variants — stepper on "2 Simulate", progress card "Checking the draft — Reviewing cost and dependencies".
- Layout: canvas/flow-strip unchanged; progress card 580 px centred above the Gimbal pill.
- Phone: canvas becomes the vertical card list with the changed card highlighted; progress card full-width above the Gimbal pill.
- Existing code: `src/lib/client/api.ts:179 isAbort` / `read-cancellation` pattern for Stop; `ui/meter.tsx` for the bar.

| Element / control | Backing today (path:line) | Status | Stub needed |
| --- | --- | --- | --- |
| "Simulating traffic / Comparing load across four replicas" + progress | none | MISSING | `simulation.run` returns a promise; progress = completed sub-requests (plan, projection), not a timer |
| "Checking the draft / Reviewing cost and dependencies" | `deploy.plan` (`deploy.ts:157`) + `POST /api/environments/[id]/plan-steps` | PARTIAL | — (real requests; label progress by request) |
| Stop | `AbortController`; `isAbort` `src/lib/client/api.ts:179` | EXISTS | — |
| Affected services highlighted (api, edges to web/Postgres) | binding graph in manifest; `buildRehearsalModel` `src/components/spatial/rehearsal-model.ts:38` | EXISTS | — |
| Exit simulation / Review / tabs | as 60 | — | — |

### 62 Simulation results  (states: 4)
- Reference: `screens/62-simulation-results-state{1..4}.*`; text `text/62-simulation-results.txt`.
- Purpose: "Check the estimate, inspect risks and return to review before deploying."
- Target route: same URLs with `step=results`. Leaves via Review changes (s1, writes to draft), Back to review (s2), Review checks (s4 → readiness 49), Edit scenario / Setup (→ step=setup), Run again.
- States: s1 "Simulation results — Scale the API from 3 to 4 replicas", **Estimated CPU usage 94% → 71%** with Live/Projected line chart (projected half shaded orange, dashed), "Assumes the same traffic, split evenly across four replicas.", Monthly estimate, Gimbal note "The extra replica should ease CPU load. Check database capacity before deploying.", Run again / How it works, Edit scenario / **Review changes**. s2 First deployment: green callout "If checks pass — The first version could start serving requests. Nothing has been deployed.", Estimated monthly cost if deployed Current/Change/After, Gimbal note, Run again / Learn more, Edit scenario / **Back to review**. s3 draft (same shape, "The proposed change could replace the live version after health checks pass"). s4 release: amber callout "2 checks need attention — … This simulation leaves approvals unchanged.", Setup / **Review checks**.
- Phone: full-screen sheet; chart full-width.
- Existing code: `src/components/ui/sparkline.tsx` (80×24 only — not enough); `ui/cost-delta.tsx`; `ui/callout.tsx`.

| Element / control | Backing today (path:line) | Status | Stub needed |
| --- | --- | --- | --- |
| Title "Scale the API from 3 to 4 replicas" | `ActionPlan.summary` "Scales api from 3× small to 4× small" `ops.ts:163` | EXISTS | — (reword in UI) |
| Estimated CPU usage 94% → 71% | none: no CPU in Product A (`src/lib/logsim/index.ts:24-33`); portable metric `cpu.utilization` exists only for real sources (`src/lib/observability/types.ts:64`) | MISSING | `simulation.projectUtilization({environmentId, serviceId, replicasFrom, replicasTo, trafficFactor}) → {metric:'cpu', unit:'%', current:number\|null, projected:number\|null, live:[t,v][]\|null, projectedSeries:[t,v][]\|null, assumption:string, source:'measured'\|'simulated'\|'unavailable'}` |
| Live / Projected chart | `Sparkline` `src/components/ui/sparkline.tsx` (inline 80×24) | MISSING | component `ProjectionChart` (shared with 10, 27, 28) |
| "Assumes the same traffic, split evenly…" | — | MISSING | `assumption` field of the stub above |
| Monthly estimate $65 → $73 +$8 / Current · Change · After deployment | `ops.scaleService` plan / `deploy.plan` changeset | EXISTS | — |
| If checks pass / "could replace the live version after health checks pass" | none | MISSING | `simulation.deployOutcome` (above) |
| 2 checks need attention / "leaves approvals unchanged" | `deploy.plan` warnings/blocked | PARTIAL | `releases.checks` |
| Gimbal note text | none | MISSING | `simulation.assess(result) → {text, basis:'rules'}` (deterministic rules, e.g. "dependent resource X has fixed size") |
| Run again | re-invoke `simulation.run` | MISSING | (same stub) |
| How it works / Learn more | no doc page | MISSING | static doc `docs/SIMULATION.md` + in-app link |
| Edit scenario / Setup | client `step=setup` | EXISTS | — |
| Review changes (s1) | `executeAction('ops.scaleService',…)` `src/lib/client/api.ts:59` edits the **working copy only** (no deploy), then open Review changes (14) | EXISTS | — |
| Back to review (s2) / Review checks (s4) | routes of 04b / 49 | EXISTS | — |

## Shared components this group needs

| Component | Used by | Exists today? | Variants seen |
| --- | --- | --- | --- |
| `CoachMark` (dark anchored tip: ∞ + mono context "Workspace · 1 of 4", ✕, title, body, secondary text button, primary orange) | 54, 55, 56 | no (`ui/popover.tsx` gives portal+anchoring only, and is modal via `useModal`) | caret left/right/top; docked bottom-right (explain); bottom sheet (phone); single-button (Got it) |
| `TourSpotlight` (scrim + 2 px orange ring on target) | 54, 55 | no | with/without scrim (56 has none) |
| `TourProvider` / `useTour(tourId)` + `tours` registry + persistence | 54, 55, 56, any future tips | landing-only engine `src/app/_landing/gimbal-guide.ts:52` | multi-step, one-shot tips, explain mode |
| `ExplainProvider` (`data-explain` ids, click interception, `planAction` enrichment) | 56; every screen must add ids | no | — |
| `GimbalMark` (orange ∞) | all Gimbal surfaces, coach-marks | no (`navigator/glyph.tsx` is the old glyph) | 16/20/24 px, mono |
| `GimbalPill` (floating dark pill "Gimbal  /", light outline variant in simulation) | 05, 17–23, 28, 29, 37, 39, 51, 52, 55, 56, 60–62 | no | dark with kbd; outline without kbd |
| `GimbalLink` (∞ + orange text: Ask Gimbal, Explain with Gimbal, Why did it stop?, Learn more) | 17–19, 21, 23, 26, 27, 35a, 35b, 36, 49, 62 | no | footer, inline |
| `GimbalNote` (∞ + "Gimbal" heading + text + optional chevron) | 28, 62 | no | with chevron (opens panel) |
| `GimbalPanel` (Navigator command bar + run panel in a canvas panel) | Ask Gimbal everywhere | partly: `navigator/command-bar.tsx`, `run-panel.tsx` | workspace vs project scope |
| `ModeToggle` (Live / ▷ Simulation) | 60–62 | `ui/segmented-control.tsx` | tinted-selected variant |
| `SafetyNote` (shield + "Production unchanged" / "No resources will be created…") | 60–62, likely 14, 35b, 52 | no | inline chip, footnote |
| `CostTransition` ("$65/mo → $73/mo   +$8/mo") | 60–62, 14, 19, 34, 48 | `ui/cost-delta.tsx` (delta only) | large, inline, table rows |
| `FlowStrip` (3 connected cards: Source → Service → Hosting / Project → Checks → Target) | 60–62 s2–4; probably 04b, 49 | no | middle card highlighted |
| `FlowStepper` (1 Setup · 2 Simulate · 3 Results) | 60–62; other focused flows (33–35, 46–49) | no (`ui/tabs.tsx` is underline) | — |
| `ProgressCard` (icon, title, subtitle, Stop, bar) | 61; 15 deployment in progress | no (`ui/meter.tsx` bar only) | — |
| `ProjectionChart` (Live vs Projected/limit line, shaded zone) | 62, 28, 10, 27 | no | threshold line ("1 s limit"), projected zone |
| `OutcomeCallout` (bordered card, status icon + coloured title + body) | 62 s2–4, 36, 49 | `ui/callout.tsx` (different look) | ok / attention / failed |
| `KeyValueCard` (Project/Service/Source rows) | 55, 56, 60, 62, 04b, 14 | no (`.app-facts` grid in globals.css:274) | bordered, inline "Change" link |

## Stub list

| Stub | Signature | Used by | Nearest real backend | Honest UI label while a stub |
| --- | --- | --- | --- | --- |
| `tours.definition` | `(tourId:'workspace'\|'tips'\|'canvas') → {steps:[{id,target,title,body,primary,secondary}]}` | 54, 55 | landing `WALKTHROUGHS` `src/app/_landing/gimbal-guide.ts:62` | — (static copy, not data) |
| `tours.getState` / `tours.setState` | `() → Record<TourId,{status,step}>`; `(tourId, patch) → void` | 54, 55, 56 | `guideStorageKey` `src/components/guide/progress.ts:15` (localStorage) | — (device-local until a server preference exists; say "on this device" in Account) |
| `explain.describe` | `(targetId) → {title, body}` | 56 | `workspace-guide.tsx:13-24` copy; `planAction` for actions | — |
| `projects.suggestName` | `(workspaceId) → {name}` | 55 s1 | none | — |
| `samples.list` | `() → Blueprint[]` | 54 s1 | `blueprints` `src/lib/blueprints/index.ts:90` | "Sample project" |
| `gimbal.ask` | `({scope, prompt}) → run \| answer \| unavailable` | all Ask Gimbal entries | `createRunAction` `src/lib/navigator/server-actions.ts:97`, `plannerMode` `config.ts:6` | "Gimbal plans with typed actions" + planner mode chip ("deterministic planner" when no key) |
| `deployments.investigate` | `(deploymentId) → {summary, failedStep, liveRevisionNumber, rollbackAvailable}` | 36 | `ops.investigate` `src/lib/actions/defs/navigator.ts:76` | reuse its own sentences; "health is simulated" qualifier stays |
| `incidents.assessment` | `(projectId, envId, incidentId) → {text, evidence[], basis, simulated}` | 28 | `investigate()` `src/lib/incidents/investigate.ts:107` (control plane) | "Based on simulated health" when `simulated` |
| `simulation.affected` | `(manifest, changeset) → nodeIds[]` | 60, 61 | `buildRehearsalModel` `src/components/spatial/rehearsal-model.ts:38` | — (pure) |
| `simulation.trafficPresets` | `({environmentId, serviceId}) → {presets, currentRps, source}` | 60 s1 | `src/lib/observability/query.ts` (real sources only) | "Traffic level is an assumption — no request data for this environment" when `source!=='measured'` |
| `simulation.run` | `(subject:{kind:'scale',serviceId,replicas,trafficFactor}\|{kind:'first-deploy'\|'draft'\|'release',environmentId,scenario?}, signal) → SimulationResult` | 60–62 | composition of `planAction('ops.scaleService')`, `deploy.plan`, `plan-steps` | "Simulation — nothing was deployed" |
| `simulation.projectUtilization` | `({environmentId, serviceId, replicasFrom, replicasTo, trafficFactor}) → {metric, current, projected, live, projectedSeries, assumption, source}` | 62 s1 | none (no CPU in Product A, `src/lib/logsim/index.ts:24`) | "Projected from simulated metrics" / hide chart + "No CPU data for this environment" when `source==='unavailable'` |
| `simulation.deployOutcome` | `({environmentId, scenario}) → {steps, liveAfter, summary}` | 60–62 s2/s3 | `POST /api/environments/[id]/plan-steps` | "Scenario — assumes checks pass / time out" |
| `simulation.assess` | `(SimulationResult) → {text, basis:'rules'}` | 62 | none | "Gimbal (rule-based)" |
| `releases.checks` | `(environmentId) → {items, attentionCount}` | 60 s4, 62 s4 | `deploy.plan` warnings/blocked `src/lib/actions/defs/deploy.ts:110-113` | owned by 49 |
| `approvals.eligibleApprovers` | `(environmentId) → {required, approvers[]}` | 60 s4 | `ManifestPolicies.approvalRequired` `types.ts:165`, `deploy.approve` admin `deploy.ts:324`, `/api/workspace/sharing` | owned by 43 |
| `drafts.current` | `(projectId) → {title, items}` | 60 s3 | `diffManifests` `src/lib/domain/graph.ts:272` | owned by 48 |

## Suggested work split
- **W1 Guidance infra + 54/56 (L)** — owns `src/components/guidance/**` (new: `coach-mark.tsx`, `tour-spotlight.tsx`, `tour-provider.tsx`, `tours.ts` registry+storage, `explain-provider.tsx`), deletes `src/components/guide/workspace-guide.tsx`, rewrites `src/app/(product)/guide/page.tsx` as redirect, `tests/screens/workspace-guide.test.tsx` → `tests/guidance/*`. 54 = M, 56 = M, infra = M.
- **W2 55 tips (S)** — only adds `data-tour` ids + tip copy to 03/04/04b/05 screens owned by other groups; best done *after* those land, as a final pass. Owns `src/components/guidance/tips/*.ts` (copy only).
- **W3 Gimbal surfaces (M)** — owns `src/components/gimbal/**` (new: `gimbal-mark.tsx`, `gimbal-pill.tsx`, `gimbal-link.tsx`, `gimbal-note.tsx`, `gimbal-panel.tsx`), refactors `src/components/navigator/navigator-screen.tsx` into the panel, redirects `src/app/(product)/p/[slug]/navigator/page.tsx`, adds `deploymentId` to `ops.investigate` (`src/lib/actions/defs/navigator.ts`), `src/lib/client/gimbal.ts` (`gimbal.ask` stub). Exports components for every other group.
- **W4 Simulation (L)** — owns `src/components/simulation/**` (panel, flow strip, stepper, progress card, projection chart), `src/app/(product)/p/[slug]/simulate/page.tsx`, `src/lib/simulation/**` (stubs + pure `affected`, plan composition), `docs/SIMULATION.md`. 60 = M, 61 = S, 62 = M. Depends on the canvas panel host from the 05 group.
- **W5 Foundation (M, must land first)** — owns `src/app/globals.css`, `src/app/fonts.css`, `src/lib/theme.ts`, `src/lib/client/theme-store.ts`, `src/components/ui/**` variant changes, `src/components/brand/service-marks.tsx` + `public/service-marks/*.svg`, theme tests. Legacy redirects (Part 2) go to the shell/IA owner, not here.

## Open questions / conflicts
1. **"Simulation" already means Sandbox.** `guideProgress` labels Sandbox connections "Simulation" (`src/components/guide/progress.ts:55`), the health route is `simulated: true` for every provider, and LIMITATIONS/PRODUCT require "Simulated things say simulated". The design's Simulation is a what-if preview. Recommend: keep the UI word "Simulation" for the what-if mode, rename the provider label to "Sandbox (simulated)", and name the code module `simulation` → keep, but never reuse provider `simulated` flags for it.
2. **CPU numbers would be invented.** Product A has no CPU or request-rate data. Recommend: ship 62 s1 with the cost half real and the chart behind `projectUtilization.source`; for Sandbox show "Projected from simulated metrics", for providers without metrics hide the chart and say so. Do not port the landing's sizing rules into product data.
3. **Progress bar theatre.** 61's "Simulating traffic" bar implies long-running computation. The real work is two or three plan requests (<1 s). Recommend: bar reflects request completion; no artificial delay.
4. **"Time out" scenario** has no preview backend; the only failure injection (`ZENITH_CHAOS`) mutates the manifest and really fails a Sandbox deploy. Recommend: derive the timeout outcome statically from `plan-steps` (build fails → deploy/verify skipped → live revision unchanged), label it "Scenario".
5. **Ask Gimbal's opened state is undesigned**, and BRANDING.md says "Zenith is the platform; Gimbal is its mascot; Navigator is its planning and execution surface" while the Navigator README forbids a general chat assistant. Recommend: rename Navigator → Gimbal in UI (update BRANDING.md), keep the typed-action planner as the only engine, open it as a canvas panel; answers that are not runs come only from deterministic sources (`ops.investigate`, `ChangeItem.explanation`, `placement.recommend`). Orchestrator must decide the rename.
6. **Gimbal identity**: design uses an orange ∞ mark and no character; code has a violet `--nav-accent` "never used for anything else" (`src/components/navigator/README.md`, `globals.css:32`) and a 3D gyroscope. Recommend: retire `--nav-accent` in product UI (Gimbal uses the single orange accent + ∞ mark), keep `GimbalCharacter` for landing and `/gimbal` only.
7. **"/" shortcut collision**: map uses "/" for Find (`src/components/map/keyboard.ts:85`), Projects search shows "/" too (01), and the canvas pill advertises "/" for Gimbal. Recommend: "/" = Gimbal on canvas, "/" = search on Projects, Find service = ⌘F/Ctrl-F inside the map; keep ⌘K command palette.
8. **Compulsory tour**: BRANDING.md:84 "A compulsory tour … is not part of setup". Design always offers Skip tour, so OK — tour must be offered, never auto-advance or block, and must not run for returning users with a stored state.
9. **Canvas tour steps 2–4 and Projects tour steps 2–3 are not drawn.** Recommend: Canvas 2 = Gimbal pill, 3 = Add service + Est. $/mo, 4 = environment pill; Projects 2 = Usage tab, 3 = Settings tab. Needs copy sign-off.
10. **Explain mode safety**: must intercept clicks so nothing executes; for action buttons show the `planAction` preview (read-only). Confirm that calling plan mode (which can be audited for some actions) is acceptable in explain mode; recommend plan calls only on explicit pick, never on hover.

---

# Part 2 — Legacy route inventory

New IA homes used below: **Settings sub-nav** (workspace Settings tab, left sub-navigation: General · Team & access · Approvals · Audit log · Cloud accounts · Integrations · Gimbal · *Platform* group), **avatar menu** (Account, Hosted apps, Take the tour, Theme, Sign out), **project ⋯ menu** (in the project top bar next to Share: Project settings, Security, Activity, Manifest, Export), **command palette** (⌘K, every route). No new top-level tabs.

| Route | Today (one line) | Design screen | Recommendation | Reached from the new nav |
| --- | --- | --- | --- | --- |
| `/` | Public landing (`src/app/_landing/**`) | not in design | UNTOUCHED | — |
| `/login`, `/signup`, `/forgot-password`, `/reset-password` | Auth forms in `AuthShell` (serif headline, `src/components/auth/auth-shell.tsx:29`) | not in design | UNTOUCHED (picks up tokens only) | signed-out |
| `/waitlist` | Waitlist request page | not in design | UNTOUCHED | — |
| `/privacy`, `/terms` | Legal | not in design | UNTOUCHED | footer |
| `/admin`, `/admin/retention`, `/admin/slo`, `/admin/waitlist` | Operator admin (own CSS modules) | not in design | UNTOUCHED | direct URL |
| `/preview/[deploymentId]/[serviceId]` | Simulated hosted preview of a sandbox service | not in design | UNTOUCHED | service URL links |
| `/gimbal` | 3D Gimbal character review page | not in design | UNTOUCHED (dev/brand page) | direct URL |
| `/overview` | Workspace home: project cards with working vs deployed estimate, activity column | 01 Projects, 02 First sign-in, 54 | REPLACED in place (same path, new screen) | Projects tab |
| `/onboarding` | 4-step starter wizard (workspace → mode → blueprint → guide) | 02, 03, 04*, 54/55 | REPLACED; redirect `?step=3` → `/projects/new`, others → `/overview` | Projects › New project |
| `/guide` | "Get oriented with Gimbal": list of ten screens + setup checklist | 54, 56 | REPLACED; redirect → `/overview?tour=workspace` (landing links keep working) | avatar menu "Take the tour" |
| `/workspace` | Workspace access/sharing page | 06/30 Settings + Team & access | REPLACED in place | Settings tab |
| `/invite` | Accept a workspace invitation | 31 (sender side only) | RESKIN (focused flow, minimal top bar) | email link |
| `/integrations` | Agent integration grants, OAuth clients, approvals (`AGENT-CONTROL.md`) | not in design | MOVED → Settings › Integrations (keep path, Settings sub-nav highlights it) | Settings › Integrations |
| `/agent/link` | Device-code approval for linking an agent | not in design | RESKIN (focused flow) | link from CLI |
| `/account` | Sign-in, sessions, data export | not in design | RESKIN | avatar menu › Account |
| `/account/mfa/enrol`, `/account/mfa/challenge` | MFA flows | not in design | RESKIN (focused flow) | Account / step-up redirect |
| `/apps`, `/apps/new`, `/apps/[appId]`, `/apps/accept` | Product B hosted apps list/create/detail/invite | not in design | RESKIN | avatar menu › Hosted apps (+ palette); see Q below |
| `/p/[slug]` | System map (react-flow) + inspector drawer | 05 Canvas + all canvas panels (11–29, 37–41, 51–53, 60–62) | REPLACED in place | Projects › project card; Canvas tab |
| `/p/[slug]/deploys` | Deploy history, management-mode panel, changes review | 08 + 14–16b, 36, 50 | REPLACED in place | Deploys tab |
| `/p/[slug]/observe` | Logs, health, alerts, cost card | 09 Logs, 10 Metrics, 27 Alerts | REPLACED; redirect → `/p/[slug]/metrics` (`#alerts` → `/p/[slug]/overview/alerts`) | Logs / Metrics tabs |
| `/p/[slug]/revisions` | Saved revisions list + compare | 08 (Rev. N), 26 compare, 38 restore | REPLACED; redirect → `/p/[slug]/deploys` | Deploys tab |
| `/p/[slug]/repository` | Connect repo, pinned commit, Gimbal deploy proposal | 33 Connect GitHub, 17 config, 45 source activity | REPLACED; redirect → `/p/[slug]?panel=service&tab=configuration` (or setup when no service) | service inspector |
| `/p/[slug]/navigator` | Navigator: goal bar, autonomy dial, runs | Gimbal panel | REPLACED; redirect → `/p/[slug]?panel=gimbal` | Gimbal pill |
| `/p/[slug]/source` | Infrastructure manifest editor/snapshot/export | 35a manifest (read), 35b plan | RESKIN (raw editor has no design) | project ⋯ › Manifest; 35a "Edit" link |
| `/p/[slug]/security` | Findings + proposed fixes | not in design | RESKIN | project ⋯ › Security; Overview (07) card link |
| `/p/[slug]/activity` | Project audit trail | 44 Audit log (workspace) | MOVED → `/workspace/audit?project=<slug>`; redirect | project ⋯ › Activity |
| `/p/[slug]/settings` | Rename, members, environments, connections, secrets, alert channels, export, danger zone | 24–26 env panels, 21–23 domains, 32 Share | RESKIN for the remainder (rename, alert channels, export, danger zone); env/secret/connection sections link to their new panels | project ⋯ › Project settings |
| `/platform` | Control-plane operations list | not in design | RESKIN | Settings › Platform › Operations |
| `/platform/operations/[id]` | Operation detail, plan table, policy decision, cost | not in design | RESKIN | from Operations list / approvals deep links |
| `/platform/deployments/[id]` | Control-plane deployment projection | 50 (partly) | RESKIN | deep link |
| `/platform/connections`, `/platform/connections/aws`, `/platform/connections/confirm` | Cloud connections, AWS setup, change review | 34 Cloud accounts, 46 Cloud connection health | MOVED → `/workspace/cloud-accounts` when 34 ships (redirect); RESKIN until then | Settings › Cloud accounts |
| `/platform/environments`, `/platform/environments/[id]`, `/platform/environments/[id]/incidents` | Control-plane environments + investigations | 24, 28 (partly) | RESKIN | Settings › Platform › Environments |
| `/platform/releases`, `/platform/releases/[id]` | Release safety records / approvals | 43 Production approvals (partly) | RESKIN; link from 43 | Settings › Approvals › "Release records" |
| `/platform/readiness` | Install execution-plane readiness | not in design (49 is per-deployment) | RESKIN | Settings › Platform › Readiness |
| `/platform/runbooks`, `/platform/runbooks/runs/[id]` | Runbooks + run approvals | not in design | RESKIN | Settings › Platform › Runbooks |
| `/platform/runners` | Runner agents | not in design | RESKIN | Settings › Platform › Runners |
| `/platform/standing-grants` | Standing capability grants | not in design | RESKIN | Settings › Platform › Standing grants |
| `/platform/plugins` | Plugin catalog/grants | not in design | RESKIN | Settings › Integrations › Plugins |
| `/platform/placement` | Placement recommendations | 34 (copy "Gimbal recommends") | RESKIN | Settings › Platform › Placement |
| `/platform/settings` | Workspace policy | 43 (partly) | RESKIN | Settings › General › Policy |
| `/platform/source` | Repository connections | 33 (project level) | RESKIN | Settings › Integrations › Repositories |
| `/platform/coding-agent`, `/platform/coding-agent/[id]` | "Gimbal repository analysis" runs | not in design | RESKIN | Settings › Gimbal › Repository analysis |

Count: 60 routes — UNTOUCHED 14, REPLACED 10 (4 in place, 6 with redirects), MOVED 2 (+ the 3 `/platform/connections*` routes once 34 ships), RESKIN 34.

**Tests that assert on shell/navigation or on routes that change** (budget them):
- `tests/shell/workbench.test.tsx` — "retains all ten project destinations" (`:41`), rail collapse (`:48`), mobile nav dialog (`:66`), workspace switch → Overview (`:128`). Rewrite for the top bar.
- `tests/shell/command-palette.test.tsx` (`:72-272`) and `tests/screens/command-palette.test.tsx` — assert the `TABS` list ("System map", "Infrastructure", "Navigator"…, `src/components/shell/command-palette.tsx:77-88`), action destinations (`:34-74`), `/onboarding?step=3`, `/guide`. Update labels/hrefs.
- `tests/shell/project-environment.test.tsx` (`?env=` deep link and storage sync) — keep behaviour, adjust to the environment pill.
- `tests/shell/context-summary.test.tsx`, `tests/shell/activity-bell.test.tsx` — bell/summary live in the old chrome; the design has no bell (decide).
- `tests/screens/workspace-guide.test.tsx` (ten areas, `/p/project/source?env=e1`) — delete with `/guide`.
- `tests/screens/onboarding-flow.test.tsx`, `tests/screens/onboarding-progress.test.ts`, `tests/screens/onboarding-fixtures.ts` — onboarding replaced.
- `tests/screens/project-grid.test.tsx` (overview cards), `tests/screens/loading.test.tsx`, `tests/screens/toast-project-identity.test.tsx` (`routeProjectSlug`), `tests/screens/deploy-history-page.test.tsx`, `tests/screens/revision-history.test.tsx`, `tests/screens/observe-cost-card.test.tsx`, `tests/screens/deploy/management-mode.test.tsx` — pages replaced/redirected.
- `tests/navigator/run-panel.test.tsx`, `step-card.test.tsx`, `run-history.test.tsx`, `recorded-receipt.test.tsx` — Navigator UI moves into the Gimbal panel; `gimbal-character.test.tsx`, `gimbal-renderer.test.tsx`, `gimbal-state.test.ts` unaffected.
- `tests/client/navigator-poll-budget.test.tsx` — polling from the Navigator screen.
- `tests/ui/theme-bootstrap.test.ts`, `theme-contrast.test.ts`, `theme-runtime.test.tsx`, `theme-toggle.test.tsx`, `tests/screens/global-error-theme.test.tsx`, `tests/ui/select.test.tsx`, `tests/ui/popover.test.tsx` (AMOLED cases), `tests/ui/foreign-tokens.test.ts` — token/theme changes.
- `tests/auth/middleware.test.ts:47,84` (`/p/atlas/navigator`, `/overview`), `tests/auth/destination.test.ts` (`ONBOARDING`/`OVERVIEW` constants, `src/lib/auth/destination.ts:26-30`) — keep passing via redirects; update if `/onboarding` stops being the new-account destination.
- `tests/screens/landing-header.test.tsx`, `tests/screens/landing-chapters.test.tsx` — landing links to `/guide` (redirect keeps them valid).
- `tests/e2e/default/journey.spec.mjs` (`/platform/connections`, `/platform/operations/*`, `/p/<slug>?env=`), `tests/e2e/default/support.mjs:196` (`/login?next=/overview`) — paths kept; selectors may change.
- `tests/platform-ui/pages.test.tsx`, `operator-pages.test.tsx`, `interactions.test.tsx` — reskin only; check heading/class assertions (`app-page-title`).

---

# Part 3 — Foundation inventory

**Tokens today** (`src/app/globals.css`; Tailwind `@theme inline` maps each to `--color-*` at `:137-175`):

| Token | Dark (`:root`, `:12-66`) | Light (`[data-theme=light]`, `:70-114`) | AMOLED (`:120-134`, surfaces only) |
| --- | --- | --- | --- |
| `--bg0` / `--bg1` / `--bg2` / `--bg3` | `#22241f` / `#282b24` / `#2c2f28` / `#35382f` | `#f4f3ee` / `#eeeee6` / `#faf9f5` / `#ffffff` | `#000000` / `#080908` / `#11130f` / `#1a1d17` |
| `--line` / `--line-strong` / `--control-line` | `#494c42` / `#818575` / =line | `#cccec4` / `#818575` | `#30352d` / `#818575` / `#747b6c` |
| `--ink` / `--ink-mute` / `--ink-faint` | `#f2f1e9` / `#b4b7ab` / `#afb2a5` | `#20211f` / `#606259` / `#686a60` | `#e6e6df` |
| `--signal` / `--signal-strong` / `--on-signal` | `#ff886c` / `#ffa18b` / `#22241f` | `#be3e25` / `#a6321d` / `#ffffff` | inherits dark |
| `--nav-accent` / `--on-nav` | `#bca8ee` / `#22241f` | `#6552a0` / `#ffffff` | inherits |
| `--ok` `--warn` `--err` `--info` `--prod` | `#84d5a5` `#efc26e` `#ff8fbb` `#88c7e4` `#efc26e` | `#287047` `#855c13` `#932553` `#286b88` `#855c13` | inherits |
| `*-dim` (ok/warn/err/info/signal/nav) | rgba 0.08–0.09 | rgba 0.06; `--signal-dim #f8eae3` | inherits |
| `--gimbal-*` (9 character colours) | `:36-44` | `:89-97` | inherits |
| `--shadow-1/2` | dark drop shadows | soft | hairline + black |
| `--r-card` / `--r-ctl` / `--r-pill` | 5px / 3px / 2px | same | same |
| Motion `--ease-swift`, `--dur-fast/base/slow` | 150 / 220 / 380 ms (`:279-284`) | same | same |

**Design palette (sampled; hex ≈)**:

| Role | Light | Dark |
| --- | --- | --- |
| Page (workspace pages) | `#ffffff` | `#1a1816` |
| Canvas ground (dotted) | `#fafafa` | `#141414` |
| Card / panel | `#ffffff`, 1 px `#d9d9d9`–`#e8e8e8`, no shadow on cards, soft shadow on floating panel | `#211f1d`, line `#363432` |
| Ink / muted ink | `#262626`–`#282828` / `#5e5e5e`–`#636363` | `#fdfbf7` / `#b5b3b1` |
| Accent (primary fill, selection ring, proposed edges) | `#ff5e1e`, **dark text on it** (≈`#1a0a00`) | `#ff5e1e` |
| Accent text (`$73/mo`, `71%`, links) | `#9c3d10`–`#a33d10` | lighter orange |
| Accent tint (selected segment) | `#fef2e8` | dark-orange tint |
| Online / ok | `#22684e` | `#62c49a` |
| Attention (Slow, Ongoing) | amber text `#70552a`, dot orange | amber |
| Failed | red `#c22` family (36) | red |
| Coach-mark surface | `#353331` (both themes) | `#353331` |

Mapping: design is neutral grey, not warm-olive → **replace** bg/line/ink values in light and dark; `--signal` becomes one `#ff5e1e` in both themes with a separate `--signal-ink` (text) token and `--on-signal` dark; `--prod` amber is replaced by the green-dot "Production" pill (production is *not* amber in the design); add `--coach` `#353331`, `--canvas` ground; `--nav-accent` and `--nav-dim` retire from product UI; radii → `--r-card 12px`, `--r-ctl 8–10px`, pills fully round; controls 44 px tall ("44 px actions · 12 px corners", `sheets/guided-onboarding-components.webp`).

**Fonts**: `src/app/fonts.css` loads Space Grotesk (`:3-6`, used only by landing/admin modules), JetBrains Mono (`:7-13`), Instrument Serif (`:24-35`) and **Manrope** variable (`:38-42`); `--zenith-font-ui: "Manrope"` (`:74`) is already the body font (`globals.css:190`) and preloaded (`src/app/layout.tsx:27`). The design sheet names "Manrope / JetBrains Mono" — confirmed identical. Change needed: `.app-page-title` uses Instrument Serif 34px/400 (`globals.css:271`) → Manrope ~32px/600–700; BRANDING.md:31 "selective Instrument Serif titles" must be updated. Instrument Serif stays for landing/auth only.

**`src/components/ui/`** (needs change? per the design):

| File | What it is | Design change |
| --- | --- | --- |
| `button.tsx` | The one button; variants primary/quiet/ghost/danger; sizes sm 32px/md 36px; `disabledReason` | **Yes**: add `lg` 44px, 10–12px radius, `outline` (white + grey border: Cancel, Edit draft, Exit simulation), `link` (orange text + arrow), `onDark` (coach-mark), dark text on primary |
| `input.tsx` | Text input inside `Field` | **Yes**: 44–48px, 10px radius, orange 2px focus ring + halo |
| `field.tsx` | Label/error wiring | minor (label weight 600) |
| `textarea.tsx` | Multi-line input | radius/focus only |
| `select.tsx` | Custom listbox | **Yes**: hosting selector ("Zenith us-east-1 ⌄") trigger look |
| `segmented-control.tsx` | Segmented options, sm/md | **Yes**: view tabs (tinted orange selected), Live/Simulation, Current/+25%/+50% (white selected card), stepper look |
| `tabs.tsx` | Underline tabs | minor: orange underline (inspector tabs) |
| `chip.tsx` | Small labelled pill | **Yes**: env pill (dot + name + chevron/lock), status "● Online", "Ongoing" tinted pill |
| `status-dot.tsx` | 8px status dot | colours only |
| `card.tsx` | Raised surface | **Yes**: 12px radius, flat hairline, no shadow |
| `drawer.tsx` | Right edge drawer, focus-trapped | **Yes**: floating inset panel (16px margin, 12–16px radius) over canvas; phone full-screen sheet |
| `dialog.tsx`, `modal-parts.tsx` | Centred modal | reskin |
| `popover.tsx` | Anchored menu/dialog via `useModal` | keep; coach-mark is a new non-modal sibling |
| `tooltip.tsx` | Tooltip | reskin |
| `callout.tsx` | Notices | **Yes**: outcome-card variant (62, 36) |
| `cost-delta.tsx` | Signed monthly delta | **Yes**: "from → to (+delta)" variant |
| `meter.tsx` | Thin bar | reuse for progress card and Usage bar (06) |
| `sparkline.tsx` | 80×24 trend | keep; new `ProjectionChart` needed |
| `switch.tsx` | Toggle | colour only (orange on) |
| `checkbox.tsx` | Checkbox | colour/radius |
| `table.tsx` | Data table | reskin (rows 68px, no zebra, chevron column) |
| `empty-state.tsx` | Centred empty state | **Yes**: illustration variant (starter stack) |
| `kbd.tsx` | Key cap | reuse ("/" in search and pill) |
| `skeleton.tsx`, `time-ago.tsx`, `copy-button.tsx`, `code-block.tsx`, `log-viewer.tsx`, `phase-timeline.tsx`, `risk-badge.tsx`, `toast.tsx` | utilities | tokens only |
| `theme-toggle.tsx` | 4-option menu Light/Dark/AMOLED/System (`:11-15`) | **Yes**: single moon/sun icon button |
| `theme-sync.tsx` | Mounts `connectThemeSync` | none |
| `use-modal.ts`, `use-external-value.ts`, `index.ts` | hooks / barrel | none |

**Brand assets** vs `sheets/brand-services-tools.webp`:
- Present: Zenith mark/wordmark (`public/brand/*`, master `src/components/shell/brand-geometry.ts`, `Wordmark`/`OrbitMark` in `wordmark.tsx`); AWS, Azure, Google Cloud, Oracle (+ Kubernetes, LocalStack not in sheet) in `public/cloud-logos/`; GitHub as `src/components/auth/github-mark.tsx`; Google "G" (`public/brands/google-g.png`, auth only); lucide-react 0.511 covers every listed interface icon (incl. `Infinity`).
- **Missing**: Next.js, Node.js, Python, Postgres, Redis, MongoDB, Supabase, Docker, Object storage service marks; the Gimbal ∞ mark; the "Starter stack" 3D orange illustration (empty states 01/02/04/54); the Web/Node/SQL/Cache tiles; user avatar images (design shows photos — need an initials fallback). The design's Zenith mark appears as the same Shift-Register "Z" in orange; confirm `zenith-symbol-vermilion.svg` matches `#ff5e1e`. Third-party marks need licence notes like `public/cloud-logos/LICENSE.devicon.txt`.

**Theme mechanism**: `src/lib/theme.ts` (`THEME_PREFERENCES = light|dark|amoled|system` `:3`; `applyTheme` sets `data-theme`, dark = no attribute `:20-34`; pre-paint script defaults landing → light, product → **dark** `:45`), `src/lib/client/theme-store.ts` (`useTheme`, `chooseTheme`, `connectThemeSync`), `ThemeSync` in `src/app/layout.tsx:44`, docs `docs/AMOLED.md`. The design shows Light and Dark only with a single toggle. Recommendation: (a) top-bar toggle flips light ↔ dark explicitly; (b) keep "System" as the default for new visitors (and expose it in Account › Appearance), since product-default-dark contradicts a light-first design; (c) retire AMOLED: `parseTheme` maps a stored `"amoled"` to `"dark"`, delete the `[data-theme="amoled"]` blocks (`globals.css:120-134, 249-257`), update `docs/AMOLED.md` and the theme tests. Orchestrator decision.
