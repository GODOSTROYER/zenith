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

## Next

- Wire the evidence stream's rollback decision into `deploy.rollback` when its Request arrives.

## Requests

1. **`src/lib/platform/critical-jobs.ts` (no owner). Needed for recovery without another click.** In `"runner-reaper"`, after the relay:
   ```ts
   const { reviewedDeploymentPass } = await import("@/lib/bridge/reviewed-pass");
   const reviewed = await reviewedDeploymentPass({ limit: 10 }).catch(() => null);
   ```
   and add `...(reviewed ? { reviewedClaimed: reviewed.claimed, reviewedSettled: reviewed.settled, reviewedUncertain: reviewed.uncertain, repaired: reviewed.repaired } : { reviewedFailed: 1 })` to `counts`.
   Until then only a click on the same environment moves an interrupted reservation.
2. **`src/app/(product)/p/[slug]/deploys/status.ts` (no owner).** A held deployment has status `planning` and the screen says
   "Planning" with a running dot. First line of `deploymentBadge`, taking `Pick<Deployment, "status" | "guidedReviewHeld">`:
   `if (d.guidedReviewHeld && d.status === "planning") return { tone: "idle", label: "On hold" };`
   `deploys/revision-card.tsx` line 57: use `deploymentBadge(d, false).label` instead of `STATUS_LABEL[d.status]`.
   `src/lib/view/setup-deploy.ts`: the deploying state needs the same check ("On hold", tone `idle`, not moving).
   The action's own answer, the review card and the cancel dialog already say so.
3. **guardrails:** an environment takes a place in the limits until its row is removed or `deployed_revision_id` is cleared.
   Teardown must clear it once the resources are proven gone.
4. **orchestrator:** regenerate `docs/ops/ENV-INVENTORY.md` if needed; this stream adds no variable.

## Proven

See the table in the contract for what is real in each.

Local results, 2026-12-25, PostgreSQL 16.15 and Temporal server 1.33.0. No cloud and no execution worker took part.

- `scripts/reviewed-deployment-live.mjs`: 18 of 18 on 2026-12-27 (PostgreSQL 16.16), with this branch and the recovery branch merged. Two processes racing one review give one reservation, one operation and one
  workflow. Processes ended with `SIGKILL` before the claim, after it, before the operation was recorded, after the start was
  authorized, after Temporal accepted it, after it was acknowledged, and before settling: another process finished each, with
  one workflow. A lost acknowledgement was read back to the same run. An operator could not release a start while its operation
  or workflow could still act.
- `scripts/reviewed-deployment-postgres.mjs`: 16 of 16. Races and limits on separate connections, no partial writes, privileges,
  workspace scope.
- `tests/bridge/reviewed-dispatch.test.ts`: 63 of 63 on PGlite with a fake workflow gateway.

## Good to know

- Under the default policy a staging deploy waits for one approval after the Deploy click: staging autonomy is 3 and deploy
  needs 4, and even one small web service is estimated at about $64 a month, above the $50 approval threshold. One editor may
  approve, the requester included. Whether the beta wants that second click is a product decision.
- The start needs `ZENITH_CONTROL_SIGNING_JWK`. Without it a reservation stays held as "deferred", with the reason in the log.

## Only a live run can prove

- A worker executing the started workflow against AWS, and its projection racing the settlement.
- Supabase's own PostgREST, roles and pooler; Temporal Cloud or the self-hosted cluster with TLS.
- That the limits suit the account's real quotas and budget.
