# First-service review and apply

The review card, the plan, and the apply share one SHA-256 receipt over the workspace,
project, immutable draft digest, environment, serving revision, connection, cloud
target and deployment policy. A receipt is not a grant. Roles, plan checks, approval
policy and ordinary deployment validation remain authoritative. With a stale card
the user must review again; there is no implicit replan-and-apply.

## Local single-writer rehearsal

The first confirm persists a receipt-derived revision **before** the local engine is
asked to start. A lost HTTP response or reopened browser uses the same intent. If
a deployment record exists, open that run (including a stopped run); do not start
another. If only the reservation survived, report uncertainty and inspect the stored
revision and deployment history. Do not delete the reservation to force a retry.
A deliberate retry of a failed deployment is the separate explicit retry operation.
This contract relies on a single long-lived owner of the file store. It is not a
cross-replica lock or a claim about crash consistency after disk loss.

## Shared product reservation (held only)

Product migration `0032_reviewed_deployment_outbox.sql` adds an atomic private
RPC. The product store uses this authority for projects, immutable revisions,
deployments and the environment writer. This is not a second deployment store.
The existing guided Apply flow is unchanged. An explicitly invoked registered
`deploy.reserveReviewed` plan/execute action can now write the receipt **only**
under the shared Postgres store, `ZENITH_BETA_PROFILE=aws-private` and the
separate opt-in `ZENITH_REVIEWED_HOLDS=1`. Leave holds off by default. Use the
review token returned by plan, not user-generated resource IDs or a client cost
estimate. This operation is not Deploy and it does not start a build or worker.
Apply 0032, 0034 and 0035 only to an authorized isolated Postgres instance; neither
migration nor this flag is permission to access AWS.

The server storage adapter compares review tokens against its unchanged loaded
product snapshot before producing version witnesses; an unsaved or obsolete
snapshot is readback-only. The RPC locks current membership, connection, project
and environment rows in one transaction and checks the current member can edit,
the reviewed row versions, the serving revision, and the connected AWS target and
policy. It copies the locked working manifest into the product revision store.
Revision, cold manifest, deployment identity, environment lease, held outbox
record, and product change-feed bump all commit or roll back together.

The receipt persists past HTTP/process lifetime, including if the draft changes.
The same requester and review recover the same IDs, not a new operation. A pending
receipt can't be bypassed by clearing the displayed environment lease; a second
review in that environment is refused. An unconfirmed response is not a refusal
to commit and is not permission to send with a new key. Legacy workflow startup
and approval refuse a held projection independently of the beta profile. The
execution product port also refuses to load the held revision, report progress
or commit deployment outcomes against it.

Product migration `0034_cancel_reviewed_hold.sql` lets the original requester
(still an editor) or a current workspace admin release a *provably unstarted*
reservation through `deploy.cancel`. The database locks and verifies the exact
receipt, deployment and environment, checks the previous serving revision and
rejects existing cold execution events, hot steps/outputs, handoff evidence or unexpected metadata. A database trigger refuses new execution events for held or cancelled receipts. Matching negative evidence
releases only that writer and retains a terminal receipt; retries cannot allocate
another operation. A lost response means reload and retry the same identity.
Any mismatched ownership, changed writer, or ambiguous execution requires
reconciliation. The isolated queue evaluator covers claim/fence/retry handoffs
with synthetic receipts only; no real provider worker is connected.

## AWS release gate (unchanged)

With `ZENITH_BETA_PROFILE=aws-private` fresh real-cloud proposals and workflow
starts remain blocked. Existing deployment reads and cancellation are separate.
The held transaction checks **product** state only. Storing the approval policy
does not approve a cloud operation; health/link fields in the product row do not
prove the AWS roles, platform link, execution admission, policy authorization,
artifact readiness, or a chargeable operation's budget.

Before lifting the gate:

1. Implement a separate authorized, durable release and post-handoff reconciliation lifecycle for
   held commands. Revalidate the reviewed product identities and current platform
   authorization, budget and pinned source/artifact. A held command must not
   become dispatchable by calling a legacy bridge function, toggling a profile,
   clearing the lease, or retrying after an unknown commit.
2. Use the reserved deployment/revision IDs, durable broker idempotency and the
   same operation/workflow identity on every retry. Reconcile real worker history
   before any later start or final settlement; don't mint a new ID after uncertainty.
3. Exercise duplicate confirms, distinct concurrent intents, separate PostgreSQL
   connections, process loss around every commit/delivery boundary, and staging
   outbox recovery. The embedded SQL fixture exercises overlapping application
   proposals on one serialized database. The opt-in loopback rehearsal also
   checks separate PostgreSQL sockets, observes actual lock waits, and proves
   duplicate replay, competing writers, stale-draft refusal and pre-commit rollback:
   `ZENITH_REVIEWED_FIXTURE_PG_BIN=/path/to/postgres/bin node scripts/reviewed-deployment-postgres.mjs`.
   It creates and deletes only its own randomly marked temporary cluster and
   never accepts an existing database URL. Get explicit disposable-staging approval, provider scope and a spend cap before
   any real AWS test. This patch neither runs that test nor rolls out migration 0032.

The legacy broker's claim/idempotency machinery applies only **after** a durable
product manifest, writer and operation identity are established. It does not
replace the pre-dispatch product transaction.

## Optional local manifest preflight (no deploy)

Migration 0035 creates one validation job **within the reservation transaction**
for each new hold; it does not backfill old reservations. The separate,
loopback-only worker tick is `node scripts/ops/held-manifest-preflight.mjs --once`
with `ZENITH_BETA_PROFILE=aws-private`, `ZENITH_REVIEWED_HOLDS=1`,
`ZENITH_PREFLIGHT_WORKSPACE`, a local `SUPABASE_URL` and its test-only
`SUPABASE_SERVICE_ROLE_KEY`. Use only a disposable, authorized fixture.

Claims are per workspace, using the database clock and a 60-second lease with
a monotonic attempt fence. Lost leases can be reclaimed up to three times;
exhaustion requires inspection. Cancellation atomically invalidates the
validation lease. Completion under the same worker and fence is idempotent.
The verdict checks immutable snapshot identity, writer ownership and manifest
shape, reporting only counts or a reason. **Validated is not built, running,
healthy, deployed, or ready to dispatch.** No worker reads sources, transmits
environment values, moves a serving revision, or receives provider permissions.
Do not run against a live project or present this fixture as cloud evidence.
