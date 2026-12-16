# Zenith UI redesign — progress

The single place to see where the redesign stands. The plan and the rules are in [`PLAN.md`](PLAN.md).
Updated by the orchestrator at each integration; slice sessions keep `progress/<slice>.md`, folded in here.

## Status at a glance

| Wave | What | Status |
| --- | --- | --- |
| Mapping | 67 screens mapped to routes, components and backend (six maps under `map/`) | done |
| 0a | Tokens + kit restyle · 19 new kit primitives · marks + view models · stub framework and ledger · flow layouts + scaffolded routes | built on the integration branch; unit-tested; visual pass pending (F-kit) |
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
| F-kit | `foundation/F-kit.md` | — | visual pass: tokens, kit, marks, gallery | not started | |
| F-shell | `foundation/F-shell.md` | — | chrome: top bar, project bar/toolbar, navigation | not started | |
| F-canvas | `foundation/F-canvas.md` | — | 05 canvas, 24 popover hooks, panel host + registry | not started | |
| S1 workspace-home | `slices/S1-workspace-home.md` | — | 01 02 03 06 42 | not started | |
| S2 team-access | `slices/S2-team-access.md` | — | 30 31 32 43 44 + Share, Settings index | not started | |
| S3 setup | `slices/S3-setup.md` | — | 04 04b 04c 04d 04e 33 34 46 | not started | |
| S4 plan-release | `slices/S4-plan-release.md` | — | 35a 35b 47 48 49 | not started | |
| S5 project-views | `slices/S5-project-views.md` | — | 07 27 09 10 | not started | |
| S6 service-inspector | `slices/S6-service-inspector.md` | — | 11 20 17 18 19 13 37 | waits for F-canvas | |
| S7 service-flows | `slices/S7-service-flows.md` | — | 12 39 14 21 22 23 41 40 | waits for F-canvas | |
| S8 deploys | `slices/S8-deploys.md` | — | 08 15 15b 15c 16 16b 36 38 45 50 | not started | |
| S9 environments-recovery | `slices/S9-environments-recovery.md` | — | 25 26 28 29 51 52 53 | waits for F-canvas | |
| S10 guide-simulation-gimbal | `slices/S10-guide-simulation-gimbal.md` | — | 54 55 56 60 61 62 + Gimbal | waits for F-canvas | |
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

Generated from `src/lib/stubs/registry.ts` once Wave 0a lands; until then the per-map lists are in `map/*.md`
under "Stub list".
