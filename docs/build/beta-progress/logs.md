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
3. **Build logs (in progress).** `src/lib/observability/build-logs.ts` copies the recorded CodeBuild run's stream into the
   deployment journal, with the position stored on every line. Server side and its tests are written; the client hook, docs and
   browser checks are next. The typecheck of items 2 to 4 has not finished locally.
4. **Metrics.** CPU, memory, request rate, p95 latency and error rate from CloudWatch, or a reason. A gap is a gap, not zero.

## Changed outside the ownership table (no other stream owns these)

`src/lib/alerts/index.ts`, `src/lib/actions/defs/navigator.ts`, `src/lib/server/boot.ts` (one type), `src/app/(product)/p/[slug]/observe/**`,
`src/app/(product)/p/[slug]/settings/environments/environment-card.tsx`, `src/app/api/projects/[id]/alerts/route.ts` (one string),
`src/app/api/environments/[id]/dashboard-observability/route.ts`, `src/lib/{view,client}/dashboard-observability.ts`,
`src/components/panels/incident/incident-chart.tsx`.

## Requests

- **aws-connect**, `src/lib/credentials/aws/session-policy.ts`, `logGroupPrefixes`: add `` `/zenith/${name}-` `` to the returned
  list. The compiler names groups `/zenith/zenith-<env>-<service>`; the list has only `/zenith/<env>/`. My reads pass their own
  exact-group policy, so only the agent and MCP log tools need this.

## Proven and how

- `tests/api/signal-honesty.test.ts`: eight non-Sandbox provider ids and a missing connection, over both routes, the generator
  and the alert rules. Local file store, no cloud.
- `tests/api/live-signals.test.ts`: the real routes over PGlite with mocked CloudWatch, ECS and load balancer clients: scoping,
  every state, paging, caps, caching per person, and a denial per route for another workspace.
- `tests/observability/log-text.test.ts`: redaction, including secrets split across events, terminal escapes and key blocks.
  Redaction lowers the chance that a printed secret is shown again; it is not a guarantee.

## Only a live run can prove

That the observe role and the derived session policies allow these exact reads, real ECS and CloudWatch response shapes and
delays, and account quotas.
