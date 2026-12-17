# S8 · Deployment views

Design source: **New Update of Zenith Dashboard** (page 0:1). All paths below live under `/p/[slug]/deploys`. No deployment engine or API contracts were changed.

| Screen | Route/state | Implementation |
| --- | --- | --- |
| 08 Deploys | index | History, environment-specific revision, list and selected-deployment overview. Source and restore views remain reachable. |
| 15/15b/15c Live run | `/[deploymentId]` | Real step grouping, event stream with reconciliation, raw logs, environment status and permission-aware cancellation. |
| 16 / 16b Result / stopped | same URL, terminal status | Real outcome, current live revision, logs and gated rollback. Approval is a distinct state. |
| 36 Build failed / retrying | same URL, failed prepare step | Real failed step/error and build logs; missing commit metadata has an Example data badge. Retry has a *separate labelled local preview*, never a new deployment. |
| 38 Restore a revision | `/restore?to=…` | Select and compare previous environment releases; confirm real rollback, then follow its existing progress. Restore is the system definition, not database contents. |
| 45 Source activity / delivery details | `/source`, `/source/[deliveryId]` | Connection-aware details; mock GitHub pushes, delivery records and retries stay explicitly identified as examples/unavailable. |
| 50 Deployment details / recovery / retry | `/[deploymentId]?view=details` | Two-column inspector with expandable per-service traces from the selected immutable revision, genuine deployment log events, a scoped release/audit card, and labelled snapshot pricing. Choose retry preview or a gated rollback; local retry progress never reports a real run. |

**Verification:** focused route/dispatch regression tests are in `tests/redesign/deploys/`. A full integration typecheck and desktop/phone browser comparison are required before claiming visual parity. The API returns only authorized workspace data; the route also checks the deployment belongs to the displayed project and environment. The design’s per-commit retries are not an engine capability.
