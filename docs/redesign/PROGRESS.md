# Zenith UI redesign — progress

The single place to see where the redesign stands. The plan and the rules are in [`PLAN.md`](PLAN.md).
Updated by the orchestrator at each integration; slice sessions keep `progress/<slice>.md`, folded in here.

## Takeover integration

- The source of truth is Figma page **New Update of Zenith Dashboard** (`0:1`). The other page is out of scope. The numbered inventory represents 67 groups and 107 design states; the separate Project Sharing reference is included in the workspace slice.
- The foundation, workspace and setup, project and release views, service panels, deployments and recovery, and guide/simulation/Gimbal were combined from their original save points. Missing services and actions are labeled as examples or unavailable; previews do not represent successful remote changes.
- Existing direct routes remain reachable until the replacement preserves their behavior. In particular, the original revisions route supports arbitrary snapshot comparison and staging, which Deploys does not replace.
- The saved-session table below is historical; it is not runtime coverage. Use targeted regression tests and `node --import tsx scripts/redesign/dashboard-smoke.ts` against a seeded local demo for responsive coverage. A captured screen is not a claim that all states pass.

## Status at a glance

> **Paused 16 Dec 2026, ~12:57 UTC.** The account's weekly usage reached 98% with thirteen sessions running, so
> every session was told to stop its workers, commit its working tree as a save point on its own branch
> (`wip(redesign): <id> save point`), and leave a hand-off note in `progress/<id>.md`. Save points may not
> typecheck. The limit resets at 17:00 UTC the same day; sessions resume only on the owner's say-so.
> S11 (legacy routes, tests, docs) was never launched.

Save points (all pushed; each branch carries its hand-off note in `progress/<id>.md`):

| Session | Branch | Save point | Files changed vs base | Lines added |
| --- | --- | --- | --- | --- |
| F | `claude/redesign-f-canvas` | `339eb1f` | 64 | 4997 |
| F | `claude/redesign-f-kit` | `5aefb99` | 49 | 1958 |
| F | `claude/redesign-f-shell` | `6601883` | 52 | 2824 |
| S1 | `claude/redesign-s1-workspace-home` | `eddf8fb` | 40 | 3187 |
| S2 | `claude/redesign-s2-team-access` | `ae9a423` | 38 | 4837 |
| S3 | `claude/redesign-s3-setup` | `f59952b` | 32 | 4454 |
| S4 | `claude/redesign-s4-plan-release` | `afe9ac9` | 37 | 5211 |
| S5 | `claude/redesign-s5-project-views` | `c2ebea9` | 30 | 4585 |
| S6 | `claude/redesign-s6-service-inspector` | `2444e74` | 35 | 1709 |
| S7 | `claude/redesign-s7-service-flows` | `421ddea` | 29 | 1487 |
| S8 | `claude/redesign-s8-deploys` | `5aaa353` | 35 | 4456 |
| S9 | `claude/redesign-s9-environments-recovery` | `2970b64` | 36 | 2598 |
| S10 | `claude/redesign-s10-guide-simulation-gimbal` | `c9d9358` | 41 | 2120 |

| Wave | What | Status |
| --- | --- | --- |
| Mapping | 67 screens mapped to routes, components and backend (six maps under `map/`) | done |
| 0a | Tokens + kit restyle · 19 new kit primitives · marks + view models · stub framework and ledger (126 stubs) · flow layouts + 25 scaffolded routes | built on the integration branch (`64d9e5c`); typechecks; unit-tested; visual pass pending (F-kit) |
| 0b | Three foundation sessions: **F-kit** (visual pass on tokens, kit, marks), **F-shell** (top bar, project bar and toolbar, navigation table), **F-canvas** (canvas, panel host, panel registry) | see Sessions |
| 1 | Eleven slice sessions (S1–S11) | see Sessions |
| 2 | Integration, redirects of replaced routes, full verification | not started |

Work is spread over separate cloud sessions so that no machine carries more than a lead and four workers, one
dev server and one browser (`PLAN.md` §7.6). The orchestrator session only plans, merges and verifies.

## Frontend ↔ backend, in numbers

Across the "Data & actions" tables in the six maps (screens plus shared chrome): about **410 elements are
backed today**, **220 partly** (the data exists but the shape or route differs) and **145 have no backend** and
are stubbed. Every stub is typed in `src/lib/stubs/` and listed in the ledger at the end of this file
(`npm run redesign:stubs` regenerates it).

## Screens

`E / P / M` = elements with an existing backend / partial / missing, from the screen's map section. Status:
`todo` → `built` → `verified` (compared to the reference in light and dark, at 1440 and 390, all states).

| # | Screen | States | Route | Slice | E / P / M | Map | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 01 | Projects | 1 | `/overview` | S1 | 9 / 5 / 3 | [workspace](map/workspace.md) | todo |
| 02 | First sign-in | 1 | `/overview (empty)` | S1 | 1 / 3 / 1 | [workspace](map/workspace.md) | todo |
| 03 | New project | 1 | `/projects/new` | S1 | 4 / 1 / 1 | [workspace](map/workspace.md) | todo |
| 04 | First service | 1 | `/p/[slug]/setup` | S3 | 5 / 2 / 1 | [setup-release](map/setup-release.md) | todo |
| 04b | Review first service | 1 | `/p/[slug]/setup/review` | S3 | 12 / 3 / 0 | [setup-release](map/setup-release.md) | todo |
| 04c | Deploy first service | 1 | `/p/[slug]/setup/deploy/[id]` | S3 | 5 / 0 / 0 | [setup-release](map/setup-release.md) | todo |
| 04d | First service live | 1 | `/p/[slug]/setup/deploy/[id]` | S3 | 3 / 1 / 0 | [setup-release](map/setup-release.md) | todo |
| 04e | First deployment stopped | 1 | `/p/[slug]/setup/deploy/[id]` | S3 | 4 / 0 / 0 | [setup-release](map/setup-release.md) | todo |
| 05 | Project workspace | 1 | `/p/[slug]` | W0 | 1 / 2 / 1 | [project-views](map/project-views.md) | todo |
| 06 | Workspace settings | 1 | `/usage` | S1 | 7 / 2 / 0 | [workspace](map/workspace.md) | todo |
| 07 | Overview | 1 | `/p/[slug]/overview` | S5 | 5 / 5 / 4 | [project-views](map/project-views.md) | todo |
| 08 | Deploys | 1 | `/p/[slug]/deploys` | S8 | 8 / 4 / 0 | [project-views](map/project-views.md) | todo |
| 09 | Logs | 1 | `/p/[slug]/logs` | S5 | 3 / 6 / 2 | [project-views](map/project-views.md) | todo |
| 10 | Metrics | 1 | `/p/[slug]/metrics` | S5 | 3 / 2 / 4 | [project-views](map/project-views.md) | todo |
| 11 | Service inspector | 1 | `?panel=service&tab=summary` | S6 | 10 / 6 / 1 | [canvas-panels](map/canvas-panels.md) | todo |
| 12 | Add service | 1 | `?panel=add-service` | S7 | 10 / 4 / 5 | [canvas-panels](map/canvas-panels.md) | todo |
| 13 | Service connections | 1 | `?panel=connection` | S6 | 5 / 3 / 1 | [canvas-panels](map/canvas-panels.md) | todo |
| 14 | Review changes | 1 | `?panel=review` | S7 | 13 / 4 / 0 | [canvas-panels](map/canvas-panels.md) | todo |
| 15 | Deployment in progress | 1 | `/p/[slug]/deploys/[id]` | S8 | 8 / 4 / 0 | [deploy-recovery](map/deploy-recovery.md) | todo |
| 15b | Deploy services | 1 | `/p/[slug]/deploys/[id]` | S8 | with 15 | [deploy-recovery](map/deploy-recovery.md) | todo |
| 15c | Verify health | 1 | `/p/[slug]/deploys/[id]` | S8 | with 15 | [deploy-recovery](map/deploy-recovery.md) | todo |
| 16 | Deployment result | 1 | `/p/[slug]/deploys/[id]` | S8 | 12 / 1 / 0 | [deploy-recovery](map/deploy-recovery.md) | todo |
| 16b | Deployment stopped | 1 | `/p/[slug]/deploys/[id]` | S8 | 7 / 2 / 1 | [deploy-recovery](map/deploy-recovery.md) | todo |
| 17 | Service configuration | 1 | `?panel=service&tab=configuration` | S6 | 3 / 7 / 3 | [canvas-panels](map/canvas-panels.md) | todo |
| 18 | Variables and secrets | 1 | `?panel=service&tab=variables` | S6 | 8 / 1 / 1 | [canvas-panels](map/canvas-panels.md) | todo |
| 19 | Resources and scaling | 1 | `?panel=service&tab=scaling` | S6 | 5 / 2 / 2 | [canvas-panels](map/canvas-panels.md) | todo |
| 20 | Service summary | 1 | `?panel=service&tab=summary` | S6 | with 11 | [canvas-panels](map/canvas-panels.md) | todo |
| 21 | Domains and networking | 1 | `?panel=domains` | S7 | 5 / 1 / 1 | [canvas-panels](map/canvas-panels.md) | todo |
| 22 | Connect a domain | 1 | `?panel=domains&view=connect` | S7 | 4 / 2 / 1 | [canvas-panels](map/canvas-panels.md) | todo |
| 23 | Domain status | 1 | `?panel=domains&view=status` | S7 | 5 / 2 / 1 | [canvas-panels](map/canvas-panels.md) | todo |
| 24 | Environment switcher | 1 | `environment pill popover` | W0 | 7 / 3 / 2 | [project-views](map/project-views.md) | todo |
| 25 | Create environment | 1 | `?panel=environment-create` | S9 | 7 / 3 / 4 | [project-views](map/project-views.md) | todo |
| 26 | Compare and promote | 1 | `?panel=environment-compare` | S9 | 5 / 3 / 2 | [project-views](map/project-views.md) | todo |
| 27 | Alerts and health | 1 | `/p/[slug]/overview/alerts` | S5 | 5 / 6 / 5 | [project-views](map/project-views.md) | todo |
| 28 | Incident details | 1 | `?panel=incident` | S9 | 4 / 1 / 3 | [deploy-recovery](map/deploy-recovery.md) | todo |
| 29 | Review recovery | 1 | `?panel=recovery` | S9 | 3 / 3 / 1 | [deploy-recovery](map/deploy-recovery.md) | todo |
| 30 | Team and access | 1 | `/workspace/team` | S2 | 9 / 2 / 3 | [workspace](map/workspace.md) | todo |
| 31 | Invite teammates | 1 | `/workspace/team (invite sheet)` | S2 | 2 / 2 / 3 | [workspace](map/workspace.md) | todo |
| 32 | Manage access | 1 | `/workspace/team (access sheet)` | S2 | 4 / 1 / 3 | [workspace](map/workspace.md) | todo |
| 33 | Connect GitHub | 1 | `/p/[slug]/setup/github` | S3 | 6 / 4 / 0 | [setup-release](map/setup-release.md) | todo |
| 34 | Cloud accounts | 1 | `/p/[slug]/cloud-accounts` | S3 | 8 / 2 / 0 | [setup-release](map/setup-release.md) | todo |
| 35a | Application manifest | 1 | `/p/[slug]/plan/manifest` | S4 | 4 / 2 / 2 | [setup-release](map/setup-release.md) | todo |
| 35b | Infrastructure plan | 1 | `/p/[slug]/plan` | S4 | 8 / 4 / 1 | [setup-release](map/setup-release.md) | todo |
| 36 | Build failed | 2 | `/p/[slug]/deploys/[id]` | S8 | 7 / 5 / 3 | [deploy-recovery](map/deploy-recovery.md) | todo |
| 37 | Service health | 2 | `?panel=service (failure state)` | S6 | 4 / 3 / 5 | [deploy-recovery](map/deploy-recovery.md) | todo |
| 38 | Restore a revision | 2 | `/p/[slug]/deploys/restore` | S8 | 9 / 2 / 2 | [deploy-recovery](map/deploy-recovery.md) | todo |
| 39 | Service setup | 2 | `?panel=service-setup` | S7 | 7 / 1 / 1 | [canvas-panels](map/canvas-panels.md) | todo |
| 40 | Health checks | 2 | `?panel=health-checks` | S7 | 1 / 3 / 9 | [canvas-panels](map/canvas-panels.md) | todo |
| 41 | Custom domains | 2 | `?panel=domains&view=custom` | S7 | 5 / 3 / 3 | [canvas-panels](map/canvas-panels.md) | todo |
| 42 | Usage and billing | 2 | `/usage/billing` | S1 | 7 / 6 / 2 | [workspace](map/workspace.md) | todo |
| 43 | Production approvals | 2 | `/workspace/approvals` | S2 | 10 / 3 / 1 | [workspace](map/workspace.md) | todo |
| 44 | Audit log | 2 | `/workspace/audit` | S2 | 7 / 6 / 2 | [workspace](map/workspace.md) | todo |
| 45 | Source activity | 2 | `/p/[slug]/deploys/source` | S8 | 0 / 1 / 5 | [deploy-recovery](map/deploy-recovery.md) | todo |
| 46 | Cloud connection health | 2 | `/workspace/cloud-accounts` | S3 | 6 / 3 / 0 | [setup-release](map/setup-release.md) | todo |
| 47 | Infrastructure drift | 2 | `/p/[slug]/plan/drift` | S4 | 5 / 2 / 2 | [setup-release](map/setup-release.md) | todo |
| 48 | Multi-service draft | 2 | `/p/[slug]/draft` | S4 | 7 / 5 / 0 | [setup-release](map/setup-release.md) | todo |
| 49 | Deployment readiness | 3 | `/p/[slug]/draft/readiness` | S4 | 11 / 4 / 1 | [setup-release](map/setup-release.md) | todo |
| 50 | Deployment details | 3 | `/p/[slug]/deploys/[id]?view=details` | S8 | 12 / 11 / 2 | [deploy-recovery](map/deploy-recovery.md) | todo |
| 51 | Backups | 3 | `?panel=backups` | S9 | 1 / 2 / 7 | [deploy-recovery](map/deploy-recovery.md) | todo |
| 52 | Restore to a copy | 3 | `?panel=backups&view=restore` | S9 | 0 / 1 / 7 | [deploy-recovery](map/deploy-recovery.md) | todo |
| 53 | Verify and reconnect | 4 | `?panel=backups&view=verify` | S9 | 6 / 6 / 2 | [deploy-recovery](map/deploy-recovery.md) | todo |
| 54 | Workspace tour | 3 | `/overview?tour=workspace` | S10 | 6 / 4 / 1 | [guided-sim-legacy](map/guided-sim-legacy.md) | todo |
| 55 | Project walkthrough | 4 | `tips on /projects/new, setup, canvas` | S10 | 5 / 1 / 4 | [guided-sim-legacy](map/guided-sim-legacy.md) | todo |
| 56 | Explain this screen | 3 | `explain mode (any screen)` | S10 | 1 / 0 / 4 | [guided-sim-legacy](map/guided-sim-legacy.md) | todo |
| 60 | Simulation setup | 4 | `?panel=simulate` | S10 | 11 / 5 / 4 | [guided-sim-legacy](map/guided-sim-legacy.md) | todo |
| 61 | Simulation Canvas | 4 | `?panel=simulate&view=running` | S10 | 2 / 1 / 1 | [guided-sim-legacy](map/guided-sim-legacy.md) | todo |
| 62 | Simulation results | 4 | `?panel=simulate&view=results` | S10 | 5 / 1 / 7 | [guided-sim-legacy](map/guided-sim-legacy.md) | todo |

Also tracked, not numbered in the design: workspace top bar and avatar menu (W0), project bar and toolbar (W0),
Share project sheet (S2), Settings index (S2), `gimbal` panel and Ask Gimbal entry points (S10), and the
re-skin of every existing route the design does not redraw (S11; list in `PLAN.md` §3a).

## Sessions

| Session | Brief | Branch | Scope | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| F-kit | `foundation/F-kit.md` | `claude/redesign-f-kit` | visual pass: tokens, kit, marks, gallery | running | |
| F-shell | `foundation/F-shell.md` | `claude/redesign-f-shell` | chrome: top bar, project bar/toolbar, navigation | running | |
| F-canvas | `foundation/F-canvas.md` | `claude/redesign-f-canvas` | 05 canvas, 24 popover hooks, panel host + registry | running | panel contract merged (`58610d1`); graph restyle, tools, thumbnail in progress |
| S1 workspace-home | `slices/S1-workspace-home.md` | `claude/redesign-s1-workspace-home` | 01 02 03 06 42 | running | |
| S2 team-access | `slices/S2-team-access.md` | `claude/redesign-s2-team-access` | 30 31 32 43 44 + Share, Settings index | running | |
| S3 setup | `slices/S3-setup.md` | `claude/redesign-s3-setup` | 04 04b 04c 04d 04e 33 34 46 | running | |
| S4 plan-release | `slices/S4-plan-release.md` | `claude/redesign-s4-plan-release` | 35a 35b 47 48 49 | running | |
| S5 project-views | `slices/S5-project-views.md` | `claude/redesign-s5-project-views` | 07 27 09 10 | running | |
| S6 service-inspector | `slices/S6-service-inspector.md` | `claude/redesign-s6-service-inspector` | 11 20 17 18 19 13 37 | running | |
| S7 service-flows | `slices/S7-service-flows.md` | `claude/redesign-s7-service-flows` | 12 39 14 21 22 23 41 40 | running | |
| S8 deploys | `slices/S8-deploys.md` | `claude/redesign-s8-deploys` | 08 15 15b 15c 16 16b 36 38 45 50 | running | |
| S9 environments-recovery | `slices/S9-environments-recovery.md` | `claude/redesign-s9-environments-recovery` | 25 26 28 29 51 52 53 | running | |
| S10 guide-simulation-gimbal | `slices/S10-guide-simulation-gimbal.md` | `claude/redesign-s10-guide-simulation-gimbal` | 54 55 56 60 61 62 + Gimbal | running | |
| S11 legacy-and-quality | `slices/S11-legacy-and-quality.md` | — | existing routes, tests, docs | waits for F-shell | |

## Where the design and the product disagree

Defaults are recorded as decisions D1–D16 in `PLAN.md` §2. The ones worth the owner's eye, because they change
what ships relative to the drawing:

| Topic | The design shows | What is built by default | Decision |
| --- | --- | --- | --- |
| Runtime numbers | Requests/s, p95, CPU, memory as real | Example data with an "Example data" label; the backend measures none of these | D2, D6 |
| "Slow" service state | A first-class status | "Degraded" from real health; "Slow" only with example latency | D6 |
| Prices | `$65/mo` | `$65/mo est.`; sandbox marked Simulated | D2 |
| Team permissions | Per-project membership, per-person "Can deploy" toggles | Shown read-only, derived from role and environment policy; editing is stubbed | D5 |
| Billing | Card on file, next payment, receipts | Real plan name and usage estimate; payment controls stubbed | D3 |
| Cloud accounts | Google Cloud and Azure connectable | Shown as Planned; AWS as Preview | D2 |
| Backups (51–53) | Backup, restore to a copy, switch over | Full flow built on stubs with honest "not available yet" results; `LIMITATIONS.md` says the product offers no restore | D3 |
| Selective promote (26), per-environment service sets (25) | Pick individual changes / services | Whole-revision promote, all services; the pickers are read-only | D3 |
| Custom domains | CNAME, wildcard, per service | Wired to the existing TXT-verified, per-environment backend; wildcard not offered | D3 |
| Retry a failed deployment | "Retry deployment" | Stubbed: the engine can only create a new revision or roll back | D3 |
| GitHub pushes, automatic deploys (45) | Live push list | Stubbed: the webhook accepts installation events only | D3 |
| Gimbal | A general assistant | The existing typed-action planner, renamed in the UI | D13 |
| Production deploy | One "Deploy" button | Typed confirmation / approval kept, inline | D9 |

## Stub ledger

Every piece of functionality the design needs and the backend does not provide. Mirrored from
[`STUBS.md`](STUBS.md) (generated by `npm run redesign:stubs -- --write`); refreshed at each integration.

<!-- Generated by `npm run redesign:stubs -- --write` from src/lib/stubs/registry.ts. Do not edit by hand. -->

126 stubs in 37 domains — 80 read, 46 write. A read stub returns deterministic example data and its region shows the "Example data" chip; a write stub changes nothing and answers "<label>. Nothing was changed." (PLAN §5). Removing a row because the real thing exists is backend progress.

| Domain | Slice | Stubs |
| --- | --- | --- |
| [`projects`](#projects) | S1 | 1 |
| [`usage`](#usage) | S1 | 1 |
| [`billing`](#billing) | S1 | 6 |
| [`access`](#access) | S2 | 8 |
| [`members`](#members) | S2 | 1 |
| [`approvals`](#approvals) | S2 | 3 |
| [`audit`](#audit) | S2 | 2 |
| [`firstService`](#firstservice) | S3 | 1 |
| [`github`](#github) | S3 | 2 |
| [`connections`](#connections) | S3 | 3 |
| [`manifest`](#manifest) | S4 | 1 |
| [`plan`](#plan) | S4 | 3 |
| [`drift`](#drift) | S4 | 3 |
| [`readiness`](#readiness) | S4 | 1 |
| [`release`](#release) | S4 | 2 |
| [`metrics`](#metrics) | S5 | 4 |
| [`logs`](#logs) | S5 | 2 |
| [`health`](#health) | S5 | 1 |
| [`notices`](#notices) | S5 | 1 |
| [`alerts`](#alerts) | S5 | 2 |
| [`services`](#services) | S6 | 11 |
| [`bindings`](#bindings) | S6 | 3 |
| [`sources`](#sources) | S6 / S8 | 5 |
| [`catalog`](#catalog) | S7 | 2 |
| [`domains`](#domains) | S7 | 6 |
| [`healthChecks`](#healthchecks) | S7 | 5 |
| [`resources`](#resources) | S7 | 2 |
| [`deployments`](#deployments) | S8 | 6 |
| [`revisions`](#revisions) | S8 | 2 |
| [`environments`](#environments) | S9 | 6 |
| [`promotions`](#promotions) | S9 | 2 |
| [`incidents`](#incidents) | S9 | 2 |
| [`recovery`](#recovery) | S9 | 2 |
| [`backups`](#backups) | S9 | 16 |
| [`tour`](#tour) | S10 | 2 |
| [`simulation`](#simulation) | S10 | 5 |
| [`gimbal`](#gimbal) | S10 | 1 |

### projects

Slice S1 · `src/lib/stubs/projects.ts` exports `projects`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `projects.suggestName` | read | Suggest a short project name that no project in the workspace uses yet (compare slugs against `Bootstrap.projects`); a new suggestion on each attempt. Can be a client-side word list — no server needed. | 03, 55 | client word list beside `project.create` (src/lib/actions/defs/project.ts); slugging in `newProject()` | Name ideas are examples — any name works |

### usage

Slice S1 · `src/lib/stubs/usage.ts` exports `usage`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `usage.workspaceEstimate` | read | Derivable today: lift the per-project, per-environment pricing in `overview/page.tsx` (diffManifests with `environmentPricer`) into a shared server module and expose it as one workspace read — total, simulated share, flat-fallback labels, and one row per project with provider, node count, deployed (or working) est. $/mo and the referenced resources billed elsewhere. | 01, 06, 42 | src/app/(product)/overview/page.tsx (workspaceWorking / workspaceDeployed derivation) → shared server module | Example costs — not this workspace's estimate |

### billing

Slice S1 · `src/lib/stubs/billing.ts` exports `billing`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `billing.nextPayment` | read | Return the next charge for the workspace: the open invoice when one is issued, otherwise a provisional forecast priced from this period's usage (`aggregateUsage` + `priceInvoice`). Amount, currency, due date, a one-line description and whether it can still change. Plan invoices only — never the infrastructure estimate. | 42 | src/lib/billing/service.ts billingView() + src/lib/billing/invoice.ts priceInvoice() | Example payment — charging isn't live on this installation |
| `billing.paymentMethod` | read | Read the workspace's default payment method from the billing provider (Stripe customer default PM): brand, last four digits, expiry. Null when none is stored. Card data never touches Zenith's store. | 42 | src/lib/billing/stripe.ts (test-mode invoicing only today) | No card is stored — charging isn't live on this installation |
| `billing.replaceCard` | write | Start a billing-provider setup session for a new card and return its hosted URL ({ checkoutUrl }); the provider redirects back to `returnTo`. Admin only. Needs live charging. | 42 | none — Stripe setup session beside src/lib/billing/stripe.ts | Payments aren't enabled yet |
| `billing.spendingAlert` | read | Read the workspace-level monthly spending limit: limit in USD, threshold percent that notifies, channel, on/off. Today only per-environment budgets exist (`policies.budgetUsdMonthly`, `budget_exceeded` alert fires on exceed). | 42 | env.setBudget (src/lib/actions/defs/env.ts) + alert kind budget_exceeded (src/lib/alerts) | Example alert — budgets are set per environment today |
| `billing.setSpendingAlert` | write | Save the workspace spending alert (limit, threshold percent, channel, enabled) and evaluate it against the workspace estimate on the alert timer. Admin only; email needs SMTP configured. | 42 | env.setBudget per environment (src/lib/actions/defs/env.ts) | Workspace spending alerts aren't available yet — set a budget on each environment |
| `billing.invoice` | read | Member-readable detail of one receipt/invoice: period, status, line items (plan base + metered usage), subtotal, paid date and the provider-hosted receipt URL. Today only the operator route can read invoices. | 42 | src/lib/billing/store.ts getInvoice (GET /api/admin/billing/invoices is operator-only) | Example receipt — receipt details aren't available yet |

### access

Slice S2 · `src/lib/stubs/access.ts` exports `access`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `access.projectGrants` | read | Per-member project access for a workspace: for each member, "all" or the list of project ids they may open. Needs a project-membership model (grant table + enforcement in requireWorkspace/runAction); today every member sees every project. | 30, 32, Share | none — membership is workspace-wide (GET /api/workspace/sharing, src/lib/server/workspace-sharing.ts) | Access is workspace-wide today |
| `access.envAccess` | read | Per-person deploy access for each environment of a project (deploy / needs approval / view only). Needs per-member environment grants; today it can only be derived from the workspace role and each environment's `approvalRequired` policy (a pure selector). | 31, 32 | derived: role (src/lib/domain/roles.ts) + Environment.policies.approvalRequired; edited per environment by env.updatePolicies | Derived from role and environment settings — per-person access isn't stored yet |
| `access.suggestions` | read | People to suggest when inviting or sharing: workspace members who do not yet have access to the given project, then recent invitees. Never a contact directory. Needs project grants to mean anything. | 31, Share | members of the workspace not on the project (needs access.projectGrants) | Example people — suggestions need project access to exist |
| `access.simulate` | read | Read-only permission preview ("Preview as Maya"): for one member, project and environment, list the actions that matter (deploy, approve, edit services, change secrets, scale) with allowed / needs approval / refused and why. Computable from `roleShortfall`, each action's `requiredRole` and the environment policy. Never a session switch. | 32, 43 | roleShortfall (src/lib/domain/roles.ts) + bootstrap.catalog requiredRole + env policies | Example permission preview |
| `access.invite` | write | Invite several people at once with a role scoped to chosen projects and per-environment deploy access; returns the invites and their links ({ invites, inviteUrls }). The workspace-wide, one-email invite exists (POST /api/workspace/invites); the project and environment scope does not. Zenith sends no email — links are copied. | 31, Share | POST /api/workspace/invites (single email, workspace-wide) | Inviting to one project isn't available yet — invitations are workspace-wide |
| `access.setEnvAccess` | write | Store one person's deploy access for one environment class of a project (deploy / needs approval / view) and enforce it in runAction alongside the role and environment policy. A new authorization model — orchestrator decision (workspace map, open question 4). | 31, 32 | env.updatePolicies (per environment, src/lib/actions/defs/env.ts) | Per-person deploy access isn't available yet — set approval per environment |
| `access.grantProject` | write | Give an existing member access to one project with a project role (viewer or developer). Needs the project-membership model behind access.projectGrants. | Share | none — PATCH /api/workspace/members/:id changes the workspace role only | Sharing one project isn't available yet — access is workspace-wide |
| `access.revokeProject` | write | Remove one member's access to one project, keeping their workspace membership. Needs the project-membership model; today only whole-workspace removal exists. | 32 | DELETE /api/workspace/members/:id (removes from the workspace) | Removing access to one project isn't available yet |

### members

Slice S2 · `src/lib/stubs/members.ts` exports `members`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `members.lastActive` | read | Latest activity time per workspace member. Derivable from the newest audit event per `actor.id` (readAuditPageAsync({ workspaceId })) or from session last-seen; null for members with no recorded activity. | 30 | audit store readAuditPageAsync({ workspaceId }) (src/lib/db/store.ts), latest event per actor | Last active isn't tracked yet |

### approvals

Slice S2 · `src/lib/stubs/approvals.ts` exports `approvals`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `approvals.list` | read | Derivable today: every deployment awaiting approval across the workspace's projects (store query over deployments with status `awaiting_approval`), each with project, environment, requester, draft title, revision and current → projected monthly estimate; plus pending agent-control proposals as a second source. Newest first. | 43 | GET /api/environments/[id]/deployments?status=awaiting_approval (per environment); agent proposals in /integrations | Example request — not from this workspace |
| `approvals.deployers` | read | Who can deploy to and approve for one environment: members whose role reaches `deploy.apply` without approval, members who can `deploy.approve` (admin, separation of duties), the environment's approvalRequired policy, and what the caller can do (deploy / request / none). Derivable today from GET /api/workspace/sharing + the environment policy. Aliases: release.deployers (49), approvals.eligibleApprovers (60). | 43, 49, 60 | GET /api/workspace/sharing (members + roles) + Environment.policies.approvalRequired + deploy.approve requiredRole | Example list — check Team & access for who can deploy |
| `approvals.request` | write | Ask for approval to deploy the draft to an environment that requires it: snapshot the revision and park a deployment `awaiting_approval` ({ deploymentId, status }). Must refuse on an environment without an approval policy instead of deploying immediately (today `deploy.apply` does both). Alias: release.requestApproval (49). | 43, 49 | deploy.apply (src/lib/actions/defs/deploy.ts) on an environment with policies.approvalRequired | Requesting approval on its own isn't available yet — deploying to Production starts the request |

### audit

Slice S2 · `src/lib/stubs/audit.ts` exports `audit`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `audit.list` | read | Derivable today: GET /api/workspace/audit — a clone of the project audit route scoped by workspaceId (the store filter already supports it), with the same cursor, project, environment, actor, action-prefix, result and date filters, plus free-text `q` over summary/actor/object, and managed-mode billing account events (`payment_received`) merged in. Viewer-readable. | 44, 01, 42 | readAuditPageAsync({ workspaceId }) (src/lib/db/store.ts); clone src/app/api/projects/[id]/audit/route.ts | Example activity — not this workspace's log |
| `audit.get` | read | One audit event with what it changed: for deploy and scaling events, the before/after summary and estimated monthly cost (Deployment.previousRevisionId vs revisionId, priced with the environment pricer), and links to the deployment, project and environment it touched. The deployment id is not on AuditEvent today (deploy actions return it in their result). | 44 | audit store + Deployment.previousRevisionId + estimateForEnvironment (src/lib/cost/environment.ts) | Example event — not this workspace's log |

### firstService

Slice S3 · `src/lib/stubs/first-service.ts` exports `firstService`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `firstService.connectExternalDatabase` | write | In one plan-first step, add an external PostgreSQL resource (`system.addResource` kind postgres, ownership external, externalRef = provider) and store its connection string as a secret (`system.setSecret`), returning { resourceId, secretRef }. Zenith never manages the database. Composable from the two existing actions; Supabase has no dedicated kind. | 04 | system.addResource (ownership external) + system.setSecret (src/lib/actions/defs/system/{resources,secrets}.ts) | Connecting Supabase in one step isn't available yet — add an external PostgreSQL database instead |

### github

Slice S3 · `src/lib/stubs/github.ts` exports `github`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `github.installation` | read | The workspace's GitHub App installation in one read: whether the App is configured, the installation account and its type (organization or user), and every repository it grants with its default branch. Readable by members (repository names only), not just admins. Aliases: github.installationSummary (33), sources.listRepositories (17). | 33, 17, 45 | GET /api/platform/v1/github/discovery?session= and GET /api/platform/v1/github/binding (admin-only) | Example repositories — connect GitHub to see yours |
| `github.beginAuthorization` | write | Start the GitHub App install/authorize flow for a project setup and return { installUrl }; GitHub redirects to /api/platform/v1/github/callback, which returns the browser to `returnTo` with the repository and branch picker. Wraps the install-first discovery POST. Admin only; refuse with the honest reason when the App is not configured. | 33 | POST /api/platform/v1/github/discovery (install-first) or POST …/binding { repository, returnTo } | Authorizing GitHub from here isn't available yet — use Repository settings |

### connections

Slice S3 · `src/lib/stubs/connections.ts` exports `connections`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `connections.health` | read | Health of every hosting option for a workspace in one read: each connection (provider, label, state managed / ok / needs attention) and each provider without one (not connected, or planned with availability). Includes when it was last checked. Composes listConnections, bootstrap providers and connection.check results. | 46, 34 | listConnections (src/lib/connections/service.ts) + bootstrap providers + connection.check | Example accounts — check each connection for its real status |
| `connections.detail` | read | One connection for the health detail page: provider, label, masked account id, state and sentence, the deploy role name (expose `deployRoleArn`'s role name on ConnectionView.identity) and granted permissions. | 46 | ConnectionView (src/lib/connections/service.ts) + AWS config deployRoleArn (src/lib/connections/schemas.ts) | Example connection details |
| `connections.reconnect` | write | Re-verify a connection's access ({ status, detail }): run connection.verify, and when the trust policy changed, hand over to the guided connection.rotate flow. Running services are never touched. | 46 | connection.verify / connection.rotate (src/lib/actions/defs/connection-lifecycle.ts) | Reconnecting from here isn't available yet — re-check access in connection settings |

### manifest

Slice S4 · `src/lib/stubs/manifest.ts` exports `manifest`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `manifest.sourceFile` | read | Where the project's manifest lives as a file, if a repository-file convention is adopted: path, repository and ref, and whether Zenith reads the manifest from it. Today the manifest is stored JSON edited on Source; the YAML is generated for reading only. | 35a | none — Project.workingManifest (stored JSON), /p/[slug]/source editor | Generated view — not stored as a file in your repository |

### plan

Slice S4 · `src/lib/stubs/plan.ts` exports `plan`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `plan.resourceAddresses` | read | Map each manifest node of an environment's plan to the infrastructure address the provider will create (`zenith_bucket.files`, `aws_s3_bucket.files`), from the provider plan steps or the export bundle's resource names. Unknown nodes are omitted, never guessed. | 35b | POST /api/environments/[id]/plan-steps (ProviderPlanStep) / GET /api/environments/[id]/export resource names | Example resource names |
| `plan.terraformPreview` | read | Terraform files for the environment's working copy (the draft), even after a first deploy — today the export route exports the deployed revision once one exists. Add `?source=working` to GET /api/environments/[id]/export. | 35b | GET /api/environments/[id]/export (src/app/api/environments/[id]/export/route.ts) | Example Terraform — exports show the deployed revision today |
| `plan.nodeSizePrices` | read | Price one node at each candidate size for an environment's provider and region (est. monthly USD, with basis and simulated flags), so a size picker can show a price per option. Server-side because the environment pricer (`pricerFor`) is not client-safe. Old name: cost.priceNodeVariants. | 48, 19, 39 | pricerFor (src/lib/cost/estimate.ts) + nodeMonthlyCostUsd (src/lib/cost/pricing.ts) | Example prices — estimates for this environment aren't available here yet |

### drift

Slice S4 · `src/lib/stubs/drift.ts` exports `drift`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `drift.previewRestore` | read | Preview restoring one drifted field to the saved value: running value → saved value, the monthly cost delta, and one sentence on what changes. Built from DriftItem.fields plus a priced plan of the restore. | 47 | GET /api/environments/[id]/drift (DriftItem.fields expected/observed) | Example preview |
| `drift.restore` | write | Return drifted fields of one node to the saved values without changing the draft: plan-first, returns the ActionResult with the remediation { deploymentId }. Redeploying the same revision is refused today ("already runs this exact system"). | 47 | none — drift is read-only; deploy.rollback / deploy.apply refuse an identical revision | Restoring a single setting isn't available yet — redeploy the saved revision |
| `drift.acceptLive` | write | Keep the running value: write the observed values of the drifted fields into the working manifest in one plan-first draft edit (system.setEnvVar / system.updateResource / system.updateService as the field requires). Edits the draft only; deploying it clears the drift. | 47 | system.setEnvVar, system.updateResource, system.updateService (src/lib/actions/defs/system/*) | Keeping the live value in one step isn't available yet — edit the setting in the service panel |

### readiness

Slice S4 · `src/lib/stubs/readiness.ts` exports `readiness`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `readiness.check` | read | GET /api/environments/[id]/readiness: one release check list for the draft against an environment — deploy.plan blocked/warnings, validateManifest issues, security findings, secret references missing from the secret store, drift on the target, budget headroom, connection and provider availability — each with status, title, sentence, source and a fix (screen or action). Alias: releases.checks (60, 62). | 49, 04b, 60, 62 | deploy.plan (src/lib/actions/defs/deploy.ts) + validateManifest (src/lib/domain/graph.ts) + findings + GET /api/secrets + GET /api/environments/[id]/drift | Example checks — run the plan to see this draft's checks |

### release

Slice S4 · `src/lib/stubs/release.ts` exports `release`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `release.revertNode` | write | Undo the draft changes to one node relative to an environment's deployed revision: restore the node (and its bindings) from the deployed manifest, or remove it when it is new in the draft. Plan-first draft edit via project.updateManifest with expectedHash. Old name: draft.revertNode. | 48 | system.removeService / system.removeResource (exact only for nodes new in the draft) + GET /api/revisions/:id | Undoing changes to one deployed service isn't available yet — only new services can be removed |
| `release.discardDraft` | write | Reset the working copy to what an environment runs: project.updateManifest { manifest: deployed revision's manifest, expectedHash } (empty manifest when never deployed). The plan lists everything that will be lost. Old name: project.discardDraft. | 14, 48 | project.updateManifest (src/lib/actions/defs/project-manifest.ts) + GET /api/revisions/:id | Discarding the whole draft isn't available yet — remove changes one at a time |

### metrics

Slice S5 · `src/lib/stubs/metrics.ts` exports `metrics`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `metrics.current` | read | Latest runtime figures for one service in an environment: requests/s, p95 response time, CPU %, memory used and its limit, error rate, when measured, and provenance (simulated / source). Real source: the observability fabric keyed by Product A environment and service ids; providers without a source return "no metrics source", never invented numbers. Alias: metrics.serviceUsage (11, 19, 20). | 05, 07, 10, 11, 19, 20, 27, 28 | src/lib/observability (MetricQuery / MetricSeries; sources/aws-cloudwatch-metrics.ts, sources/prometheus.ts) | Metrics aren't connected to a source yet |
| `metrics.currentAll` | read | metrics.current for every service and resource of an environment in one read (node id → snapshot), for the service health table's CPU and memory columns. | 27, 07 | src/lib/observability (one query per environment) | Metrics aren't connected to a source yet |
| `metrics.series` | read | A time series for one service metric (requests/s, p95 latency, CPU, memory, errors) over 15 minutes, 1 hour or 24 hours: evenly spaced points, unit, the alert threshold for that metric when one exists, and provenance. Revision markers come from the deployments list, not from here. One stub for the sparklines (07), the metrics chart (10) and the incident charts (27, 28). | 07, 10, 27, 28 | src/lib/observability MetricSeries (sources/aws-cloudwatch-metrics.ts, sources/prometheus.ts) | Metrics aren't connected to a source yet |
| `metrics.baseline` | read | The usual value of one service metric (median over the last 7 days) so an incident can say "The usual time is 96 ms." | 27, 28 | src/lib/observability (MetricQuery with a 7-day window) | Metrics aren't connected to a source yet |

### logs

Slice S5 · `src/lib/stubs/logs.ts` exports `logs`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `logs.query` | read | One merged, filterable log for an environment: app lines from every service and resource plus deployment narration, filtered by revision, services, level (or warnings and worse) and time range, cursor-paged, each entry with a stable id, level, node id, message, revision number and deployment id. Older revisions return deployment narration only, and say so. | 09, 07, 27 | logsim + DeploymentEvent type "log"; real: src/lib/observability/sources/{aws-cloudwatch-logs,loki,oci-logging}.ts | Example log lines — not from this environment |
| `logs.entry` | read | One log entry by id with a plain explanation of what happened, the deployment and alert it relates to, and the entries around it. | 09, 07 | same sources as logs.query (entry ids do not exist today) | Example log entry — not from this environment |

### health

Slice S5 · `src/lib/stubs/health.ts` exports `health`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `health.status` | read | Health of every node of an environment (node id → state online / slow / degraded / crashed / restarting / linked / planned / not deployed, reason, replicas, checks passing, memory used vs limit, last exit, restarts, provenance) — resources included. Slow comes from a latency rule on a measured (or labelled simulated) p95; crashed from zero ready replicas or exit records. Aliases: services.health (37, 28), health.status (05, 07, 27). | 05, 07, 11, 20, 24, 25, 26, 27, 28, 37 | GET /api/health/:envId (src/app/api/health/[envId]/route.ts, logsim) + src/lib/observability/health.ts resourceHealth | Example health — not measured from this environment |

### notices

Slice S5 · `src/lib/stubs/notices.ts` exports `notices`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `notices.latest` | read | The most recent cleared warning for an environment worth showing on Overview — a resolved alert event or a health transition back to ok — with a one-line body and a link to the log entry, deployment or alert behind it; null when there is nothing recent. Inherits the simulated flag of its source. | 07 | resolved AlertEvent (GET /api/projects/[id]/alerts) + logsim HealthEvent history (src/lib/logsim) | Example notice — not from this environment |

### alerts

Slice S5 · `src/lib/stubs/alerts.ts` exports `alerts`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `alerts.thresholds` | read | Metric alert rules for an environment — p95 response time above N ms, CPU above N %, failed requests above N % — with the service they watch, on/off, and whether they can be evaluated (a metrics source exists). Needs new AlertKind values in ALERT_KINDS and an evaluator over metrics.current. | 27 | src/lib/alerts/index.ts (AlertKind, ALERT_KINDS specs, evaluator); GET /api/projects/[id]/alerts | Example thresholds — these alerts aren't evaluated yet |
| `alerts.setThreshold` | write | Create or update a metric alert rule (latency, CPU, error rate) through alerts.createRule / alerts.updateRule once the new kinds exist. | 27 | alerts.createRule / alerts.updateRule actions + alert-dialogs.tsx | Latency, CPU and error alerts aren't available yet |

### services

Slice S6 · `src/lib/stubs/services.ts` exports `services`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `services.version` | read | A human version label for one service in one revision ("v2.1"), taken from the image tag or git tag/ref pinned in that revision's manifest, else the revision number; says which. Needs the deployed revision's manifest per environment. Old name: services.versionLabel. | 24, 26 | ServiceSource.ref / image tag in GET /api/revisions/:id | Example version labels |
| `services.buildSettings` | read | Runtime, build command and start command for a service. Runtime is read-only, detected by source analysis (SourcePlanBuild.language); build and start commands need new manifest fields (`source.buildCommand`, `startCommand` argv) — until then they are detected values only. Aliases: analysis.serviceBuildFacts, manifest buildCommand/startCommand. | 17 | src/lib/analysis/summary.ts SourcePlan (language, buildCommand, startCommand); Service has no build fields | Example build settings — set in your Dockerfile today |
| `services.setBuildSettings` | write | Store build and start commands on a service (new manifest fields `source.buildCommand?`, `startCommand?: string[]`) via system.updateService, used by the build when no Dockerfile overrides them. | 17 | system.updateService (src/lib/actions/defs/system/services.ts) — needs the new fields | Build and start commands aren't editable yet — set them in your Dockerfile |
| `services.autoscaling` | read | A service's autoscaling settings (on/off, min and max replicas, target CPU %) and whether the environment's provider can honour them. Needs a manifest field `autoscale?: { min, max, targetCpuPct }` and provider support. | 19 | none — Service.replicas is fixed (src/lib/domain/types.ts) | Autoscaling isn't available yet |
| `services.setAutoscaling` | write | Save autoscaling settings on a service (manifest `autoscale`) through system.updateService, priced as a range in the plan. | 19 | system.updateService — needs the autoscale field | Autoscaling isn't available yet |
| `services.visibility` | read | Whether a web service is public (served through a route) or a private API (other services in the project only). Needs `Service.visibility` so a route-less web service stops raising the "no route" validation warning (canvas map, open question 10). | 11, 12, 21 | derived today: a web service with no bound route (validateManifest warns) | Example setting — private services aren't a separate option yet |
| `services.setVisibility` | write | Mark a web service public or private (manifest `Service.visibility`) via system.updateService; private services get no route and no public address. | 12, 21 | system.updateService — needs the visibility field | Private services aren't a separate option yet |
| `services.restartHistory` | read | Restarts of one service in an environment, newest first: when, who (person, Gimbal or the platform), why, and whether it was simulated. Nearest today: audit events for ops.restartService (restarts Zenith ran, not process crashes). | 20, 37 | GET /api/projects/[id]/audit?action=ops.restartService | Example restarts — not from this service |
| `services.restart` | write | Restart a service's running replicas through the provider and return { restartId } to follow (services.restartStatus). Today `ops.restartService` is a one-shot simulation that restarts nothing — use it for the button, with its own warning. | 37 | ops.restartService (src/lib/actions/defs/ops.ts, always simulated) | Following a restart step by step isn't available yet |
| `services.restartStatus` | read | Progress of one provider restart: Start → Health check → Connect, each with status, plus the overall status. | 37 | none — ops.restartService emits no events | Example restart progress |
| `services.cancelRestart` | write | Stop a provider restart that has not finished; replicas already restarted stay restarted. | 37 | none | Cancelling a restart isn't available yet |

### bindings

Slice S6 · `src/lib/stubs/bindings.ts` exports `bindings`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `bindings.test` | write | Check from inside the environment that the consumer can reach the target of a binding (resolve, connect, authenticate) and return { steps, ok, simulated }. Nothing exists for bindings; connection.check tests cloud accounts. | 13 | none (connection.check in src/lib/actions/defs/connection.ts is for cloud accounts) | Connection tests aren't available yet |
| `bindings.envAliases` | read | The env keys a binding injects into its consumer and any alias the consumer reads them as (POSTGRES_URL → DATABASE_URL). Needs a manifest field `Binding.envAlias?` honoured by `bindingEnv` (src/lib/domain/graph.ts) and validation against hand-set keys. | 13, 18, 53 | bindingEnv (src/lib/domain/graph.ts) — keys only, no aliases | Example names — Zenith names these keys after the connected service today |
| `bindings.setEnvAlias` | write | Set or clear the alias a consumer reads an injected binding key as (manifest `Binding.envAlias`), via system.bind; refused when it collides with a hand-set variable. | 18, 53 | system.bind (src/lib/actions/defs/system/bindings.ts) — needs the envAlias field | Renaming connection variables isn't available yet |

### sources

Slice S6 / S8 · `src/lib/stubs/sources.ts` exports `sources`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `sources.autoDeploy` | read | Automatic deploy settings for a project (or one service): on/off, repository, branch that deploys, target environment. Needs push webhooks (accept `push` in the GitHub webhook) and a stored setting; deploys still go through plan → deploy.apply with approval honoured. Aliases: sources.autoDeploy.get (45), the read side of sources.setAutoDeploy (17). | 17, 45 | GET /api/platform/v1/github/project-source (repository + ref); webhook src/lib/sources/github/webhook.ts | Automatic deploys aren't available yet |
| `sources.setAutoDeploy` | write | Turn automatic deploys on or off for a project or service, choosing the branch and target environment. | 17, 45 | none | Automatic deploys aren't available yet — deploy from Review changes |
| `sources.pushes` | read | Recent pushes to the project's repository as GitHub delivered them, newest first, filterable by delivered / skipped / failed and cursor-paged: delivery id and short display id, commit title, sha, branch, author, time, status, reason and the deployment it started. | 45 | none — the webhook accepts installation and ping events only | Example pushes — Zenith doesn't receive GitHub pushes yet |
| `sources.delivery` | read | One GitHub delivery with its repository and the delivery report (timestamped lines: received, matched branch, started deployment or why not). | 45 | none | Example delivery — Zenith doesn't receive GitHub pushes yet |
| `sources.retryDelivery` | write | Ask GitHub to redeliver one webhook delivery ({ status, deploymentId? }); never deploys an older commit than the branch head. | 45 | none | Retrying deliveries isn't available yet |

### catalog

Slice S7 · `src/lib/stubs/catalog.ts` exports `catalog`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `catalog.estimate` | read | Price one catalogue item at its default size for an environment's provider and region before it is staged (est. monthly USD, or billed separately for external/referenced items), with basis and simulated flags. Equivalent to planning the item's add action against a probe manifest; one call per card or one batched call per category. | 12, 39 | planAction("system.addService" \| "system.addResource") → costDeltaUsd; estimateManifestCost (src/lib/cost/estimate.ts) | Example prices — estimates for this environment aren't available here yet |
| `catalog.addTemplate` | write | Add a template's services, resources and bindings to the existing draft (additive merge, names de-duplicated), plan-first with the cost delta. `project.applyBlueprint` replaces the whole working copy instead. Old name: project.mergeBlueprint. | 12 | project.applyBlueprint (src/lib/actions/defs/project.ts — replaces the draft) | Adding a template to an existing draft isn't available yet |

### domains

Slice S7 · `src/lib/stubs/domains.ts` exports `domains`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `domains.servingStatus` | read | Certificate status per host served by a Zenith-managed environment (ready / not ready / missing / unknown + sentence), exposing `environmentServingStatus` (managed-serving/readiness.ts) through a route such as GET /api/platform/v1/environments/:id/domains/status. | 21, 23, 41 | environmentServingStatus (src/lib/managed-serving/readiness.ts) — no route | Certificate status is an example |
| `domains.routingRecord` | read | The DNS record that points a custom hostname at the environment's gateway (CNAME to the Zenith address, or A/ALIAS for an apex), returned with the claim alongside the TXT ownership challenge (extend ClaimAnswer with `routingRecord`). | 22, 41 | ClaimAnswer (src/lib/managed-serving/domain-service.ts) — TXT challenge only; env gateway / providers/zenith/tls | Example DNS record — confirm the target with your Zenith address |
| `domains.probe` | read | Request a verified custom domain over HTTPS from outside and report whether it answers, with the status code and when it was checked ("Public access: Connected"). | 23 | none | Example check — public access isn't tested yet |
| `domains.primaryAddress` | read | Which address is primary for a service (custom domain or the Zenith address) and the redirects between them. Needs a primary flag on routes and `Route.redirectTo`; today every host serves the same service and redirects are not supported. | 41, 21 | none — Route (src/lib/domain/types.ts) has host, tls, managedDns only | Example setting — the Zenith address is used until primary addresses exist |
| `domains.setPrimaryAddress` | write | Make one host primary for a service and redirect the others to it (manifest route fields), plan-first. | 41 | system.updateRoute — needs primary and redirectTo fields | Choosing a primary address isn't available yet |
| `domains.privateAddress` | read | The hostname and port other services in the project use to reach a service privately, as the environment's provider names it (Kubernetes service name, ECS service discovery…); null when the provider has none. Old name: networking.privateAddress. | 21 | provider renderers (e.g. src/lib/providers/kubernetes) — not exposed; binding env keys `<NAME>_URL` today | Example address — services reach each other through connection variables today |

### healthChecks

Slice S7 · `src/lib/stubs/health-checks.ts` exports `healthChecks`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `healthChecks.settings` | read | A service's health-check settings — path, expected status, interval, timeout, startup grace, failure threshold, on/off — and the last result with HTTP status and latency. Needs a manifest block `health?: { path, expectStatus, intervalSec, timeoutSec, graceSec, failureThreshold }` honoured by every provider emitter; today only `healthPath` exists and the rest are provider defaults. | 40 | Service.healthPath (src/lib/domain/types.ts); provider emitters (AWS interval 30 / threshold 3, GCP period 30 / timeout 5) | Provider defaults — health-check timing isn't configurable yet |
| `healthChecks.saveSettings` | write | Save health-check settings on a service (manifest `health` block) through system.updateService; `enabled: false` clears the path (UpdateService must accept `healthPath: null`). Takes effect on the next deploy. | 40 | system.updateService { healthPath } (src/lib/actions/defs/system/services.ts) | Only the health-check path can be saved today |
| `healthChecks.runCheck` | write | Run the service's health check once against the running revision (or a starting one) and return { runId } to follow with healthChecks.run. | 40 | none | Running a health check on demand isn't available yet |
| `healthChecks.run` | read | Progress of one on-demand health check: Build ready → Waiting for a response → Verify the response, with overall status and the timeout and grace in force. | 40 | none | Example check progress |
| `healthChecks.cancelRun` | write | Stop an on-demand health check that has not finished. | 40 | none | Cancelling a health check isn't available yet |

### resources

Slice S7 · `src/lib/stubs/resources.ts` exports `resources`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `resources.testAccess` | write | Test that an external or referenced database is reachable with the stored credentials before it is added (resolve, connect, authenticate, read-only query) and return { testId } to follow. Managed resources that are not deployed yet cannot be tested. | 39 | none | Connection tests aren't available yet |
| `resources.accessTest` | read | Progress of one resource access test: Connection details → Test connection → Confirm access, with overall status. | 39 | none | Example test progress |

### deployments

Slice S8 · `src/lib/stubs/deployments.ts` exports `deployments`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `deployments.recent` | read | Derivable today: the newest deployments across every project in a workspace (server read of `data.deployments` in the overview page; bootstrap carries only the newest per environment), each with project, change summary, environment name and class, revision number, status and finish time. | 01 | src/app/(product)/overview/page.tsx store read (data.deployments) → helper beside overview/rows.ts | Example deployments — not from this workspace |
| `deployments.impact` | read | What one deployment changed, headline first: diff the previous and new revision manifests (diffManifests), pick the change worth a headline (replicas, size, added node), and price both revisions with the environment pricer for before/after monthly estimates; plus the hosting provider. | 08 | diffManifests (src/lib/domain/graph.ts) over GET /api/revisions/:id + estimateForEnvironment (src/lib/cost/environment.ts) | Example impact — estimates aren't stored with deployments yet |
| `deployments.source` | read | Where a deployment's code came from and why it ran: repository and branch from the revision's git sources, the pinned commit sha, message and author when known, the trigger (manual, Gimbal, push, rollback, retry) and the attempt number for its revision in this environment. Needs commit pinning on Revision/Deployment (the workflow source snapshot has `commitSha`) and `Deployment.attempt`. Aliases: deployments.attempt. | 36, 38, 50 | Service.source (git repo/ref) in the revision manifest; src/lib/execution/source-snapshot.ts commitSha; Deployment.actor.type | Example commit details — commits aren't recorded with deployments yet |
| `deployments.approval` | read | Who approved a deployment and when, from the audit event of deploy.approve whose input names the deployment; empty when it needed no approval. | 50, 53 | GET /api/projects/[id]/audit?action=deploy.approve (input.deploymentId) | Example approver |
| `deployments.investigate` | read | "Why did it stop?" for one deployment: a plain summary, the failed step's phase, title and error, the revision still live and whether a rollback is available. `ops.investigate` does this for the most recent failed deployment only — add a deploymentId input. | 16b, 36, 50 | ops.investigate (src/lib/actions/defs/navigator.ts) | Example explanation — Gimbal reads the latest failure only today |
| `deployments.retry` | write | Run the same revision again in the same environment ({ deploymentId, revisionId, attempt }): engine.start with the stopped deployment's revisionId and changeSummary "Retry rN", attempt = earlier runs of that revision + 1; workflow environments use startWorkflowDeployment. "Retry failed steps" re-runs every step (finished ones are re-checked). Old name: deploy.retry. | 16b, 36, 50, 04e | engine.start (src/lib/engine/engine.ts) with the same revisionId; deploy.rollback(toRevisionId) is labelled a rollback | Retrying the same revision isn't available yet — deploy the draft again or roll back |

### revisions

Slice S8 · `src/lib/stubs/revisions.ts` exports `revisions`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `revisions.estimate` | read | GET /api/revisions/:id/estimate?environmentId= — price one revision's manifest for an environment (estimateForEnvironment): total, per node, simulated flag and provenance label. Used for "Before deployment", "After rollback" and recovery impact. | 50, 29, 38 | estimateForEnvironment (src/lib/cost/environment.ts) — no route | Example estimate |
| `revisions.commit` | read | The source commit a revision pinned (sha, repository, ref, message), or — with no revisionId — the commit the draft would pin (project-source ref / project.origin.commitSha). Null when no git source is known. Old name: revision.sourceCommit. | 38, 49 | project.origin.commitSha (src/lib/domain/types.ts), GET /api/platform/v1/github/project-source | Example commit — commits aren't recorded with revisions yet |

### environments

Slice S9 · `src/lib/stubs/environments.ts` exports `environments`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `environments.estimate` | read | Price a proposed environment before it exists: per node and total est. monthly USD for the chosen hosting, region, service subset and capacity, with basis and simulated flags. The create/clone plan returns costDeltaUsd 0 today; estimateForEnvironment is server-only. | 25, 24 | estimateForEnvironment (src/lib/cost/environment.ts); env.create plan (src/lib/actions/defs/env.ts) | Example estimate — the new environment isn't priced yet |
| `environments.createFrom` | write | Copy an environment's hosting, region, budget and policy into a new environment of a chosen class ({ environmentId }) — `env.clone` plus a `class` override so "Copy Production" makes a staging environment. Data and secrets are never copied. | 25 | env.clone (src/lib/actions/defs/env.ts) — keeps the source's class | Copying Production into a non-production environment isn't available yet — start blank |
| `environments.lifetime` | read | Whether an environment is persistent or expires (preview environments: "24h left"), with the expiry time. Needs a TTL on Environment, an expiry job and an `env.setLifetime` action. | 24, 25 | none — Environment has no expiry (src/lib/domain/types.ts) | Every environment is persistent today |
| `environments.setLifetime` | write | Make an environment persistent or set it to expire after N hours (env.setLifetime); expiry tears it down through the normal plan. | 25 | none | Expiring environments aren't available yet |
| `environments.overlay` | read | Which manifest nodes an environment runs and at what capacity (same / reduced). Needs a per-environment overlay on the project-wide manifest — an architectural change (project-views map, open question 5). Old names: environments.serviceSelection, environments.capacityProfile. | 25 | none — the working manifest is project-wide | Every environment runs all services at the same capacity today |
| `environments.setOverlay` | write | Store an environment's service subset and capacity profile in its overlay; the next plan for that environment applies it. | 25 | none | Choosing services or capacity per environment isn't available yet |

### promotions

Slice S9 · `src/lib/stubs/promotions.ts` exports `promotions`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `promotions.plan` | read | Plan promoting only chosen changes from one environment to another: compose a revision draft from the target's deployed manifest plus the included node changes, and return the items (with version labels), the cost delta and projected monthly estimate, and what stays in the target (data, secrets, domains, sizes). | 26 | deploy.promote (src/lib/actions/defs/promote.ts) — whole revision only | Promotes the whole revision — choosing changes isn't available yet |
| `promotions.promoteSelected` | write | Promote only the chosen changes: snapshot the composed revision and deploy it to the target through deploy.apply (approval and typed confirmation honoured). | 26 | deploy.promote (whole revision) | Choosing which changes to promote isn't available yet — promote the whole revision |

### incidents

Slice S9 · `src/lib/stubs/incidents.ts` exports `incidents`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `incidents.get` | read | An incident by alert event id: the service it concerns, a plain title and impact sentence, ongoing/resolved, since when, environment, simulated flag. Needs `nodeId?` on AlertEvent and latency kinds (alerts.thresholds). Alias: incidents.forAlert. | 28, 29, 05, 27 | AlertEvent via GET /api/projects/:id/alerts/events (src/lib/alerts) | Example incident — not from this environment |
| `incidents.assess` | read | Gimbal's assessment of an incident: a short summary, the evidence behind it (metrics, recent deployments, health changes) and the recovery option it suggests, from deterministic rules or the platform investigation — never a free-form model guess. Nearest: ops.investigate (failed deployments only). Alias: incidents.assessment. | 28, 29, 37 | ops.investigate (src/lib/actions/defs/navigator.ts); platform investigate() (src/lib/incidents/investigate.ts) | Gimbal can't assess this yet — example assessment |

### recovery

Slice S9 · `src/lib/stubs/recovery.ts` exports `recovery`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `recovery.options` | read | Ranked recovery options for one service in an environment — scale out, restart, restore an earlier revision — each with the action and input it runs, whether it deploys, its expected impact (capacity, service and project monthly estimate from the action plans and revisions.estimate) and which one the incident assessment suggests. | 29, 37 | planAction ops.scaleService / ops.restartService / deploy.rollback (src/lib/actions/defs/{ops,deploy}.ts) | Example options — check each plan before you apply it |
| `recovery.apply` | write | Apply a recovery option end to end ({ deploymentId?, result }): for scale, run ops.scaleService then deploy.apply (approval honoured); for restart, ops.restartService; for restore, hand over to the rollback review. Until then each action runs on its own from the option's `action`. | 29 | ops.scaleService + deploy.apply; ops.restartService; deploy.rollback | Applying a fix in one step isn't available yet — run the option's action and then deploy |

### backups

Slice S9 · `src/lib/stubs/backups.ts` exports `backups`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `backups.policy` | read | The backup policy of one database as it really is: what the manifest requests, who enforces it (provider, Zenith or nobody), schedule and retention when known, storage estimate, whether it is protected, and the honest sentence. Built from PoliciesV2.backup, backupRetentionFor (AWS RDS 7 days) and the Zenith provider's no-schedule note. | 51 | PoliciesV2.backup (src/lib/resources/manifest-v2.ts), rds-compile.ts backupRetentionFor, providers/zenith/database.ts | Example backup schedule — Zenith doesn't take backups yet |
| `backups.setPolicy` | write | Set a database's daily backup time and retention. If it becomes a manifest field it goes through plan → deploy; providers must honour it or say they can't. | 51 | project.updateManifest (policies.backup only: none \| daily \| hourly) | Backup schedules can't be changed yet |
| `backups.list` | read | Recovery points of one database, newest first (time, size, automatic or manual, recent or archived, status) and the last successful one. Nearest real data: platform portability exports for workflow environments; AWS RDS automated backups live in the AWS console. | 51, 52 | GET /api/platform/v1/environments/:id/portability (exports, workflow environments only) | Example backups — Zenith doesn't list backups yet |
| `backups.get` | read | One recovery point of a database by id — time, size, automatic or manual, recent or archived, status — for the restore review. | 52, 53 | platform portability export record (src/lib/controlplane/db/repos/portability.ts) | Example backup — Zenith doesn't list backups yet |
| `backups.create` | write | Take a manual backup of one database now ({ backupId }) while the app keeps using it. Nearest: propose a data.export capability, approve, then start-portability (workflow environments). | 51 | data.export capability (src/lib/capabilities/catalog.ts) via /api/platform/v1/capabilities/propose | Backing up on demand isn't available yet |
| `backups.status` | read | Progress of one backup: snapshot → upload → verify, overall status, start time, the database and the previous backup. | 51 | platform portability export status | Example progress |
| `backups.cancel` | write | Stop a running backup and discard the partial snapshot. | 51 | none | Cancelling a backup isn't available yet |
| `backups.restorePlan` | read | Plan restoring a recovery point into a new database next to the original: source, proposed name, location, the copy's own priced estimate (via a system.addResource plan — never assumed free) and the project estimate after switching, plus notes (later changes are not in the copy). | 52 | system.addResource plan (costDeltaUsd) + data.import (src/lib/execution/portability.ts) | Restore isn't offered by Zenith yet |
| `backups.restoreToCopy` | write | Create a new database from a recovery point while the original stays live ({ restoreId, targetResourceId }): add the target resource, deploy it, then data.import into it and verify by reading it back. | 52 | system.addResource + deploy.apply + data.import (PortabilityRestore, src/lib/controlplane/db/repos/portability.ts) | Restore isn't offered by Zenith yet |
| `backups.restoreStatus` | read | Progress of a restore-to-copy: running / stopped / ready, from which recovery point to which new database, the error when it stopped, and whether it is safe to retry. | 52 | PortabilityRestore status (verified \| mismatch) | Restore isn't offered by Zenith yet |
| `backups.cancelRestore` | write | Stop a restore-to-copy and remove the partial copy; the original is untouched. | 52 | none | Restore isn't offered by Zenith yet |
| `backups.copyChecks` | read | Read-only checks of a restored copy before switching (connect, read a known table, compare row counts): status and one row per check. | 53 | PortabilityRestore readback verdict (verified \| mismatch) | Restore isn't offered by Zenith yet |
| `backups.runCopyChecks` | write | Run the read-only checks against a restored copy as the consuming service would ("Run a read-only query before switching"). | 53 | none | Restore isn't offered by Zenith yet |
| `backups.discardCopy` | write | Delete a restored copy that was not switched to (system.removeResource + deploy; the stateful-deletion policy applies). | 53 | system.removeResource + deploy.apply | Restore isn't offered by Zenith yet |
| `backups.switchPlan` | read | Plan pointing a service at the restored copy: the env key it keeps (needs bindings.envAliases so DATABASE_URL stays stable), current → after target, the project estimate, and notes (newer changes stay in the original). | 53 | system.unbind + system.bind plan; bindingEnv (src/lib/domain/graph.ts) | Restore isn't offered by Zenith yet |
| `backups.switchConnection` | write | Rebind a service from the original database to the restored copy and deploy it ({ deploymentId, status: awaiting_approval \| applying, finalBackupId? }), keeping the consumer's env key, honouring approval, and — only once it exists — pausing writes and taking a final backup of the original first. | 53 | system.unbind / system.bind + deploy.apply (approval via deploy.approve) | Restore isn't offered by Zenith yet |

### tour

Slice S10 · `src/lib/stubs/tour.ts` exports `tour`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `tour.state` | read | Server-stored tour progress for one person in one workspace (per tour: not started / in progress / skipped / done, current step, dismissed tips), so a tour offered once is not offered again on another device. Until it exists, S10 reads and writes localStorage (device-local) and must say "on this device" where progress is shown. | 02, 54, 55, 56 | account preference API — none today (/api/account/profile accepts only name); localStorage via guideStorageKey (src/components/guide/progress.ts) | Tour progress is saved on this device only |
| `tour.saveState` | write | Store a tour progress change for the person in the workspace (account preference). S10 writes localStorage first and calls this only once the preference API exists — never block the tour on it. | 02, 54, 55, 56 | account preference API — none today; localStorage (device-local) | Tour progress is saved on this device only |

### simulation

Slice S10 · `src/lib/stubs/simulation.ts` exports `simulation`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `simulation.suggest` | read | The what-if worth offering for an open alert ("Simulate API scaling"): the service and the change to try (scale from N to N+1 replicas for a latency/CPU alert). Deterministic rules over the alert kind and the service's replicas. | 05, 28 | AlertEvent (src/lib/alerts) + Service.replicas; ChangeRehearsal (src/components/spatial/change-rehearsal.tsx) | Example suggestion |
| `simulation.trafficPresets` | read | Traffic levels to simulate for a service (current, +25 %, +50 %) and today's request rate with its source — measured from an observability source, simulated, or unavailable (then the level is an assumption and the UI says so). | 60 | src/lib/observability/query.ts (real sources only) | Traffic level is an assumption — no request data for this environment |
| `simulation.projectUtilization` | read | Project a service's CPU after a replica or traffic change: current and projected utilisation, a live series and a projected series for the chart, the assumption in words, and the source (measured / simulated / unavailable — then hide the chart). First model: load split evenly, CPU × (from / to) × traffic factor. | 62 | none — no CPU in Product A (src/lib/logsim); portable metric cpu.utilization (src/lib/observability/types.ts) | Projected from example metrics — no CPU data for this environment |
| `simulation.deployOutcome` | read | What a deployment would do under a scenario (checks pass / health check times out), derived from the plan steps without running anything: the Build / Deploy / Verify steps with their projected result, which revision serves traffic afterwards, and one plain summary. | 60, 61, 62 | POST /api/environments/[id]/plan-steps (writes nothing) | Scenario — assumes the checks pass or time out |
| `simulation.assess` | read | Gimbal's note on a simulation result from deterministic rules (never a model): e.g. after scaling, point at dependents with a fixed size ("Check database capacity before deploying."); for a release with open checks, send the person to readiness. | 62 | none — rules beside the simulation panel | Gimbal's note follows example rules |

### gimbal

Slice S10 · `src/lib/stubs/gimbal.ts` exports `gimbal`.

| id | kind | summary | screens | replace with | label |
| --- | --- | --- | --- | --- | --- |
| `gimbal.ask` | write | Ask Gimbal with structured context (workspace, project, environment, service, deployment, alert): returns a Navigator run for goals, a deterministic answer for questions it can answer from product data (GimbalAnswer), or an honest refusal. Today runs need a project and take goal text only; add a scope parameter and a workspace-level entry. The planner-mode disclosure stays visible. | 01, 05, 17, 18, 19, 21, 23, 26, 27, 35b, 49 | createRunAction(projectId, goal) (src/lib/navigator/server-actions.ts), plannerMode (src/lib/navigator/config.ts) | Gimbal can't take questions here yet — open Gimbal in a project to plan a change |
