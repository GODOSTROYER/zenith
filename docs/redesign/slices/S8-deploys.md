# S8 — deploys

Read [`README.md`](README.md) (the session playbook) and [`../PLAN.md`](../PLAN.md) first.

## Scope

Screens: **08 Deploys**, **15 / 15b / 15c Deployment in progress**, **16 Deployment result**, **16b Deployment stopped**, **36 Build failed** (2 states), **38 Restore a revision** (2 states), **45 Source activity** (2 states), **50 Deployment details** (3 states).
Maps: `map/project-views.md` — section 08; `map/deploy-recovery.md` — sections 15–16b, 36, 38, 45, 50.

## You own (exclusive)

- `src/app/(product)/p/[slug]/deploys/**` (existing page rewritten in place; new `[deploymentId]/`, `restore/`, `source/`)
- `src/app/(product)/p/[slug]/revisions/**` (leave the route working — D16; reuse its logic)
- `src/components/deploy/**`
- `src/lib/view/deploys-*.ts`, `src/lib/client/deploys-*.ts`
- Stub domains: `deployments`, `revisions`, `sources`
- `tests/redesign/deploys/**` and any existing test that imports a file you own
- `docs/redesign/progress/S8-deploys.md`

Everything else is read-only (playbook §3).

## Suggested split (at most four workers at a time, all Opus)

| Worker | Screens | Notes |
| --- | --- | --- |
| A | 15, 15b, 15c, 16, 16b | The run view on the real SSE event stream: `deployPhases` (prepare → Build, provision+release → Deploy, verify → Verify), live log, "Revision N is live — traffic switches after the health checks pass" (real: `deployedRevisionId` only moves on success), Cancel deployment (real). Result and stopped views. No "Press F / Preview failure" controls. |
| B | 36, 50 | Build failed and the details view. One finished deployment has two layouts at one route: the outcome layout (16/16b/36) right after it ends or with no `view` param when it just finished, the details layout with `?view=details`. Commit / pusher / attempt / approval facts on stubs; "Retry" on stub `deployments.retry`; no per-service retry. |
| C | 08 | History list + selected revision detail, deployment steps, impact stats (stub), header buttons: Source activity, Audit log (`/workspace/audit?project=`), Restore revision. Keep the management-mode control the old page had (it has no place in the design — put it under a "Hosting mode" row; do not drop it). |
| D | 38, 45 | Restore a revision via the real `deploy.rollback(toRevisionId)`; keep the sentence about data staying in place, drop the migrations claim. Source activity entirely on stubs (the webhook accepts installation events only), with the honest label. |

## Notes specific to this slice

- Labels: "Stopped" for failed and cancelled deployments; "Rolled back" stays distinct.
