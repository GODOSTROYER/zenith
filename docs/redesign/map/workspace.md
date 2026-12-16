# Workspace — design → code map

## Group summary
- Workspace level of the new IA: the **workspace top bar** (mark + workspace name, tabs Projects / Usage / Settings, Ask Gimbal, theme, avatar), the **Projects home** (01/02), the **New project** focused flow (03), **Usage** (06) + **Usage & billing** (42), and the Settings sub-pages **Team & access** (30, with 31/32 as right-hand sheets), **Production approvals** (43) and **Audit log** (44), plus the **Share project** popover from the project header (sheet).
- Replaces: the left rail `src/components/shell/navigation.tsx` + `product-chrome.tsx` (workspace part), the ledger-style home `src/app/(product)/overview/{page,project-grid,rows}.tsx`, the sharing page `src/app/(product)/workspace/workspace-access-page.tsx` + `src/components/workspace/workspace-sharing.tsx`, the onboarding wizard entry `/onboarding?step=3` for "New project", and the *workspace* sections that today live inside a **project's** settings page (`/p/[slug]/settings` → Workspace, Members, Hosting and billing).
- Roles: design uses **Owner / Admin / Developer / Viewer**; code has `viewer | editor | admin` (`src/lib/domain/roles.ts:12`) plus a separate `Workspace.ownerId` (`src/lib/domain/types.ts:207-213`, resolved by `workspaceOwnerId` in `src/lib/server/membership`). Developer = `editor` (label change only). Owner = `admin` + ownerId.
- Biggest gaps: (1) **project-scoped membership** ("Projects: Atlas", project filter, Share project, Remove project access) — membership is workspace-wide only; (2) **per-member, per-environment deploy permission** ("Can deploy / Needs approval" toggles) — approval is a per-environment policy (`policies.approvalRequired`, `types.ts:165`) not per-person; (3) **workspace audit API** — only `/api/projects/[id]/audit` exists, though the store filter supports `workspaceId`; (4) **billing UI data**: payment method, next payment, spending alert, receipts only exist when `ZENITH_BILLING=managed` (default disabled) and there is no card storage at all; (5) mini **service graph thumbnail** and **recent deployments** list for project cards (data exists server-side, component does not); (6) "Last active", "Suggested" teammates, "Preview as <member>", guided tour.
- Invitations never send email (`docs/workspace-sharing.md` "Inviting and joining" step 2); the design's "Send invitation" must keep the copy-link step.

## Workspace top bar (all screens in this group)
- Reference: every desktop-light frame (01, 02, 06 show tabs; 30–32, 42–44 show the bar *without* centre tabs — sub-pages of a tab; 03 shows `Share` instead of tabs).
- Layout: left `zenith` mark │ workspace name (02: "My workspace"); centre tabs Projects (`/overview`), Usage (`/usage`), Settings (`/workspace`) with orange underline on active; right: Ask Gimbal (outlined, Gimbal mark; hidden on 02/06/30+), theme toggle (moon), avatar (photo/initials) → menu.
- Phone: mark only + workspace name; right side collapses to icon buttons (Gimbal ∞, Usage chart, Settings gear, theme, avatar) on 01; on 06 the tabs move to a second row under the bar; sub-pages show only theme + avatar.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| zenith mark → home | `src/components/shell/wordmark.tsx`; link `/overview` at `product-chrome.tsx:354` | EXISTS | — |
| Workspace name (+ switcher) | `boot.workspace.name`, `boot.workspaces` (`src/components/shell/shell-context.tsx:32-34`); switcher `WorkspaceChip` in `product-chrome.tsx` (~L90-245) POST `/api/workspace/select` | EXISTS (restyle; design shows plain text — keep switcher as click target) | — |
| Projects / Usage / Settings tabs | rail items `navigation.tsx:42-51` (Overview/Apps/Platform/New project/Guide) | PARTIAL — new `WorkspaceTabs`; Apps/Platform/Guide have no tab in design (see Open questions) | — |
| Ask Gimbal | Navigator: `src/components/navigator/*`, project route `/p/[slug]/navigator`; no workspace-scope entry | PARTIAL — needs a workspace-level launcher (Gimbal group owns) | `gimbal.open({ scope: "workspace" })` (client only) |
| Theme toggle | `src/components/ui/theme-toggle.tsx` | EXISTS | — |
| Avatar menu (account, invitations, sign out) | `UserMenu` `product-chrome.tsx:250-315` (name chip, `/account`, `/auth/signout` POST); "Your invitations" `/invite` in workspace menu `:241` | EXISTS (restyle chip → avatar; no avatar image field → initials) | — |
| Avatar image | `Bootstrap.user` has `{id,email,name}` only (`shell-context.tsx:43`) | MISSING | `account.avatarUrl` — fall back to initials, no stub required |
| Command palette, Activity bell | `product-chrome.tsx:376-377` | EXISTS — not in design; keep palette on ⌘K without a button; bell → move to avatar menu or drop (decide) | — |

## Screens

### 01 Projects  (states: 1)
- Reference: screens/01-projects.{desktop,phone}-{light,dark}.webp
- Purpose: "Open Atlas or Orbit to see how services connect. Meridian is ready for its first service."
- Target route: existing `/overview` (Projects tab). Leaves via: card → `/p/[slug]` (Canvas); empty card "Add your first service" → `/p/[slug]/setup` (04, other group); New project → `/projects/new` (03); deployment row → `/p/[slug]/deploys/[deploymentId]`.
- States: one; per-card variants Online / Empty (and implied Deploying / Failed / Needs approval from `envStatus`).
- Layout: H1 "Projects" ← → search box (`/` shortcut hint), grid/list segmented toggle, primary **New project**. 3-column card grid: header (name, status dot+word), dotted-canvas thumbnail of the service graph with service marks (Next, Node, Python, Postgres, Redis) or the orange "+" stack illustration for empty, footer (provider logo + name · N services, $/mo; empty: orange "Add your first service →"). Below: "Recent deployments" table rows: success check icon, project, change summary, environment, `Rev. N` mono, relative time, chevron.
- Phone: title + New project in one row, search + toggle below; cards become horizontal (text left: name, dot + "5 services", "Zenith · $65/mo"; thumbnail right); deployments become 2-line rows (project + time / summary), environment and revision dropped.
- Existing code: `overview/page.tsx` (server read inside `runInStoreScope` — keep the whole data derivation L72-168), `overview/rows.ts` (keep `envStatus`, `filterProjects`, `sortProjects`; drop "attention" UI), `overview/project-grid.tsx` (replace ledger with cards), `overview/live-refresh.tsx` (keep), `greeting.tsx` (drop).

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Project list | `data.projects.filter(workspaceId)` `overview/page.tsx:72`; also `boot.projects` | EXISTS | — |
| Project name | `ProjectRow.name` `rows.ts:34` | EXISTS | — |
| Status "Online" / "Empty" | `envStatus()` `rows.ts:65-84` per env (`live`/`not deployed`/`deploying`/`deploy failed`/`awaiting approval`) | PARTIAL — need a *project* roll-up (prod env first) and "Empty" = manifest has no services/resources | `projects.status(row) → "online"\|"empty"\|"deploying"\|"failed"\|"needs_approval"\|"not_deployed"` pure fn in `rows.ts` |
| Mini service graph thumbnail | none (full map: `src/components/map/system-map.tsx`, `layout.ts:24 layoutGraph()` dagre, `graph-model.ts:90 buildGraph`) | MISSING (component) — data = `project.workingManifest` (services, resources, bindings) | `ServiceGraphThumbnail({ manifest })` static SVG using `layoutGraph`; service-mark mapping from `Service.kind`/`source.image`/`Resource.kind` (`types.ts:27-34,72-118`) |
| Service marks (Next/Node/Python/Postgres/Redis) | `Service.source.image` / `ServiceKind` `web\|worker\|cron\|static`; `ResourceKind` postgres/redis… | PARTIAL — resource marks derivable; runtime (Next/Node/Python) only guessable from image name | `brand.serviceMark(node) → markId` (shared with Canvas group) |
| Empty illustration (orange stack + GitHub/Docker/Supabase/Postgres) | none | MISSING (asset) | static asset — no backend |
| Provider "Zenith" / "AWS" + logo | env → `connection.provider` `overview/page.tsx:102-106` (labels "Sandbox · simulated", "AWS Preview · plan and export") | PARTIAL — must keep "simulated"/"Preview" honesty (sandbox projects cannot say "Zenith") | `projects.hostingLabel(env, connection) → { provider, label, simulated }` |
| "5 services" | `workingManifest.services.length` (+resources? design counts 5 for web/api/worker/pg/redis → services + resources) | EXISTS (derive) | — |
| "$65/mo" | `ProjectRow.workingUsd` / `deployedUsd` `overview/page.tsx:144-150` via `diffManifests(..., environmentPricer(e))` | EXISTS — choose **deployed** for Online, working for Empty; must keep "est." wording (LIMITATIONS §cost) | — |
| Search projects + `/` shortcut | `filterProjects` `rows.ts:106` | EXISTS (add key handler) | — |
| Grid / list toggle | none | MISSING (client state only; list = today's ledger compacted) | — (localStorage pref) |
| New project | link `/onboarding?step=3` `project-grid.tsx:47` | PARTIAL — retarget to `/projects/new` | — |
| "Add your first service →" | none | PARTIAL — route owned by first-service group | — |
| Recent deployments rows | server has all `data.deployments` (`overview/page.tsx:79`); `Deployment.changeSummary`, `status`, `environmentId`, `revisionId`, `endedAt` (`types.ts:406-436`); `boot.deployments` = newest per env only (`api/bootstrap/route.ts:153-159`) | PARTIAL — derive top-N workspace deployments server-side in page; no API needed | `deployments.recent(workspaceId, limit=5) → {id, projectSlug, projectName, summary, envName, envClass, revisionNumber, status, at}` (pure server helper next to `rows.ts`) |
| Row status icon | `Deployment.status` | EXISTS | — |
| "Rev. 2" | `revisions.get(dep.revisionId).number` (`types.ts:343-347`) | EXISTS | — |
| Row → deployment | `/p/[slug]/deploys` (`deployment-detail.tsx`) | EXISTS | — |
| Live refresh | `overview/live-refresh.tsx` | EXISTS | — |
| Dropped from today: working vs deployed totals, findings, pending-change counts, per-env budget meters, "Recent activity" | `overview/page.tsx:183-272` | — | Move totals to /usage; findings → project Overview; activity → Audit log |

### 02 First sign-in  (states: 1)
- Reference: screens/02-first-sign-in.*
- Purpose: "A new workspace begins with a single action."
- Target route: `/overview` empty state (0 projects). Implies a workspace "My workspace" already exists at first sign-in.
- Layout: top bar (tabs, no Ask Gimbal), centered illustration, H1 "Create your first project", body, primary **New project** (with focus ring = tour target), link "→ Explore sample projects"; dark **tour popover** anchored to the button: Gimbal mark "Workspace · 1 of 4", title "Start your first project", body, ×, "Skip tour", primary "Show me around".
- Phone: same stacked; tour popover drops below the button, full-width.
- Existing code: empty branches `overview/page.tsx:53-70` (no workspace → `/onboarding`) and `:214-227` (no projects → `/onboarding?step=3`); `src/app/onboarding/**` + `src/components/screens/onboarding-flow.tsx` (4-step wizard: workspace, provider, system, guide); guide progress `src/components/guide/progress.ts:47-58` (4 milestones — matches "1 of 4").

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Workspace exists on first sign-in ("My workspace") | `POST /api/workspace` `api/workspace/route.ts:25-90` creates on demand from onboarding step 1 (`onboarding/step-workspace.tsx`); `/api/me` `hasWorkspace` `api/me/route.ts:27` | PARTIAL — no auto-create; demo mode blocks 2nd workspace (`route.ts:34`) | `workspace.ensureDefault() → { workspace }` (server, on first admitted sign-in; name "My workspace") |
| "Create your first project" / New project | `project.create` (see 03) | EXISTS (via 03) | — |
| Explore sample projects | blueprints `src/lib/blueprints` (onboarding `page.tsx:14-27`, `project.applyBlueprint` `actions/defs/project.ts:171`) | PARTIAL — no gallery page outside onboarding | route `/projects/new?from=sample` reusing `StepSystem` blueprint cards — no stub |
| Tour popover "Workspace · 1 of 4" | `guideProgress().complete` 4 booleans `progress.ts:54`; guide UI `components/guide/workspace-guide.tsx`; draft persisted in localStorage (`onboarding-flow.tsx:74`) | PARTIAL — no coachmark component, no "tour dismissed" persistence | `tour.state() / tour.dismiss()` client-only (localStorage key per user+workspace, like `guideStorageKey`) |
| Skip tour / Show me around | none | MISSING | same as above |

### 03 New project  (states: 1)
- Reference: screens/03-new-project.*
- Purpose: "Choose a project name before adding services."
- Target route: `/projects/new` (new; focused flow — top bar has no tabs, shows **Share**). Reached from 01/02 New project. Cancel → `/overview`; Create → `/p/[slug]` (empty Canvas) or first-service flow (04).
- Layout: centered column 480px: folder-plus icon tile, H1, body, label "Project name", input (orange focus), chip "Suggest a name", footer Cancel (outlined) ← → Create project (disabled until valid, + icon).
- Phone: same column full-width.
- Existing code: onboarding step 3 `src/components/screens/onboarding/step-system.tsx:252` runs `project.create`; that wizard forces provider choice first (`onboarding-flow.tsx:61-64`).

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Project name input + validation | `project.create` input schema `actions/defs/project.ts:~95-103` (`name`, `slug?`, `withEnvironment?`, `connectionId?`), `requiredRole: "editor"` `:110` | EXISTS | — |
| Create project | `executeAction("project.create", …)` `src/lib/client/api.ts:59` → `/api/actions/[actionId]`; returns `{ projectId, slug, environmentId }` `project.ts:150` | PARTIAL — today it also creates an environment on the default connection unless `withEnvironment:false`; the design defers hosting choice to "first service" | — (call with `withEnvironment:false`, env created in 04) |
| Slug preview / conflict | `newProject()` slugging inside action plan (`project.ts:113`) | EXISTS (plan returns "URL slug: /p/…") | — |
| Suggest a name | none | MISSING | `projects.suggestName() → { name }` (client-side word list is enough; no server) |
| Disabled state for viewers | `roleReaches(boot.role, "editor")` `roles.ts:27` | EXISTS | — |
| Share (top bar) | project does not exist yet | — | Hide on this route (see Open questions) |
| Cancel | router back / `/overview` | EXISTS | — |

### 06 Workspace settings → **Usage** tab  (states: 1)
- Reference: screens/06-workspace-settings.*
- Purpose: "Check hosting estimates and manage workspace preferences." (the frame is the Usage tab)
- Target route: `/usage` (new). Reached by Usage tab. Leaves: Billing → `/usage/billing` (42 s1); row → `/usage/billing/[projectSlug]` (42 s2).
- Layout: H1 "Usage" ← → outlined "Billing" (wallet icon). "Estimated monthly cost" label, big `$101`. Full-width stacked bar (one segment per project, project colour: orange, grey, light-grey). Table: Project (colour dot + name) / Hosting (logo + provider) / Services ("5 services", "2 hosted services", "No services") / Monthly estimate ($65, $0/mo) / chevron. Footnote "Orbit's external PostgreSQL database is billed separately."
- Phone: bar + 2-column rows (name + "Zenith · 5 services" sub-line, amount); tabs under top bar.
- Existing code: totals in `overview/page.tsx:158-159` (`workspaceWorking`, `workspaceDeployed`, simulated share `:198-203`, flat-fallback chip `:205-209`).

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Estimated monthly cost total | `workspaceDeployed` / `workspaceWorking` `overview/page.tsx:158-159` | EXISTS (extract the derivation into a shared server module) | `usage.workspaceEstimate(workspaceId) → { totalUsd, simulatedUsd, fallbackLabels[], projects: ProjectCostRow[] }` — a refactor of overview L93-159, not new backend |
| Stacked bar by project | same rows | EXISTS (derive) | — |
| Project row hosting | connection provider per env (`overview/page.tsx:102-106`); `providerName()` `src/lib/cost/estimate.ts:81` | EXISTS | — |
| "5 services" / "2 hosted services" | manifest counts; "hosted services" (Product B apps) — `src/lib/hosted/**` per-app, usage per workspace `usageSummary()` `src/lib/hosted/usage/index.ts:149` | PARTIAL — Product B apps are not projects; cannot be summed into a project row without a mapping | decide (Open questions) |
| Monthly estimate per project | `ProjectRow.deployedUsd` (`page.tsx:150`) | EXISTS — label must say estimate | — |
| "$0/mo" for empty | same | EXISTS | — |
| Footnote "external … billed separately" | `Resource.lifecycle` referenced resources add nothing to estimate (LIMITATIONS L161) | PARTIAL — derive from referenced resources | `usage.externalNotes(project) → string[]` (pure) |
| Simulated / flat-fallback disclosure | `SimulatedChip`, `FLAT_FALLBACK_LABEL` `src/components/cost/cost-provenance.tsx` | EXISTS — design omits; must keep (hard rule) | — |
| Billing button | — | EXISTS (link) | — |

### 42 Usage & billing  (states: 2)
- Reference: screens/42-usage-and-billing-state{1,2}.*
- Purpose: "Check project costs, manage payment methods and set a monthly limit."
- Target route: s1 `/usage/billing`; s2 `/usage/billing/[projectSlug]` (or `?project=`). From 06 Billing / rows. s1 "← Usage", "Audit log" → `/workspace/audit?category=billing`. s2 "Back", "All costs" → s1, "Done" → `/usage`.
- States: state1 = billing overview; state2 = one project's cost breakdown.
- Layout s1: back link, H1, crumb "Kepler Labs / Pro plan". Summary card: Next payment `$101.00` + date chip "1 Jan 2027", "Pro subscription and usage" │ Payment method "Visa •••• 4242 / Expires 06/29" + "Replace card". Two columns: left "Monthly estimates — By project" list (branch icon, name, "Zenith · Production", $/mo, chevron; empty project shows +); footnote "AWS bills Orbit's external Postgres separately. Draft changes are excluded until deployed." Right: "Spending alerts" row ($125, "Email at 80% of $125", On, chevron); "Receipts" rows (doc icon, month, Paid, amount, chevron); link "Preview failed payment".
- Layout s2: 560px column: Back, H1 project, crumb "Production · Zenith / us-east-1"; card "Monthly estimate $65/mo": Provider, Services summary, per-service lines (Website $12, API $24, Background jobs $5, Postgres $18, Redis $6); card "Draft changes: No changes waiting for deployment."; footer All costs / Done.
- Phone: single column; summary card stacks; alerts and receipts below estimates.
- Existing code: `src/app/(product)/p/[slug]/settings/billing.tsx` (plan/tier card + package table, reads `/api/platform/v1/billing`), `src/lib/billing/service.ts:94 billingView()`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Plan name "Pro plan" | `GET /api/platform/v1/billing` `api/platform/v1/billing/route.ts:16-20` → `plan.name` (Explore/Builder/Team/Enterprise, `src/lib/billing/plans.ts:139-199`); `{mode:"disabled"}` when `ZENITH_BILLING` unset | PARTIAL — plan names differ ("Pro" is a *managedTier*), and disabled mode is the default | — (render `plan.name`; disabled → "Billing is not enabled on this installation") |
| Next payment amount + date | `invoices[]` (`subtotalCents`, `dueAt`, `status`) `service.ts:71-90`; no forecast of the *next* invoice | PARTIAL | `billing.nextPayment(workspaceId) → { amountCents, dueAt, basis: "invoice"\|"forecast", provisional }` — server; forecast from `aggregateUsage` + `priceInvoice` (`src/lib/billing/invoice.ts:60`) |
| "Pro subscription and usage" | invoice lines (`base` + meters) `store.ts:65-73` | PARTIAL | covered by `billing.nextPayment` |
| Payment method (brand, last4, expiry) | none — Stripe is test-mode invoicing only (`src/lib/billing/stripe.ts:35`, `provider.ts:28`), no customer PM read | MISSING | `billing.paymentMethod() → { brand, last4, expMonth, expYear } \| null` |
| Replace card | none | MISSING | `billing.replaceCard() → { checkoutUrl }` (Stripe setup session; disabled with reason until live charging) |
| Monthly estimates by project | same as 06 | EXISTS (shared `usage.workspaceEstimate`) | — |
| "Zenith · Production" sub-line | env class/name + provider | EXISTS | — |
| Spending alert ($125, 80%, email, On) | per-env budget `policies.budgetUsdMonthly` (`types.ts:166`) via `env.setBudget` `actions/defs/env.ts:345` (admin); alert rule `budget_exceeded` (LIMITATIONS L179) per environment; email channel needs SMTP (L181); hosted-app envelope is an operator env var with 50/75/90% thresholds `hosted/usage/index.ts:84,214-224` | PARTIAL — no workspace-level limit, no user-set threshold %, alert is per environment & on exceed (not 80%) | `billing.spendingAlert.get() / .set({ limitUsd, thresholdPct, channel: "email", enabled }) → SpendingAlert` |
| Receipts list | `billingView().invoices` (period, status, subtotal, paidAt) `service.ts:103` | EXISTS (managed mode only) | — |
| Receipt detail / PDF | `GET /api/admin/billing/invoices` is operator-only `api/admin/billing/invoices/route.ts` | PARTIAL | `billing.invoice(id) → { lines[], subtotalCents, status, hostedInvoiceUrl? }` (member-readable) |
| "Preview failed payment" | standing `past_due`/`suspended` exists (`store.ts:30`, `SUSPENSION_MEANING` `service.ts:92`) | PARTIAL — design-review affordance, not a product control | drop; render the real past-due banner from `account.status` |
| s2 Provider / region | env connection + `env.region` / `env.target` (`types.ts:317-340`) | EXISTS | — |
| s2 per-service lines | `estimateManifestCost().perNode` `src/lib/cost/estimate.ts:43-49,137`; `ChangesetCost.deployedPerNodeMonthlyUsd` `types.ts:496` | EXISTS — plus `sharedUsd` (network/LB) must be its own line | — |
| s2 Draft changes | `pendingChangeCount(changeset)` `src/components/cost/running-cost-model.ts`; diff `diffManifests` (overview L112) | EXISTS | — |
| s2 "Done"/"All costs" | nav | EXISTS | — |

### 30 Team & access  (states: 1)
- Reference: screens/30-team-and-access.*
- Purpose: "See who can work on each project and which invitations are pending."
- Target route: `/workspace/team` (Settings sub-page). From Settings index. Leaves: "← Settings", "Audit log" → 44, "Approvals" → 43, "Invite teammates" → 31 sheet, row → 32 sheet.
- Layout: back link; H1 "Team & access" + meta "Workspace · 4 members · 1 pending"; right: ghost "Audit log", outlined "Approvals", primary "Invite teammates". Filters: search "Find a teammate", select "All projects". Table: Member (initials avatar, name, "You", email) / Role / Projects / Production / Last active / chevron. Section "Pending invitations — Access starts when they accept": same columns, Production cell = amber "Pending" chip.
- Phone: Approvals + Invite buttons; rows become cards (name, role right-aligned, email, "All projects · Can approve"); pending section header "No access yet".
- Existing code: `src/components/workspace/workspace-sharing.tsx` (members list `:161`, pending invites `:99,174-190`, role change, remove, transfer ownership, leave, renew/revoke invite, copy link), `workspace-access-page.tsx` (workspace list + API keys card), `src/lib/server/workspace-sharing.ts`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Members list (name, email) | `GET /api/workspace/sharing` `api/workspace/sharing/route.ts:5` → `sharingDetails()` `lib/server/workspace-sharing.ts:58-69` `{members, invites, role, isOwner, canManageMembers, canManageAdmins}` | EXISTS | — |
| "You" tag | `boot.user.id === member.id` | EXISTS | — |
| Role Owner/Admin/Developer/Viewer | `Member.role` (`types.ts:221`) + `workspace.ownerId` (`sharing.ts:61`) | PARTIAL — label map editor→Developer, owner computed | `roles.label(member, ownerId)` pure (in `roles.ts`) |
| Projects column ("All projects" / "Atlas") | none — membership is workspace-wide (`docs/workspace-sharing.md` "Workspace membership covers that workspace's projects") | MISSING | `access.projectGrants(workspaceId) → { memberId, projectIds: "all"\|string[] }[]` |
| Production column (Can approve / Needs approval / View only) | derivable: admin → `deploy.approve` `requiredRole:"admin"` (`actions/defs/deploy.ts:320-324`); editor + prod env `approvalRequired` → "Needs approval"; viewer → "View only" | PARTIAL — derived from role + env policy, not stored per member | `access.productionLabel(member, envs)` pure; real per-member grant → see 31/32 |
| Last active | none (members have no timestamp; `/api/account/sessions` is self only) | MISSING | `members.lastActive(workspaceId) → Record<memberId, iso>` (could derive from latest audit event by `actor.id`) |
| Find a teammate | client filter | EXISTS (client) | — |
| All projects filter | needs project grants | MISSING | uses `access.projectGrants` |
| Meta counts "4 members · 1 pending" | `members.length`, `invites` filtered `sharing.tsx:99` | EXISTS | — |
| Pending invitations rows | `Invite` (`types.ts:229-243`: email, role, createdAt, expiresAt) admins only | EXISTS — no name (design "Noah Kim"); no project | invite `name?` + project — covered by `access.invite` |
| Row → Manage access sheet | — | EXISTS (nav) | — |
| Ownership transfer / Leave workspace / Remove member | `POST /api/workspace/ownership`, `/leave`, `DELETE /api/workspace/members/:id` (`api/workspace/members/[id]/route.ts:16`) | EXISTS — not in design; keep in 32 sheet footer ("Remove from workspace", owner-only "Make owner") | — |
| Renew / revoke / copy invite link | `/api/workspace/invites/:id/resend`, `DELETE /invites/:id` (`sharing.tsx:185-188`) | EXISTS — design shows none; put in pending-row sheet | — |
| Workspace API keys card | `workspace-api-keys.tsx` | EXISTS — move to Settings → API keys | — |

### 31 Invite teammates  (states: 1)
- Reference: screens/31-invite-teammates.*
- Purpose: "Choose who to invite and what they can do before sending."
- Target route: right sheet over 30: `/workspace/team?invite=1`. Close/Cancel → 30.
- Layout: sheet header ×; "Email addresses" combobox (person icon, chevron) + "Suggested" chips (+ Jules Park, + Imani Ali); "Project" segmented (Atlas / Orbit / Meridian); "Role" segmented (Viewer / Developer / Admin) + role description "Can deploy to Preview and Staging. Production changes need approval."; "Deployment access" rows Preview / Staging / Production with label (Can deploy / Needs approval) + toggle; info box (shield) "Production — Needs approval / Access starts when they accept the invitation."; footer Cancel / Send invitation (disabled until an email chosen).
- Phone: full-screen sheet, same order.
- Existing code: `InviteForm` `workspace-sharing.tsx:221-234` (email + role select, roles `WORKSPACE_ROLES` `:30-34`, admin option owner-only).

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Email addresses (multi) | `POST /api/workspace/invites` single `{email, role, workspaceId}` `api/workspace/invites/route.ts:6,13-20` | PARTIAL — one email per call; loop client-side | — |
| Suggested people | none (no directory/contacts) | MISSING | `access.suggestions(workspaceId, projectId?) → {name,email}[]` (honest source: members of the workspace not on this project) |
| Project segmented | none | MISSING | part of `access.invite` |
| Role Viewer/Developer/Admin | `role: admin\|editor\|viewer`; admin only offered by owner (`sharing.tsx`, docs) | EXISTS (label map) | — |
| Role description | `WORKSPACE_ROLES[].description` `sharing.tsx:30-34` | EXISTS (rewrite copy) | — |
| Deployment access per env toggles | env policy `approvalRequired` per environment (`types.ts:165`), edited by `env.updatePolicies` (admin) `actions/defs/env.ts:289`; no per-person grant | MISSING | `access.invite({ workspaceId, emails[], role, projectIds\|"all", envAccess: Record<envClass,"deploy"\|"approval"\|"none"> }) → { invites[], inviteUrls[] }` |
| Send invitation | `POST /api/workspace/invites` returns `inviteUrl` — **no email is sent** | PARTIAL | after send, show the copy-link step (existing `copy()` `sharing.tsx:82`) — label "Copy invitation link" |
| "Access starts when they accept" | `Invite.acceptedAt`; accept `POST /api/workspace/invites/:id/accept` | EXISTS | — |

### 32 Manage access  (states: 1)
- Reference: screens/32-manage-access.*
- Purpose: "Set environment permissions and review changes to Production."
- Target route: right sheet over 30: `/workspace/team?member=<id>`. Header link "Approvals" → 43; Done → 30.
- Layout: header "Manage access" + "Approvals" + ×; member card (initials, name, email); row "Atlas — Developer · Needs approval"; Role segmented; description; Deployment access toggles (Preview/Staging/Production); "Preview as Maya — Review the slow API in Production" row (eye icon, chevron); Gimbal note "Gimbal follows the same permissions."; destructive link "Remove project access"; footer Done.
- Phone: full-screen sheet.
- Existing code: role change confirm dialog in `workspace-sharing.tsx` (`Confirmation` union `:36-40`, `confirm()` `:105-120`).

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Member header | `Member` | EXISTS | — |
| Project + role summary row | project grants missing | MISSING | `access.projectGrants` |
| Role segmented | `PATCH /api/workspace/members/:id {role}` `api/workspace/members/[id]/route.ts:8-14` (admin; owner for admin role) | EXISTS (workspace-wide role) | — |
| Deployment access toggles | none per member | MISSING | `access.setEnvAccess({ memberId, projectId, envClass, mode: "deploy"\|"approval"\|"none" }) → Grant` |
| Preview as <member> | none (no impersonation / permission simulation) | MISSING | `access.simulate({ memberId, projectId, envId }) → { actions: { actionId, allowed, reason }[] }` — can be built on `roleShortfall` `roles.ts:41` + env policy, read-only |
| "Gimbal follows the same permissions" | true: executor refuses Navigator steps that outrank the person (LIMITATIONS L140; `NavigatorStep.requiredRole` `types.ts:748-753`) | EXISTS (copy only) | — |
| Remove project access | only workspace removal `DELETE /api/workspace/members/:id` | PARTIAL | `access.revokeProject({ memberId, projectId })`; until then show "Remove from workspace" |
| Done | close | EXISTS | — |

### 43 Production approvals  (states: 2)
- Reference: screens/43-production-approvals-state{1,2}.*
- Purpose: "Review who can make changes and decide which requests may go live."
- Target route: s1 `/workspace/approvals`; s2 `/workspace/approvals/request?draft=…` (or `/p/[slug]/draft/request` — the requester's view, reached from Review changes when the env needs approval). s1 "← Team & access", "Audit log"; "Manage team" → 30; "Edit access" → 32; "Preview as Maya" → 32 preview. s2 "Back", "Audit log", Cancel, Request approval.
- States: state1 = approver's list (empty "No deployment requests") + who-can-deploy roster + test-access card; state2 = requester's "Request approval" summary.
- Layout s1: H1 + "Owners and admins can approve a deployment. Approval applies to one draft." Left column: "Requests" (doc icon) list / empty state; card "Test deployment access" (Preview as Maya primary, Edit access). Gimbal note. Right column: "Who can deploy" + "Manage team" link; rows (avatar, name, projects, role, Can approve / Needs approval / View only, chevron); footnote on defaults.
- Layout s2: 560px: H1 "Request approval", sub; card: project (branch icon) + "Draft" chip, "Production / Maya Rao", change title "Add object storage" + "Connect to the API", Current release "Revision 2", Hosting "Zenith", Region "us-east-1", Monthly estimate "$65/mo → $71/mo"; footer Cancel / Request approval; note "Changing the draft or the requester's access requires a new review."
- Phone: single column; roster below requests.
- Existing code: approve flow on Deploys page (`src/app/(product)/p/[slug]/deploys/deployment-detail.tsx`, action `deploy.approve`), agent approvals `/integrations` (`integration-control.tsx`, `docs/AGENT-CONTROL.md` L12).

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Requests list | deployments with `status: "awaiting_approval"` (`types.ts:363`); only per-env `GET /api/environments/[id]/deployments?status=awaiting_approval` `api/environments/[id]/deployments/route.ts:7-10,38` | PARTIAL — no workspace-wide query | `approvals.list(workspaceId, { status: "pending" }) → { deploymentId, projectSlug, envName, requester: Actor, summary, costDeltaUsd, projectedUsd, revisionNumber, createdAt }[]` (+ agent-control proposals as a second source) |
| Approve / Reject | `deploy.approve` (`deploy.ts:320`, `requiredRole:"admin"`, separation of duties `approvalSeparation` `src/lib/bridge/guards.ts:76-93`, self-approve only sole admin) / `deploy.cancel` (`deploy.ts:388`, editor) | EXISTS (actions) — design s1 shows only the empty state; row actions needed | — |
| "Approval applies to one draft" | approval binds digest (workflow `approveWorkflowDeployment(planDigest, semanticsDigest)` `deploy.ts:373`) | EXISTS | — |
| Who can deploy roster | members + roles (as 30) | PARTIAL (same as 30 Production column) | `access.productionLabel` |
| Test deployment access / Preview as | none | MISSING | `access.simulate` |
| Edit access → 32 | nav | EXISTS | — |
| s2 Request approval (submit) | `deploy.apply` (`deploy.ts:190`, editor) on an env with `approvalRequired` creates an `awaiting_approval` deployment (`deploy.ts:280-288`) | PARTIAL — same backend, different framing ("request" = start deploy that waits) | — (call `deploy.apply`; confirm copy "Waits for an owner or admin") |
| s2 Draft summary (title, sub) | working manifest vs deployed `diffManifests` → `ChangeItem.explanation` (`types.ts:470-482`) | EXISTS | Draft title generation lives with Draft group |
| Current release "Revision 2" | `env.deployedRevisionId` → `Revision.number` | EXISTS | — |
| Hosting / Region | connection provider, `env.region` | EXISTS | — |
| $65/mo → $71/mo | `Changeset.cost.currentMonthlyUsd` → `projectedMonthlyUsd` (`types.ts:488,503`) | EXISTS | — |
| "Draft" chip, requester "Maya Rao" | actor = current user | EXISTS | — |
| "Changing the draft … requires a new review" | digest binding; `deploy.approve` refuses if not `awaiting_approval` (`deploy.ts:354`) | EXISTS (behaviour) | — |
| Plan entitlement (Explore: approvals "preview") | `PLANS.explore.entitlements.approvals` `plans.ts:144` | EXISTS — show plan gate when billing managed | — |

### 44 Audit log  (states: 2)
- Reference: screens/44-audit-log-state{1,2}.*
- Purpose: "Trace an action to the person, service and release it affected."
- Target route: s1 `/workspace/audit`; s2 `/workspace/audit/[eventId]`. From 30/42/43 "Audit log". s2 "View deployment" → `/p/[slug]/deploys/[id]`.
- States: state1 = list; state2 = one event's detail.
- Layout s1: back "Settings"; H1; crumb "Kepler Labs / Workspace activity · UTC"; search combobox "Search activity", "Filters" button, "× Clear filters". Table: Activity (category icon, title, sub "Revision 2 / api") / Project (name + env) / Person / Time ("Today 09:41") / Result chip (Succeeded green, Updated grey, Failed red, Accepted, Removed, Paid) / chevron.
- Layout s2: 560px: back "Audit log", event id "ZN-1084" mono right; H1 title; "15 Dec 2026 · 09:41 UTC"; card: project + Result chip; Performed by / Environment / Category; "What changed" "Revision 2 / api"; Before / After tiles ("1 instance · $49/mo" → "3 instances · $65/mo"); collapsible "Event details"; footer Close / View deployment.
- Phone: rows become cards ("Deployment finished / Atlas · Arnav B. / Today 09:41 · Production", chip right).
- Existing code: project trail `src/app/(product)/p/[slug]/activity/{page,rows,columns,event-cell,activity-detail,activity-filters-bar}.tsx` (filters actor/result/env/date, CSV export, day grouping) — lift into a shared `AuditTable` with a workspace scope.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Workspace-wide events | `readAuditPageAsync({ workspaceId, limit })` used by `overview/page.tsx:166-168`; filter type `AuditFilter` `src/lib/db/types.ts:89-104`; only HTTP route is per project `api/projects/[id]/audit/route.ts:61-110` | PARTIAL — store supports it, no route | `audit.list({ workspaceId, cursor, limit, projectId?, envId?, actorType?, actionPrefix?, result?, from?, to?, q? }) → { events, nextCursor, total, totalIsExact }` (`GET /api/workspace/audit`, clone of project route) |
| Activity title ("Deployment finished") | `AuditEvent.actionId` + `summary` (`types.ts:457-470`) | PARTIAL — titles must be mapped from actionId | `audit.describe(event) → { title, category, subject, resultLabel, icon }` pure map (deploy.*→Deploys, workspace.*→Access, secret.*→Secrets…) |
| Sub-line "Revision 2 / api" | `input` redacted snapshot (`src/lib/audit/redact.ts`); project trail's "what object" logic `activity/rows.ts` | PARTIAL | inside `audit.describe` |
| Project + environment | `projectId`, `environmentId` | EXISTS | — |
| Person | `actor.name` (`user`/`navigator`/`system`) | EXISTS — show "Gimbal" for navigator | — |
| Time + UTC | `ts` | EXISTS | — |
| Result chip | `result: ok\|error\|denied` | PARTIAL — "Updated/Accepted/Removed/Paid" are action-specific words | `audit.describe().resultLabel` |
| "Payment received" (billing events) | billing account events `listAccountEvents()` `src/lib/billing/store.ts:152` (`payment_received`), platform DB — not in product audit | PARTIAL | `audit.list` merges `billing.accountEvents` when managed |
| Access events (Access updated, Invitation accepted) | `workspace.${operation}` audit rows written by `mutateSharing` `src/lib/server/workspace-sharing.ts:201` | EXISTS | — |
| Search activity (free text) | none server-side (filters only) | MISSING | `q` param in `audit.list` |
| Filters / Clear filters | project route params actor/action/result/env/from/to; UI `activity-filters-bar.tsx:55` | EXISTS (reuse) | — |
| s2 event id "ZN-1084" | `AuditEvent.id` is a uuid | PARTIAL | `audit.shortId(event)` display-only (e.g. `ZN-` + base36 of seq) — or show first 8 chars mono; do not invent a sequence |
| s2 Before / After with cost | `input` snapshot only; no before/after or cost on the event | MISSING | `audit.get(id) → { event, change?: { before: {summary, monthlyUsd}, after: {…} }, links: { deploymentId? } }` (for deploy events: `Deployment.previousRevisionId`/`revisionId` + priced manifests) |
| Event details (raw) | `input`, `error` (redacted) | EXISTS | — |
| View deployment | deployment id is not on the AuditEvent; deploy actions return it in result | PARTIAL | covered by `audit.get().links` |
| Export (not in design) | CSV in `activity/page.tsx:110-190`; platform `api/platform/v1/audit/exports/route.ts` | EXISTS — keep as overflow action | — |

### Sheet — Share project (project header Share + invitation popover)
- Reference: sheets/project-sharing-header-and-invitations.webp ("Invite people during setup or from the project header.")
- Target: popover from **Share** in the project top bar (`/p/[slug]`), and inline in setup flows. Two widths (wide / narrow) × light/dark.
- Layout: header (user-plus icon) "Share project" ×; project name (cube icon); "Invite by email" + link "Who has access ›" (→ `/workspace/team?project=<slug>`); candidate list (initials, name, email, checkbox); "Project role" segmented **Viewer / Developer** (no Admin) + description "Can view services, logs and metrics. Cannot deploy."; Send invitation (disabled until a selection); divider; "Restricted link — Only people with access can open it." + "Copy link".
- Existing code: header Share button links to the *workspace* sharing page `product-chrome.tsx:379-381`.

| Element / control | Backing today | Status | Stub needed |
| --- | --- | --- | --- |
| Candidate people list | none | MISSING | `access.suggestions(workspaceId, projectId)` |
| Project role Viewer/Developer | workspace role only | PARTIAL | `access.invite({ projectIds:[id], role })` / `access.grantProject({ memberId, projectId, role })` for existing members |
| Send invitation | `POST /api/workspace/invites` (no email sent) | PARTIAL | as 31 |
| Who has access › | nav to 30 with project filter | PARTIAL (filter needs grants) | — |
| Copy link (restricted) | project URL `/p/[slug]`; access is enforced by membership (`requireWorkspace`) | EXISTS | — |

### Settings tab — index (not drawn; derived)
The design draws only Team & access / Approvals / Audit log. Today workspace-level settings are scattered: workspace rename + billing + members live inside **project** settings (`/p/[slug]/settings/page.tsx:39-47,108-135`), sharing + workspace API keys at `/workspace`, personal things at `/account`, agent grants/approvals at `/integrations`, connections inside project settings (`connections.tsx`, but `CloudConnection` is workspace-scoped `types.ts:245`), workspace MFA policy `GET/PUT /api/workspace/mfa`, retention destination `/api/workspace/retention-destination`, org policy `/api/platform/v1/workspace/policy`. Recommended `/workspace` index (list of rows, same row style as 42 right column):

| Row | Route | Backing |
| --- | --- | --- |
| General — name, owner, leave / transfer | `/workspace/general` | `workspace.rename` action (`actions/defs/workspace.ts:93`), `/api/workspace/ownership`, `/leave` |
| Team & access | `/workspace/team` | as 30 |
| Production approvals | `/workspace/approvals` | as 43 |
| Audit log | `/workspace/audit` | as 44 |
| Cloud accounts | `/workspace/cloud-accounts` (draft IA; other group) | `/api/connections` |
| API keys | `/workspace/api-keys` | `workspace-api-keys.tsx` (admin) |
| Agent integrations | existing `/integrations` | `integration-control.tsx` |
| Security (MFA requirement, retention archive) | `/workspace/security` | `/api/workspace/mfa`, `/api/workspace/retention-destination` |
| Autonomy (Gimbal default level) | in General | `workspace.setAutonomy` (`workspace.ts:34`) |
| Billing | link to `/usage/billing` | — |
Personal account (`/account`: profile, identities, sessions, MFA, API keys, delete) stays under the avatar menu, not under Settings.

## Shared components this group needs

| Component (proposed) | Used by | Exists today? | Notes / variants |
| --- | --- | --- | --- |
| `WorkspaceTopBar` (+ `WorkspaceTabs`, `AvatarMenu`) | all workspace pages; project bar (other group) shares left half | partial: `product-chrome.tsx`, `UserMenu` | variants: with tabs / without tabs (sub-page) / focused (Share only); phone: icon buttons or tabs row |
| `PageHeader` (back link, H1, crumb/meta, right actions) | 30, 42, 43, 44, 06 | `src/components/screens/page-heading.tsx` | back link optional; right-side ghost + outline + primary buttons; event-id slot (44 s2) |
| `NarrowDetailLayout` (560px column + footer actions) | 42 s2, 43 s2, 44 s2, 03 | no | footer: secondary left/right + primary |
| `DataRowTable` (header row + chevron rows → cards on phone) | 01 deployments, 06, 30, 44, 43 roster | `src/components/ui/table.tsx` (check fit) | rows collapse to 2-line cards at 390px |
| `KeyValueCard` (label ← → value rows, dividers, title + chip) | 42 s2, 43 s2, 44 s2 | `ui/card.tsx` | before/after tile pair variant |
| `ProjectCard` + `ServiceGraphThumbnail` | 01, project switcher, Canvas empty | no | Online/Empty/Failed; horizontal on phone |
| `ServiceMark` / `ProviderLogo` | 01, 06, 42, Canvas, add-service | no (sheet `brand-services-tools`) | shared with Canvas group |
| `RightSheet` (side panel desktop / full-screen phone) | 31, 32; Canvas panels | `ui/drawer.tsx` | header with extra action (32 "Approvals") |
| `SegmentedControl` (orange-tinted selected) | 31, 32, Share, 01 grid/list | `ui/segmented-control.tsx` | 2–3 options, full-width |
| `ToggleRow` (label, state word, switch) | 31, 32 | `ui/switch.tsx` | state word changes with value ("Can deploy"/"Needs approval") |
| `MemberIdentity` (initials avatar, name, "You", email) | 30, 31, 32, 43, Share | `role-chip.tsx` partial | sizes sm/md |
| `StatusChip` (dot + word, tones ok/neutral/err/warn) | 44, 42, 30 Pending, 43 Draft | `ui/chip.tsx`, `ui/status-dot.tsx` | |
| `GimbalNote` (∞ mark + one sentence) | 32, 43 | no | |
| `CostStackBar` | 06 | `ui/meter.tsx` (single) | n segments, legend dots match rows |
| `AuditTable` + `useAuditFeed(scope)` | 44, project activity (other group) | `p/[slug]/activity/*` | scope = workspace \| project |
| `CoachmarkPopover` (tour step "x of 4") | 02, later onboarding | no | dark surface both themes |
| `EmptyHero` (illustration + H1 + body + primary + link) | 02, 01 empty card variant | `ui/empty-state.tsx` | |

## Stub list

| Stub | Signature | Used by | Nearest real backend | Honest UI label while stub |
| --- | --- | --- | --- | --- |
| `projects.status` | `(row: ProjectRow) → "online"\|"empty"\|"deploying"\|"failed"\|"needs_approval"\|"not_deployed"` | 01 | `overview/rows.ts:65 envStatus` | n/a (pure; implement for real) |
| `deployments.recent` | `(workspaceId, limit) → RecentDeployment[]` | 01 | `overview/page.tsx:79` store read | n/a (implement) |
| `usage.workspaceEstimate` | `(workspaceId) → { totalUsd, simulatedUsd, fallbackLabels, projects[] }` | 01, 06, 42 | `overview/page.tsx:93-159` | "Estimated monthly cost" + Simulated / flat-rate chips |
| `usage.externalNotes` | `(project) → string[]` | 06, 42 | referenced resources in manifest | n/a |
| `workspace.ensureDefault` | `() → { workspace }` | 02 | `POST /api/workspace` `api/workspace/route.ts:25` | n/a — until built, 02 empty state shows "Name your workspace" step |
| `tour.state/dismiss` | `() → { step, total:4, dismissed }` / `() → void` | 02 | `guide/progress.ts:47` | n/a (client) |
| `projects.suggestName` | `() → { name }` | 03 | none | n/a (client word list) |
| `billing.nextPayment` | `(workspaceId) → { amountCents, dueAt, basis, provisional }` | 42 | `billing/service.ts:94 billingView`, `invoice.ts:60 priceInvoice` | "Estimate — charging is not live" (`PLAN_NOTICE` `plans.ts:47`) |
| `billing.paymentMethod` | `() → { brand, last4, expMonth, expYear } \| null` | 42 | `billing/stripe.ts` (test mode) | "No payment method — charging is not live on this installation" |
| `billing.replaceCard` | `() → { checkoutUrl }` | 42 | none | button disabled, reason "Payments are not enabled yet" |
| `billing.spendingAlert.get/set` | `({ limitUsd, thresholdPct, channel, enabled }) → SpendingAlert` | 42 | `env.setBudget` `env.ts:345`; alert `budget_exceeded`; hosted envelope `hosted/usage/index.ts:214` | "Per-environment budgets only" + link to environment budget; email needs SMTP |
| `billing.invoice` | `(id) → { lines, subtotalCents, status, hostedInvoiceUrl? }` | 42 | `store.ts:281 getInvoice` (admin route only) | "Receipt details unavailable" |
| `access.projectGrants` | `(workspaceId) → { memberId, projectIds: "all"\|string[] }[]` | 30, 32, Share | none (`Member` has no project list) | Projects column shows "All projects" for everyone, with tooltip "Access is workspace-wide today" |
| `access.productionLabel` | `(member, ownerId, envs) → "Can approve"\|"Needs approval"\|"Can deploy"\|"View only"` | 30, 43 | `deploy.ts:320` admin approve, env `approvalRequired` | n/a (pure, real) |
| `access.invite` | `({ workspaceId, emails[], role, projectIds, envAccess }) → { invites[], inviteUrls[] }` | 31, Share | `POST /api/workspace/invites` | Send works workspace-wide; project + env toggles disabled "Coming soon — access is workspace-wide"; after send: "Copy invitation link — Zenith does not email invitations" |
| `access.suggestions` | `(workspaceId, projectId?) → { name, email }[]` | 31, Share | members not on project (needs grants) | hide "Suggested" until grants exist |
| `access.setEnvAccess` | `({ memberId, projectId, envClass, mode }) → Grant` | 32 | env-level `env.updatePolicies` `env.ts:289` | toggles read-only, derived from role + env policy, note "Set per environment in environment settings" |
| `access.simulate` | `({ memberId, projectId, envId }) → { actions: { actionId, allowed, reason }[] }` | 32, 43 | `roleShortfall` `roles.ts:41`, `bootstrap.catalog` requiredRole | can be real (read-only computation); if not built hide "Preview as" |
| `access.revokeProject` | `({ memberId, projectId }) → void` | 32 | `DELETE /api/workspace/members/:id` | show "Remove from workspace" instead |
| `members.lastActive` | `(workspaceId) → Record<memberId, iso>` | 30 | latest audit event per `actor.id` | "—" with tooltip "Not tracked" |
| `roles.label` | `(member, ownerId) → "Owner"\|"Admin"\|"Developer"\|"Viewer"` | 30–32, 43, Share | `roles.ts` | n/a |
| `approvals.list` | `(workspaceId, { status }) → ApprovalRequest[]` | 43 | `api/environments/[id]/deployments?status=awaiting_approval`; agent proposals `/integrations` | n/a (real read over store) |
| `audit.list` | `GET /api/workspace/audit?…` → `{ events, nextCursor, total, totalIsExact }` | 44, 01 | `readAuditPageAsync({workspaceId})` `db/store.ts:203`; clone `api/projects/[id]/audit/route.ts` | n/a (real) |
| `audit.describe` | `(event) → { title, category, subject, resultLabel, icon }` | 44 | `activity/rows.ts` | n/a (pure) |
| `audit.get` | `(id) → { event, change?, links }` | 44 s2 | `Deployment.previousRevisionId`, cost estimate | Before/After block hidden when `change` absent |
| `audit.shortId` | `(event) → string` | 44 s2 | uuid | show truncated id, never a fabricated sequence |
| `gimbal.open({scope:"workspace"})` | client | top bar | Navigator (Gimbal group) | — |

## Suggested work split

| Worker | Owns (files/folders) | Screens | Size |
| --- | --- | --- | --- |
| W1 Shell | `src/components/shell/{product-chrome,navigation}.tsx` → new `workspace-top-bar.tsx`, `avatar-menu.tsx`; `src/app/(product)/layout.tsx` | Top bar, tabs, avatar menu, phone variants | M (coordinate with project-bar owner; one shared left half) |
| W2 Projects home | `src/app/(product)/overview/**`, new `src/components/workspace/{project-card,service-graph-thumbnail}.tsx`, `src/lib/workspace/{project-rows,recent-deployments,usage-estimate}.ts` (server derivations lifted out of overview page), `src/app/(product)/projects/new/**` | 01 (M), 02 (S, tour S), 03 (S) | L |
| W3 Usage & billing | `src/app/(product)/usage/**` (incl. `billing/`, `billing/[project]/`), `src/lib/billing/stubs.ts` (nextPayment, paymentMethod, spendingAlert, invoice), consumes W2's `usage-estimate.ts` | 06 (S), 42 s1 (M), 42 s2 (S) | M–L |
| W4 Team & access | `src/app/(product)/workspace/team/**`, `src/components/workspace/{workspace-sharing→team-table,invite-sheet,manage-access-sheet,share-project-popover}.tsx`, `src/lib/access/**` (roles.label, productionLabel, stubs for grants/simulate), `src/lib/domain/roles.ts` (labels only) | 30 (M), 31 (S), 32 (M), Share sheet (S) | L |
| W5 Approvals + Audit + Settings index | `src/app/(product)/workspace/{page.tsx,approvals,audit,general,api-keys,security}/**`, `src/app/api/workspace/{audit,approvals}/route.ts`, `src/components/audit/**` (lifted from `p/[slug]/activity/*`, project activity re-exports it) | 43 s1/s2 (M), 44 s1/s2 (M), Settings index (S) | L |

Dependency order: W1 and shared primitives (PageHeader, RightSheet, DataRowTable, StatusChip, MemberIdentity — owned by the design-system group) first; W2's `usage-estimate.ts` before W3 binds data (W3 can start on layout with a typed fixture-free loading state).

## Open questions / conflicts
1. **Simulated vs "Zenith" hosting.** Cards say "Zenith · $65/mo" and "Online"; most installations run on Sandbox (simulated) or AWS Preview (plan/export only). PRODUCT.md L25-27 / LIMITATIONS §cost require "Simulated" and "estimate" labels. → Keep the provider word honest ("Sandbox · simulated"), suffix every $ with "est." (design's `/mo` → `est. $65/mo`), and show `SimulatedChip`.
2. **Billing figures.** 42 presents "Next payment $101.00", "Visa •••• 4242", "Paid" receipts as real money; billing is disabled by default and charging is test-mode only (LIMITATIONS L36). Also `$101` on 06 is an *estimate* of infra cost, while the next payment is a *plan invoice* — design conflates them ("Pro subscription and usage" = $101 = sum of estimates). → Keep them separate: Usage = infrastructure estimate; Billing = plan + invoices from `billingView`; disabled mode shows a single explanatory card; never render a card/next payment that doesn't exist.
3. **Plan names.** Design "Pro plan"; catalog is Explore/Builder/Team/Enterprise (`plans.ts:139-199`), "pro" is only a managed tier. → Render `plan.name`.
4. **Per-person, per-environment deploy permission** (31/32 toggles) vs the current model (per-environment `approvalRequired` + workspace role; separation of duties on production `guards.ts:76`). Building per-member grants is a new authorization model touching `runAction`. → Recommend: ship toggles read-only (derived) now; decide separately whether to build grants. Orchestrator decision.
5. **Project-scoped membership** ("Projects: Atlas", Share project with Viewer/Developer, Remove project access). Today membership is workspace-wide (docs/workspace-sharing.md). → Same: stub + honest "workspace-wide" label; decide whether to build.
6. **Invitations are not emailed.** Design "Send invitation" implies email. → After send, show copy-link step; copy "Zenith doesn't email invitations — share this link".
7. **"Preview as Maya"** reads as impersonation. → Implement only as a read-only permission simulation (`access.simulate`), never a session switch.
8. **"Preview failed payment"** link on 42 is a design-review affordance. → Drop.
9. **Share on 03 (New project)** — there is no project to share yet. → Hide on `/projects/new`; Share appears once the project exists (setup flows may show the popover inline per the sheet subtitle).
10. **Apps (Product B) and Platform** have no tab in the new top bar; 06 mentions "2 hosted services" which are Product B apps. → Orchestrator decision: either list hosted apps as project-like rows on Projects/Usage (needs a mapping), or keep `/apps` and `/platform` reachable from the avatar menu / Settings index. Recommend the latter for now and show hosted-app spend as a separate "Hosted apps" row on Usage from `usageSummary()`.
11. **First sign-in auto-workspace.** Design assumes a "My workspace" exists; today onboarding step 1 asks for a name, and demo mode allows one workspace. → Add `workspace.ensureDefault` (server, idempotent) or keep a one-field "Name your workspace" step before 02.
12. **Recent activity removed from home.** Today the overview shows the audit feed; design moves it to Audit log (Settings). Fine, but non-admins: is the workspace audit log visible to viewers? Project route has no role gate. → Recommend viewer-readable, matching the project trail.
13. **Audit result words** (Updated/Accepted/Removed/Paid) are not stored; derived from actionId + result. `denied` has no design word → "Denied" (red).
