# S5 — project views

Read [`README.md`](README.md) (the session playbook) and [`../PLAN.md`](../PLAN.md) first.

## Scope

Screens: **07 Overview**, **27 Alerts and health**, **09 Logs**, **10 Metrics**.
Map: `map/project-views.md` — sections 07, 09, 10, 27 (and "Shared chrome" for what the shell already gives you).

## You own (exclusive)

- `src/app/(product)/p/[slug]/{overview,logs,metrics}/**` (new) and `src/app/(product)/p/[slug]/observe/**` (existing; move what you reuse, leave the route working — D16)
- `src/lib/view/project-views-*.ts`, `src/lib/client/project-views-*.ts`
- Stub domains: `metrics`, `logs`, `health`, `notices`, `alerts`
- `tests/redesign/project-views/**` and any existing test that imports a file you own
- `docs/redesign/progress/S5-project-views.md`

Everything else is read-only (playbook §3).

## Suggested split (at most four workers at a time, all Opus)

| Worker | Screens | Notes |
| --- | --- | --- |
| A | 07 | Stat strip (example data, one chip for the strip), Services table (real services, real status via `serviceStatus`, real instances and per-service cost), Latest deployment card (real), notice card. Row → `?panel=service`. "Team access" → `/workspace/team`. |
| B | 27 | Ongoing alert card with chart, API metrics, recent alerts (real alert events and rules from `src/lib/alerts` where they exist), service health table, thresholds. |
| C | 09 | Logs from the real log endpoint (`/api/logs/[envId]` — sandbox logs are simulated and say so), filters by service / level / revision; merged query and per-entry detail on stubs. |
| D | 10 | Metric tiles + `TimeSeriesChart` with revision markers (real revisions for the markers, example data for the series), 1 hour / 24 hours. |

## Notes specific to this slice

- Status vocabulary per D6. Every runtime number that is not measured carries the example-data label; where the provider is the sandbox, health and logs carry "Simulated".
