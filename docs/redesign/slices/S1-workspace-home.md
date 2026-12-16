# S1 — workspace home

Read [`README.md`](README.md) (the session playbook) and [`../PLAN.md`](../PLAN.md) first.

## Scope

Screens: **01 Projects**, **02 First sign-in** (the empty state of 01), **03 New project**, **06 Usage**, **42 Usage & billing** (2 states).
Map: `map/workspace.md` — sections 01, 02, 03, 06, 42 and "Workspace top bar".

## You own (exclusive)

- `src/app/(product)/overview/**` (rewrite in place — the Projects home)
- `src/app/(product)/projects/**` (`/projects/new`)
- `src/app/(product)/usage/**` (`/usage`, `/usage/billing`, `/usage/billing/[project]`)
- `src/components/workspace/project-card.tsx`, `project-card-*.tsx`, `recent-deployments.tsx` (new)
- `src/lib/view/workspace-home-*.ts`, `src/lib/client/workspace-home-*.ts`
- Stub domains: `projects`, `usage`, `billing`
- Allowed new read-only route: `src/app/api/workspace/recent-deployments/route.ts` (composes existing store queries; the map says the data is already server-side) — or do it as a server derivation in the page.
- `tests/redesign/workspace-home/**` and any existing test that imports a file you own
- `docs/redesign/progress/S1-workspace-home.md`

Everything else is read-only (playbook §3).

## Suggested split (at most four workers at a time, all Opus)

| Worker | Screens | Notes |
| --- | --- | --- |
| A | 01, 02 | Project cards with the service-graph thumbnail (`components/canvas` ships the thumbnail), grid/list toggle, search (`/`), Recent deployments, the Meridian "Empty → Add your first service" card, the first-sign-in hero. Tour coach-mark on 02 belongs to S10 — leave a `data-tour="new-project"` hook on the New project button. |
| B | 03 | Focused flow: name field, "Suggest a name" (stub `projects.suggestName`), Create → existing project creation, then `/p/[slug]/setup`. Hide Share here (the project does not exist yet). |
| C | 06, 42 | Usage total with the stack bar and per-project rows from the real per-project estimates; billing: real plan name (not "Pro"), `est.` labels, payment method / next payment / spending alert / receipts on stubs. Drop "Preview failed payment". |

## Notes specific to this slice

- Hosting shows the real provider label and "Simulated" where it is the sandbox (D2).
- The design assumes a workspace exists at first sign-in; today onboarding creates it. Keep the existing creation path working: if there is no workspace, send the user through the existing `/onboarding` step that creates one, then land on 02. Do not change onboarding files (S11 owns them).
