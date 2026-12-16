# S6 service-inspector — progress (hand-off at save point)

| # | Screen | State(s) | Status | Real data wired | Stubs used | Gaps / notes |
| --- | --- | --- | --- | --- | --- | --- |
| 11/20 | Service summary | 1 | todo | — | — | placeholder `summary-tab.tsx` |
| 37 | Service health (Summary failure) | 2 | todo | — | — | — |
| 17 | Configuration | 1 | todo | — | — | `src/lib/view/service-inspector-config.ts` is an unreviewed WIP draft by the stopped worker |
| 18 | Variables and secrets | 1 | todo | — | — | placeholder `variables-tab.tsx` |
| 19 | Resources and scaling | 1 | todo | — | — | placeholder `scaling-tab.tsx` |
| 13 | Service connections | 1 | todo | — | — | placeholder `panels/connection/index.tsx` |

Done: the panel shell. `panels/service/index.tsx` routes the tabs; `service-header.tsx` is the entity header with tabs;
`use-service-node.ts` resolves `service=` / `resource=`, the environment, changeset, deployment, health, status, kind,
address and `canEdit`; `src/lib/view/service-inspector-panel.ts` holds the pure routing, tested in
`tests/redesign/service-inspector/panel-route.test.ts` (8 pass).
Next: rerun the four workers, A Summary + 37, B Configuration, C Variables, D Scaling + Connection. Their shared rules
are in the session lead's scratchpad brief: the four worker prompts plus the common rules. Recreate them from the
slice brief if the scratchpad is gone.
Broken at this commit: nothing known. `service-inspector-config.ts` is not imported anywhere and has not been typechecked.

## Shared requests
None yet.
## Decisions taken
- Resources show the Summary and Configuration tabs only.
- The 37 failure state comes from real health: 0 replicas ready, with `/api/health` simulated. The extra rows come from `health.status` example data.
## Verification
Only `panel-route.test.ts` has been run so far.
