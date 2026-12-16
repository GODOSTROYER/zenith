# S5 project-views — progress

Branch `claude/redesign-s5-project-views`. Lead + four workers (A 07, B 27, C 09, D 10).

| # | Screen | State(s) | Status | Real data wired | Stubs used | Gaps / notes |
| --- | --- | --- | --- | --- | --- | --- |
| 07 | Overview `/p/[slug]/overview` | populated, loading, not deployed, error | todo | | | |
| 27 | Alerts and health `/p/[slug]/overview/alerts` | populated, loading, not deployed, error, viewer | todo | | | |
| 09 | Logs `/p/[slug]/logs` | populated, loading, not deployed, empty filter, other revision, entry detail | todo | | | |
| 10 | Metrics `/p/[slug]/metrics` | populated, loading, not deployed, deployments error | todo | | | |

Shared S5 layer (lead): `src/lib/client/project-views-running.ts` (`useRunningSystem`: deployed revision, simulated
health, D6 statuses, primary service, provider, latest deployment) and `src/lib/view/project-views-model.ts`
(node rows, primary service, metric formatting, healthy count, UTC clock).

## Shared requests

## Decisions taken (where the map left a choice)

- Tables on 07 and 27 show **real** status (D6 via `serviceStatus` over the simulated health payload, with the
  Simulated label). "Slow" from the `health.status` stub is not mixed into real tables.
- The tiles' subject ("API") is the first service whose kind reads "API service", else the first web service
  (`primaryServiceId`).
- `/p/[slug]/observe` is left untouched and working (D16); the redirect to `/logs` is the orchestrator's in Wave 2.

## Verification
