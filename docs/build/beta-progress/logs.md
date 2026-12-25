# logs stream progress

## Done

1. **No generated output for a provider that is not the Sandbox.** `src/lib/logsim` answers only for an environment whose
   recorded connection is the Sandbox; a missing connection counts as unknown, not as Sandbox. `/api/health/:envId` and
   `/api/logs/:envId/:serviceId` return a typed reason (`src/lib/view/project-views-signals.ts`) for everything else, and the
   Observe, Alerts and Settings screens show it. Alert rules on health and replicas say "not checked", not "healthy".

## Changed outside the ownership table (no other stream owns these)

`src/lib/alerts/index.ts`, `src/lib/actions/defs/navigator.ts`, `src/lib/server/boot.ts` (one type), `src/app/(product)/p/[slug]/observe/**`,
`src/app/(product)/p/[slug]/settings/environments/environment-card.tsx`, `src/app/api/projects/[id]/alerts/route.ts` (one string).

## Proven and how

- `tests/api/signal-honesty.test.ts`: eight non-Sandbox provider ids and a missing connection, over both routes, the generator
  and the alert rules. Local file store, no cloud.
