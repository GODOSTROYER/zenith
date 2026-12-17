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

## Hand-off (save point, usage limit)
- Done, committed: shared layer (`src/lib/client/project-views-running.ts`, `src/lib/view/project-views-model.ts`);
  10 Metrics (`metrics/**`, `project-views-metrics.ts`); 07 Overview (`overview/{page,overview-screen,overview-parts}.tsx`,
  `project-views-overview.ts`). Both typecheck/eslint/vitest clean on their paths; status `built`.
- In progress (workers stopped mid-way, saved as-is): 27 Alerts (`overview/alerts/*`, `project-views-alerts.ts`; worker
  said its typecheck passed, lint/screens not done, no tests yet); 09 Logs (`logs/*`, `project-views-logs.ts`,
  `src/lib/client/project-views-logs.ts`; built, screenshots/tests not done). Not reviewed by the lead.
- Next: review 27 and 09 against frames, add their tests, run full typecheck/lint/test, fill the status table,
  shared requests below, report to orchestrator. Wait for F-shell/F-canvas merge before `verified`.
- Shared requests to record: StatTile `role="radio"` option; Select icon slot; PageHeader phone actions on title row
  / full width.

## Shared requests

## Decisions taken (where the map left a choice)

- Tables on 07 and 27 show **real** status (D6 via `serviceStatus` over the simulated health payload, with the
  Simulated label). "Slow" from the `health.status` stub is not mixed into real tables.
- The tiles' subject ("API") is the first service whose kind reads "API service", else the first web service
  (`primaryServiceId`).
- `/p/[slug]/observe` is left untouched and working (D16); the redirect to `/logs` is the orchestrator's in Wave 2.

## Verification

## Integration takeover, original design page 0:1
Salvaged Overview, Metrics, Alerts and Logs together. Alert-to-Log navigation now respects the alert start timestamp, preserves environment/service when clearing the filter, and distinguishes an empty time window from connection/loading states. Provider provenance resets on switching feeds. Regression cases in `tests/redesign/project-views/{alerts,logs}.test.ts` cover the alert timeline, filtering, SSE replays, older/unavailable entries, and URL state. Actual simulator output remains labelled, and a real role/operation is required for real writes. Original frame IDs: 07 4:1191–94, 09 4:1203–06, 10 4:1209–12, 27 4:1337–40. Integrated browser verification is pending.
