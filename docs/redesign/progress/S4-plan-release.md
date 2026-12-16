# S4 plan-release — progress (HAND-OFF at save point)

Branch `claude/redesign-s4-plan-release`. Workers were stopped mid-task for the usage limit; nothing below is reviewed,
typechecked, linted or tested by the lead. Treat every file as WIP.

| # | Screen | Status | Files |
| --- | --- | --- | --- |
| 35a | Application manifest | in progress (Visual/YAML built; worker stopped) | `plan/manifest/manifest-screen.tsx`, `lib/view/plan-release-manifest.ts` |
| 35b | Infrastructure plan | in progress (Summary/Terraform/Drift tabs written; screenshots not yet taken) | `plan/{plan-screen,plan-summary,plan-ui,terraform-tab,drift-tab}.tsx`, `lib/view/plan-release-plan.ts`, `lib/client/plan-release-plan.ts` |
| 47 | Infrastructure drift | in progress — state1 written, **state2 `plan/drift/restore/` not yet created** | `plan/drift/{drift-screen,drift-states}.tsx`, `lib/view/plan-release-drift.ts`, `lib/client/plan-release-drift.ts` |
| 48 | Release draft | in progress (state1 + `draft/service/[nodeId]`; a worker noted another file broke the build at that moment) | `draft/{draft-screen,draft-parts,use-release-draft}.tsx`, `draft/service/**`, `lib/view/plan-release-draft.ts` |
| 49 | Deployment readiness | in progress (checks/release-plan/approval routes written; deploy-on-success nav + some page files unfinished) | `draft/readiness/**` (incl. `_shared/`), `draft/release-plan/**`, `draft/approval/**`, `lib/view/plan-release-readiness.ts`, `lib/client/plan-release-readiness.ts` |

Tests: `tests/redesign/plan-release/` (partial).

## Next
1. Typecheck the slice paths (`node scripts/redesign/typecheck-paths.mjs src/app/(product)/p/[slug]/{plan,draft} src/lib/view/plan-release-*`), fix breaks.
2. Finish 47 state2 (`plan/drift/restore`), 49 deploy navigation; run slice tests; screenshot review vs reference in light/dark at 1440/390.
3. Fill this table (real data / stubs / gaps), shared requests, decisions; full typecheck/lint/test; report to orchestrator.
Worker brief used: common rules in the lead's scratchpad (machine budget, no store mutations, no git by workers).

## Shared requests
(none recorded yet)
