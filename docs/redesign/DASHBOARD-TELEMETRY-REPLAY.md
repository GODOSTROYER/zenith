# Dashboard telemetry and billing boundaries

The redesigned Metrics, Logs, Overview, and alert metric panes use the
workspace-scoped dashboard observability GET. No source is connected by
default. A measured zero, a missing sample, a stale sample, a refused read and
a failed read are different states. The new route does not invoke existing
provider brokers, alert evaluation or delivery systems.

## Local replay

Replay only uses the local file-store demo. It requires a development or test
process, explicit demo mode plus dashboard replay opt-in, no Supabase or
serverless configuration, and an environment **and** a workspace connection
of kind sandbox. Existing staging and production records are not replay
targets, even on a sandbox connection.

With those conditions satisfied, set
`ZENITH_DASHBOARD_TELEMETRY_REPLAY=1` and place synthetic fixture data in
`dashboard-observability.json` under the disposable data directory. Write
the fixture atomically and do not copy real logs or credentials into it. The
fixture format is version 1:

- `scope`: exact `workspaceId`, `projectId`, `environmentId`, `revisionId`
  of the deployed sandbox revision; the endpoint resolves these server-side.
- `state`: `recorded`, `forbidden`, or `failed`.
- `metrics`: rows with `serviceId`, `origin`, `metric`, ISO timestamp `t`
  and numeric value `v`. CPU and error rate are percentages, p95 is in ms;
  gateway rows are deliberately excluded from per-service charts.
- `logs`: rows with unique `id`, `serviceId`, ISO timestamp `ts`, `level`
  (`info`, `warn`, `error`) and `message`. Replay returns bounded pages,
  strips recognizable secrets, and never fills missing log IDs from examples.

Alerts can preview a threshold against the selected service’s latest fresh
sample. No rule is saved, no incident is created, and no message is sent. The
existing alert engine and per-environment budget rules are unchanged. Run
`tests/redesign/dashboard-observability/route.test.ts` for the executable
test setup and evidence, not a staging setup recipe.

## Billing

The redesigned billing page does not request card metadata or workspace
spend settings, offer provider checkout, or fabricate invoice details. It
retains project cost estimates and directs users to the existing
per-environment budgets. A test-provider pilot, card replacement, invoice
audience and workspace spend signal are deferred. No legacy payment or
invoice route gained an authorization or capability from this change.
