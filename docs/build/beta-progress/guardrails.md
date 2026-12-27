# Guardrails stream progress

## Done

1. **Environment expiry** (migration 0035): default lifetime, choice at creation, admin extension with audit, warnings, expiry, teardown review. Nothing is deleted.
2. **Size limits**: checked on every draft edit. `betaCeilingBlock` is exported for admission.
3. **AWS inventory**: owned, expired, orphaned, unknown, or unreadable. Runs from housekeeping through the observe role.
4. **Spend stop**: `deploy/aws-guardrails` and the signed endpoint `POST /api/internal/spend-alert`.
5. **Canary checker v2**: ownership mode, target, build, source commit and a per-mode isolation record, plus collectors for HTTPS and pause.
6. **Operator drill**: `docs/platform/operations/BETA-GUARDRAILS.md`, with a local rehearsal of the admission rules.

7. **Pause**: teardown, rollback and cancellation work while dispatch is paused. A rollback is recognised from the stored operation, so its callers did not change. Read-only maintenance still refuses every start.
8. **Deleting records**: `project.delete` and `env.delete` share one check, and refuse while an environment may still have cloud resources.
9. **Canary app**: `fixtures/canary-app`, with deployment steps in its README.
10. **Expiry on screen**: the environments list, the environment page, the environment menu and project settings show expiry and the next step. The list and the environment page also show an open teardown review.

Still to wire: expiry, inventory and the size limits do not stop a deployment at admission yet. The change and its tests are ready in `guardrails-wiring.patch`, waiting for the queue stream's work to be merged.

## Requests

1. **Wiring at admission** (this stream applies it after the queue stream is merged): `git apply docs/build/beta-progress/guardrails-wiring.patch`, then delete the patch. It touches `supabase/migrations/0034_reviewed_deployment_lifecycle.sql`, `src/lib/db/pg/reviewed-deployment.ts`, `src/lib/bridge/{reviewed-reserve,lifecycle}.ts`, `src/lib/actions/defs/deploy.ts` and two test files. 0035 must be applied with 0034. `scripts/reviewed-deployment-postgres.mjs` and the live review scenarios then need an expiry date and an inventory reading in their fixtures.
2. **orchestrator**: run `node scripts/ops/env-inventory.mjs --write` (new `ZENITH_SPEND_ALERT_TOPIC_ARNS` and `ZENITH_FIXTURE_PG_BIN`); `tests/ops/env-inventory.test.ts` fails on this branch until then. In `tests/ci/platform-coverage.test.ts`, queue and this branch both change the migration slice; with 0034, 0035 and 0039 it is `-21`.
3. **installer**: pass `ZENITH_SPEND_ALERT_TOPIC_ARNS` to the web app. The host needs outbound HTTPS to `sns.<region>.amazonaws.com`.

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
- **Pause drill**: product actions, broker and admission on in-memory PostgreSQL, with a fake workflow engine and a fake destroy plan. It fails without the admission change.
- **Wiring patch**: applied to a scratch merge of this branch and the queue stream (4829689c). The reviewed deployment tests pass with seven new cases: expired, unreadable and stale inventory, a waiting reservation, both size checks, and rollback. In-memory PostgreSQL only.
- **Canary app**: a real Node process on loopback, read with the collector's own parser. No image was built.
- **Types** checked for this stream's paths only, not the whole project.

## What only a live run can prove

- AWS sends the alert, how late, and that Budgets attaches the deny policy to the deploy roles.
- AWS's own policy evaluation during a real teardown and rollback with the policy attached.
- A real SNS subscription and certificate; that the observe role can list tags; which resources the tagging API leaves out.
- The operator drill, and both canary runs.

## Decided

The defaults stand for the beta: 7 days, 14 days per extension, warnings at 48 and 12 hours, inventory no older than 60 minutes, and `BETA_CEILINGS`. Expiry warnings stay in the app. A rollback that must recreate a paid resource is refused under the deny policy.
