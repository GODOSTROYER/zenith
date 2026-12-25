# Guardrails stream progress

## Done

1. **Environment expiry** (migration 0035): default lifetime, choice at creation, admin extension with audit, warnings, expiry, teardown review. Nothing is deleted.
2. **Size limits**: checked on every draft edit. `betaCeilingBlock` is exported for admission.
3. **AWS inventory**: owned, expired, orphaned, unknown, or unreadable. Runs from housekeeping through the observe role.
4. **Spend stop**: `deploy/aws-guardrails` and the signed endpoint `POST /api/internal/spend-alert`.
5. **Canary checker v2**: ownership mode, target, build, source commit and a per-mode isolation record, plus collectors for HTTPS and pause.
6. **Operator drill**: `docs/platform/operations/BETA-GUARDRAILS.md`, with a local rehearsal of the admission rules.

Until requests 1 to 3 are wired, expiry, inventory and the size limits do not stop a deployment at admission, and a pause also refuses teardown and rollback.

## Requests

1. **queue**, `supabase/migrations/0034_reviewed_deployment_lifecycle.sql`. After the `target_unavailable` return in `zenith_hold_reviewed_deployment`:

   ```sql
   if reservation_kind = 'deploy' and public.zenith_environment_start_block(w, e) is not null then
     return jsonb_build_object('outcome', 'start_blocked', 'reason', public.zenith_environment_start_block(w, e));
   end if;
   ```

   After the `target_changed` return in the `authorize` step of `zenith_advance_reviewed_deployment`:

   ```sql
   if o.kind = 'deploy' and public.zenith_environment_start_block(o.workspace_id, o.environment_id) is not null then
     return jsonb_build_object('outcome', 'refused', 'reason', public.zenith_environment_start_block(o.workspace_id, o.environment_id));
   end if;
   ```

   Reasons: `environment_missing`, `lifetime_missing`, `environment_expired`, `inventory_missing`, `inventory_unreadable`, `inventory_stale`. Add `start_blocked` to the receipt schema and to `answerReservation`. The dispatcher already defers an unknown refusal and tries again. Tests that load 0034 alone must also load 0035.
2. **queue**, size limits at admission, for deploys and not rollbacks: `betaCeilingBlock(manifest)` from `@/lib/env-lifetime/ceilings` returns a message or `undefined`. Call it with the working manifest before the hold, and with the revision's manifest in `start` in `src/lib/bridge/lifecycle.ts`, before `assertDispatchAdmitted`. `environmentLifetimeBlock(env, connection, Date.now(), awsPrivateBetaEnabled())` from `@/lib/env-lifetime/lifetime` gives the same early answer in `deploy.plan`.
3. **queue**, `src/lib/ops/admission.ts`: add `"rollback"` to `DispatchKind`, and replace the `assertDispatchAllowed(...)` line with

   ```ts
   const state = await currentMaintenance(rt);
   if (!startsWhilePaused(state.mode, input.kind)) assertDispatchAllowed(state, input.workspaceId);
   ```

   (`startsWhilePaused` from `@/lib/env-lifetime/pause`). In `src/lib/bridge/lifecycle.ts`, pass `kind: op.capability === "deployment.rollback" ? "rollback" : "deploy"`. In `tests/ops/admission.test.ts`, the "pauses new dispatch" case uses `destroy` for both modes; use `deploy` for `dispatch_paused`. Then remove the pause rule from `start` in `tests/env-lifetime/pause-drill.test.ts`, so the drill uses admission alone.
4. **orchestrator**: run `node scripts/ops/env-inventory.mjs --write` (new `ZENITH_SPEND_ALERT_TOPIC_ARNS` and `ZENITH_FIXTURE_PG_BIN`); `tests/ops/env-inventory.test.ts` fails on this branch until then. In `tests/ci/platform-coverage.test.ts`, queue and this branch both change the migration slice; with 0034 and 0035 it is `-20`.
5. **installer**: pass `ZENITH_SPEND_ALERT_TOPIC_ARNS` to the web app. The host needs outbound HTTPS to `sns.<region>.amazonaws.com`.
6. **Owner of `project.delete`** (`src/lib/actions/defs/project.ts`): it can remove an environment record while resources remain. The inventory then reports them as orphaned. `liveResourceBlock` in `src/lib/actions/defs/env.ts` is the check `env.delete` uses.
7. **evidence / canary app**: serve `x-zenith-canary-revision` or the matching `<meta>` tag.

Small edits in files without an owner: `src/lib/actions/defs/{_shared,project,project-analysis,project-manifest,reviewed-draft}.ts`, `src/lib/actions/defs/system/shared.ts`, `src/lib/domain/types.ts`, environment settings screens, `scripts/ci/gate-manifest.mjs` (one entry), `.env.local.example`.

## Exports

- `zenith_environment_start_block(workspace, environment)` (SQL, service role only)
- `@/lib/env-lifetime/ceilings`: `betaCeilingBlock`, `betaCeilingEditBlock`, `BETA_CEILINGS`
- `@/lib/env-lifetime/lifetime`: `environmentLifetimeBlock`, `environmentLifetime`
- `@/lib/env-lifetime/sweep`: `openTeardownReviews`; `@/lib/env-lifetime/inventory-job`: `storedInventory`
- `@/lib/env-lifetime/pause`: `startsWhilePaused`

## What was proven and how

- **Real PostgreSQL 16** (`scripts/ops/beta-lifetime-postgres.mjs`): two workers racing over 25 environments for 10 rounds, a worker stopped before commit, every start refusal, function permissions, and the operator report.
- **In-memory PostgreSQL**: migration 0035, housekeeping, one pause per alert, the pause drill.
- **Mocked AWS**: inventory pagination, denied first and later pages, a denied region, throttling, malformed and endless pages.
- **Real signature check, local certificate**: SNS messages. **Local HTTPS server**: the canary collector.
- **OpenTofu 1.12.5 with the real provider schema**: `validate`, and `test` with a mocked provider. **Offline policy evaluation** against `deploy/aws`: every deleting action and the rollback actions stay allowed; paid creation is denied.
- Request 1 was only loaded: patched 0034 and 0035 apply together in memory. Its refusals were not run through a reservation. Request 3's admission change was tried locally and removed: the drill passed with admission alone, and one existing test needed the change named there.
- **Types** checked for this stream's paths only, not the whole project.

## What only a live run can prove

- AWS sends the alert, how late, and that Budgets attaches the deny policy to the deploy roles.
- AWS's own policy evaluation during a real teardown and rollback with the policy attached.
- A real SNS subscription and certificate; that the observe role can list tags; which resources the tagging API leaves out.
- The operator drill, and both canary runs.

## Open questions

- Are these defaults right: 7 days, 14 days per extension, warnings at 48 and 12 hours, inventory no older than 60 minutes, and the size limits in `BETA_CEILINGS`?
- Warnings are audit entries and a report command. Should they also be emailed?
