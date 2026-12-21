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
