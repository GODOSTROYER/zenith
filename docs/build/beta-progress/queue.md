# queue: a reviewed Deploy click becomes one durable deployment

Branch `claude/beta-queue`. The contract is [GUIDED-DEPLOY-CONTRACT.md](../../GUIDED-DEPLOY-CONTRACT.md).

## Done

- Migration `0034`: life cycle, lease and fence, limits, operator controls. 0032 is unchanged. No platform migration was needed.
- One consumer (`src/lib/bridge/reviewed-dispatch.ts`) through the existing proposal, approval and start intent.
- `deploy.apply` and `deploy.rollback` reserve on Postgres under the private profile; approve and cancel act on the reservation.
- `ZENITH_CLOUD_DISPATCH` is merged into this branch. Off: reserved, reported as on hold, cancellable. On: starts need the stored reservation.
- The durable relay reads the stored reservation (`src/lib/controlplane/outbox/temporal.ts`).
- Operator route `/api/admin/ops/reviewed-deployments`: list, limits, release.
- Ordinary deployments write their record before the proposal; `repairUnboundDeployments` finishes an interrupted one.

- `runner-reaper` runs `reviewedDeploymentPass` after the relay, so an interrupted reservation continues without another click.
- Expiry, AWS inventory, size limits, the operator pause and the GitHub import are checked at the click and again right before the start.
- The reviewed AWS target is stored with the reservation and compared again by the dispatcher and by the worker.
- `deploy.rollback` asks for the recorded release of that revision, in the plan and at the click.
- A deployment that ran keeps its place in the limits until a confirmed teardown. A failed first deployment can be torn down.
- A teardown and a reservation of the same environment exclude each other.
- A held deployment reads "On hold", without a running dot.

## Next

- A teardown after an operation without a confirmed result: prepared on `claude/beta-teardown-unconfirmed`, with platform migration 73. It
  changes the cleanup barrier, so it needs its own review. Until then such an environment stays closed to teardown.

## Proven

See the table in the contract for what is real in each.

Local results, 2026-12-27, PostgreSQL 16.16 and Temporal server 1.33.0. No cloud and no execution worker took part.

- `scripts/reviewed-deployment-live.mjs`: 21 of 21. Two processes racing one review give one reservation, one operation and one
  workflow. Processes ended with `SIGKILL` before the claim, after it, before the operation was recorded, after the start was
  authorized, after Temporal accepted it, after it was acknowledged, and before settling: another process finished each, with
  one workflow. A lost acknowledgement was read back to the same run. An operator could not release a start while its operation
  or workflow could still act.
- `scripts/reviewed-deployment-postgres.mjs`: 25 of 25. Races and limits on separate connections, no partial writes, privileges,
  workspace scope.
- `tests/bridge/**`: on PGlite with a fake workflow gateway.

## Good to know

- Under the default policy a staging deploy waits for one approval after the Deploy click: staging autonomy is 3 and deploy
  needs 4, and even one small web service is estimated at about $64 a month, above the $50 approval threshold. One editor may
  approve, the requester included. Whether the beta wants that second click is a product decision.
- The start needs `ZENITH_CONTROL_SIGNING_JWK`. Without it a reservation stays held as "deferred", with the reason in the log.

## Only a live run can prove

- A worker executing the started workflow against AWS, and its projection racing the settlement.
- Supabase's own PostgREST, roles and pooler; Temporal Cloud or the self-hosted cluster with TLS.
- That the limits suit the account's real quotas and budget.
