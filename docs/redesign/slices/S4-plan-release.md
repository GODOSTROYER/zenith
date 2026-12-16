# S4 — plan release

Read [`README.md`](README.md) (the session playbook) and [`../PLAN.md`](../PLAN.md) first.

## Scope

Screens: **35a Application manifest**, **35b Infrastructure plan**, **47 Infrastructure drift** (2 states), **48 Release draft** (2 states), **49 Deployment readiness** (3 states).
Map: `map/setup-release.md` — sections 35a, 35b, 47, 48, 49.

## You own (exclusive)

- `src/app/(product)/p/[slug]/plan/**` (`/plan`, `/plan/manifest`, `/plan/drift`)
- `src/app/(product)/p/[slug]/draft/**` (`/draft`, `/draft/readiness`)
- `src/lib/view/plan-release-*.ts`, `src/lib/client/plan-release-*.ts`
- Stub domains: `manifest`, `plan`, `drift`, `readiness`, `release`
- `tests/redesign/plan-release/**` and any existing test that imports a file you own
- `docs/redesign/progress/S4-plan-release.md`

Everything else is read-only (playbook §3).

## Suggested split (at most five workers at a time, all Opus)

| Worker | Screens | Notes |
| --- | --- | --- |
| A | 35a | Visual / Manifest (YAML) toggle. YAML is a read-only rendering of the real manifest (`js-yaml` is already a dependency — do the conversion in a pure function in your `lib/view` file); "Edit" links to the existing `/p/[slug]/source`. Secret names only, never values. |
| B | 35b | Plan per resource from the real deploy plan and changeset, real cost delta, Terraform preview from the existing export where it exists (else stub `plan.terraformPreview`). |
| C | 47 | Real drift read (`src/lib/drift`), "Check again"; "Restore setting" / "Keep live value" on stubs (drift is read-only by product rule); sandbox drift carries the Simulated label. |
| D | 48, 49 | Release draft from the real per-environment changeset (`groupChangeItems`), connections list, estimate card. Readiness: stub `readiness.check` composed in the UI from what is real today — deploy-plan blockers, manifest validation issues (`workingIssues`), security findings, secret presence — clearly separated from the stubbed checks. "Request approval" only when the environment requires approval, otherwise "Deploy". |

## Notes specific to this slice

- 35b's per-resource plan and 49's per-service release plan are separate routes sharing `EstimateBlock`.
