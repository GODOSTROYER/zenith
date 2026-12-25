# logs stream progress

## Done

1. **No generated output for a provider that is not the Sandbox.** `src/lib/logsim` answers only for an environment whose
   recorded connection is the Sandbox; a missing connection counts as unknown, not as Sandbox. `/api/health/:envId` and
   `/api/logs/:envId/:serviceId` return a typed reason (`src/lib/view/project-views-signals.ts`) for everything else, and the
   Observe, Alerts and Settings screens show it. Alert rules on health and replicas say "not checked", not "healthy".

2. **Runtime logs and health of a deployed AWS environment come from AWS.** `src/lib/observability/live.ts` makes one policy
   decision and one observe-role session per read; the graph, the connection and every native name come from Zenith's own
   records. Logs are paged newest first (`aws-log-pages.ts`), with a session policy limited to this environment's groups.
   Not yet, refused, throttled, revoked, not recorded and failed are separate states, each with a next step. Lines carry the
   revision that was live when they were written. Screens and routes: `/api/environments/:id/dashboard-observability`,
   `/api/logs/:envId/:serviceId`, `/api/health/:envId`.
3. **Build logs.** `src/lib/observability/build-logs.ts` copies the recorded CodeBuild run's stream into the deployment journal,
   with the position stored on every line. `GET /api/deployments/:id/logs` and the deployment event stream bring it up to date;
   `refreshBuildLogs(scope)` does the same for any other caller and never throws. Limits: `docs/beta-deployment-journal.md`.
4. **Metrics.** CPU, memory, request rate, p95 latency and error rate from CloudWatch, or a reason. A gap is a gap, not zero.

## Changed outside the ownership table (no other stream owns these)

`src/lib/alerts/index.ts`, `src/lib/actions/defs/navigator.ts`, `src/lib/server/boot.ts` (one type), `src/app/(product)/p/[slug]/observe/**`,
`src/app/(product)/p/[slug]/settings/environments/environment-card.tsx`, `src/app/api/projects/[id]/alerts/route.ts` (one string),
`src/app/api/environments/[id]/dashboard-observability/route.ts`, `src/lib/{view,client}/dashboard-observability.ts`,
`src/components/panels/incident/incident-chart.tsx`.

## Requests

- **Deploys screens**, `src/components/deploy/run/deployment-log-panel.tsx`: replace the `useJson` call with
  `const { snapshot, lines, note, error, loading, refresh, loadOlder } = useDeploymentLog(deploymentId, view)` from
  `@/lib/client/project-views-deployment-log`, pass `lines` to `LogViewer` without `maxLines={DEPLOYMENT_LOG_LIMIT}`, show a
  "Load older lines" button when `loadOlder` is set, and replace the fixed sentence "Full provider build output … aren't
  collected in this view" (no longer true for CodeBuild) with `{note}`.
- **Deploys screens**, `src/components/deploy/success-panel.tsx`: `/api/health/:envId` now has `unavailable` and leaves out
  `latencyMs` when it was not measured. Line 25: `latencyMs?: number`. Line 212: replace `` · ${h.latencyMs}ms `` with
  `` ${h.latencyMs === undefined ? "" : ` · ${h.latencyMs}ms`} ``. Show `health.unavailable.message` when it is set.
- **Workflow owners** (optional), the build wait in `src/lib/execution/images.ts`: call `refreshBuildLogs` between polls. Without it
  output is copied when someone opens the deployment, which works for as long as CloudWatch keeps the log (30 days).
- **aws-connect**, `src/lib/credentials/aws/session-policy.ts`, `logGroupPrefixes`: add `` `/zenith/${name}-` `` to the returned
  list. The compiler names groups `/zenith/zenith-<env>-<service>`; the list has only `/zenith/<env>/`. My reads pass their own
  exact-group policy, so only the agent and MCP log tools need this.

## Proven and how

- `tests/api/signal-honesty.test.ts`: eight non-Sandbox provider ids and a missing connection, over both routes, the generator
  and the alert rules. Local file store, no cloud.
- `tests/api/live-signals.test.ts`: the real routes over PGlite with mocked CloudWatch, ECS and load balancer clients: scoping,
  every state, paging, caps, caching per person, and a denial per route for another workspace.
- `tests/observability/log-text.test.ts`: redaction, including secrets split across events, terminal escapes and key blocks.
- `tests/observability/build-log-text.test.ts`, `tests/api/build-logs.test.ts`, `tests/db/build-log-journal.test.ts`: a restart
  after any line, collectors racing, secrets split at every position, head and tail limits, every state, workspace denial.
- `tests/client/deployment-log-hook.test.tsx`: the hook for Deploys screens.
- Browser, 80 full-page captures: logs, metrics, alerts, overview and Observe at 1440 and 390, light and dark, for the Sandbox, a
  real server answer without a platform store, and AWS data and AWS refusals mocked at the network. No overflow, no script or
  link from log text, no page error. The Deploys log panel was not checked: its wiring is a Request.
- Redaction lowers the chance that a printed secret is shown again; it is not a guarantee.

## Only a live run can prove

That CodeBuild names the stream after the build's UUID in `/aws/codebuild/<project>` and ends lines as documented, that the
observe role and the derived session policies allow these exact reads, real ECS and CloudWatch response shapes and
delays, and account quotas.

## Known limits

- Alert rules do not evaluate real AWS health yet. They say "not checked", and
  the Alerts screen does not say "All clear" while such a rule exists.
- Only CodeBuild output is collected.
