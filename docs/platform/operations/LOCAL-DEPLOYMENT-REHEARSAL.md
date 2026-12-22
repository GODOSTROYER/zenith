# Local deployment queue rehearsal

Written against branch `review/zenith-dashboard-stubs`, guide input at `821f5873a07ecdc36fe4aaa06065d52058af3367`. Source documentation only; deployment and recovery acceptance remain separately recorded.

Run from the review checkout:

```sh
npm test -- tests/execution/deployment-queue-rehearsal.test.ts
```

The test-only harness creates a private temporary SQLite database and a synthetic
worker journal. It does not read or mutate the Zenith product store, open PostgreSQL
or Temporal, build an image, start a deployment, or call any provider. Every intent
is explicitly labeled `local-rehearsal`. The AWS hold and migration 0032 are unchanged.

| Boundary | Behavior exercised |
| --- | --- |
| Review | Separate handles recover the same intent and operation on replay; a changed input or another unsettled review for that environment is refused. |
| Claim | One handle owns the claim. The attempt fence rejects late workers, even when a worker name is reused. |
| Before delivery | A fenced, known-unsent attempt may back off and retry with the same operation identity. Unsent leases can expire. Max attempts ends in failure. |
| At delivery | The uncertainty marker is committed before the separately recorded synthetic worker acceptance. Missing observation never permits retry or a second environment writer. Losing an acceptance response does not lose the operation identity. |
| Settlement | Only the matching synthetic worker journal can move the intent to running or to a terminal result. |
| Cancellation | Before the handoff boundary it wins immediately. Later it is a request until the observed worker outcome settles it; a true completion is not relabeled as cancellation. |
| Scope | Identical review/environment coordinates in another workspace do not allow read, cancel, acceptance, or settlement. |

SQLite is a fixture for durable state across independently opened handles and lost
responses, not a claim about PostgreSQL locking or authenticated actor/worker
authorization. It has no real budget policy, secrets, build artifacts, or cleanup.
Next: apply the lifecycle checks to the product outbox with verified live authority
and shared PostgreSQL transactions; use two separate database connections and
reconcile against a bound Temporal worker instead of fixture observations. Only an
approved live test can demonstrate real dispatch, cancellation, or deployment.

## PostgreSQL evaluator: exact held receipt to synthetic worker readback

The optional evaluator in `scripts/ops/fixtures/reviewed-queue/` runs against **a fresh disposable database only**. It is not a migration. No application, dashboard, worker, or API imports it. It models the boundary between a held product reservation and a separate worker without copying a fake success into product history.

```sh
npm test -- tests/execution/reviewed-queue-postgres-evaluator.test.ts
# Independent sockets and real row locks, using local PostgreSQL binaries:
ZENITH_REVIEWED_FIXTURE_PG_BIN=/absolute/path/to/postgres/bin \
  node scripts/reviewed-deployment-postgres.mjs --with-queue
```

The first command uses embedded PostgreSQL. The second starts a new, uniquely marked loopback cluster and removes it when finished; it takes no existing connection URL. Without `--with-queue` the existing held-only tests run unchanged.

- **Admission:** the job must match an actual 0032 held row in the disposable database (workspace, project, environment, review token, deployment, revision). The local driver must separately permit that receipt. A current editor/admin, healthy matching connection, unchanged versions, and the same active deployment are rechecked. The product `service_role` cannot access the evaluator. Replays return the same operation ID rather than a new job.
- **Claim and retry:** a single database transaction reserves the global work slot and records the worker, attempt UUID, monotonic fence and 30-second lease. A competing session skips a locked slot. Only a known-unsent, expired lease can be released and retried, after bounded backoff, at most three claims. Old attempts cannot hand off, even if the worker name is reused.
- **Uncertain delivery:** a valid claim atomically enters `uncertain` before the simulated handoff. A revoked or currently locked authority row refuses handoff. Missing acknowledgement or a missing start observation never releases the slot. An accepted event changes only the evaluator to `running`; only a matching terminal event for the same run releases the slot. Evidence for another worker, attempt, revision or workspace cannot settle it. A completed evaluation leaves product history **held/planning**, with no URL, build, or deployment.
- **What remains:** this fixture reserves one concurrency slot, not currency or a live spend allowance. It is not a trusted Temporal or AWS journal, live permission check, proof of a build, or evidence that an HTTPS revision is serving. No cross-authority transaction is implied. Missing evidence intentionally holds capacity; a real worker-side immutable identity, production recovery/cancellation and operations policy, quotas, and separately approved provider proof are still needed.
