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

## Shared store: one click, one reservation

With `ZENITH_BETA_PROFILE=aws-private` and `ZENITH_STORE=postgres`, `deploy.apply` and `deploy.rollback` on a connected AWS
environment never start anything themselves. They reserve, and one consumer takes the reservation through the existing
pipeline: broker proposal, approval, `beginExecution`, durable start intent
([WORKFLOW-START-INTENTS.md](platform/operations/WORKFLOW-START-INTENTS.md)). There is no second pipeline.

Migration `0032_reviewed_deployment_outbox.sql` holds the reservation; `0034_reviewed_deployment_lifecycle.sql` adds its life
cycle, limits and operator controls. Tables are readable by nobody; only `service_role` may call the functions.

### Reserving

The storage adapter compares the review token with its unchanged loaded snapshot before it produces version witnesses. One
transaction then locks and checks the limits, membership, connection, project and environment rows, the reviewed versions, the
serving revision and the target. Revision, manifest, deployment, the environment's active deployment, the reservation and the
change-feed bump commit or roll back together. A stale review or an exhausted limit writes nothing.

Deployment and revision ids derive from the workspace, project, environment and review token, and the operation's idempotency
key derives from the deployment id. Pressing Deploy twice, from two processes, or after a lost response gives the same
deployment. The token includes the environment's latest deployment, so a review after an ended deployment gets a new one.

### Life cycle

| State | Meaning | Leaves when |
| --- | --- | --- |
| `held` | Reserved. Nothing started. `wait_reason` says why: dispatch off, waiting for approval, an approved teardown, a temporary stop (below), the GitHub import no longer confirmed or readable, deferred | claimed, cancelled, released (also after `hold_ttl_seconds`) |
| `claimed` | One consumer holds a lease and a fence number | the step ends, or the lease lapses and another consumer continues |
| `dispatched` | Temporal's acknowledgement of the start is on record | the platform operation ends |
| `uncertain` | A start may have been accepted and nobody can confirm it. It is only read back | the original start is read back, the operation ends, or an operator releases it |
| `settled` | The operation ended: `succeeded`, `failed` or `cancelled` | final |
| `cancelled`, `released` | Ended before a start, or closed by an operator | final |

Every final state records a reason and who ended it, and frees the environment in the same transaction. Requester access,
connection and target are checked again when the start is authorized. A cancellation and a start compete on that one row, so
exactly one wins.

What the check at the start finds decides what happens to the reservation:

| Found | The reservation |
| --- | --- |
| Environment expired or without an expiry, AWS inventory missing, unreadable or over an hour old, permission check too old, over the size limits | waits with that reason and starts by itself once it has passed. It can be cancelled, and ends after `hold_ttl_seconds` |
| Approver is no longer an admin | that approval is dropped and another admin has to approve. The platform operation's own approval never replaces it |
| Platform operation approved, but its approval no longer satisfies the policy | released as `approval_lapsed`: the ledger takes no second approval for it, so the change is reviewed again |
| Requester lost access, or anything shown in the review changed: environment class, name, region, domain, policies, connection, manifest, AWS account or binding version | released; the operation is closed first |

An operation reopened after a restore waits for its new approval like the first one, and starts from it.

An approval is not taken while cloud dispatch is off. The execution worker compares the AWS target once more before its first
deploy session, and changes nothing when the reservation has ended.

An unconfirmed start stays `running` in the platform ledger while its lease stands. In that time the durable relay reads the
original start back, or resends the identical request that Temporal deduplicates. When the lease lapses the operation becomes
`uncertain`, which is final there: nothing is sent again. If the retained start shows that no attempt was ever made, the
reservation ends as not started. A start that came back in a restore cannot show that, so it stays `uncertain`.

### Teardown of the same environment

Teardowns live in the platform ledger and reservations in the product store, so no single transaction covers both. A reservation
therefore records the latest teardown that ever began in its environment, by operation id. The two are compared again at the
start, without comparing clocks.

| The ledger shows | A new deployment or rollback | A reservation that has not started |
| --- | --- | --- |
| A teardown is approved or running | refused, in the plan and in execute | waits as `teardown_active` |
| Another teardown than the recorded one began, and ended with any result | reserved, and records that teardown | released as `target_changed`; the operation is closed first |
| The last teardown has no confirmed result, and no change was confirmed since | refused until an operator has looked | released, as above |
| The environment was torn down and its record still names the old revision | refused until the scheduled pass has cleared the record | released, as above |
| Nothing readable | refused | does not start; tried again |

The ledger decides once more in the transaction that claims the deployment's operation. It locks the teardowns that wait for an
approval or a start, then refuses the claim if one is approved or began. If the teardown's approval commits first, the deployment
does not start. If the claim commits first, the deployment runs and holds the environment lease, and the worker refuses the
teardown before it changes anything; it can be reviewed again after the deployment.

An approved teardown never waits for a reservation: it starts, and the reservation ends. Reviewing or proposing a new teardown
is refused while a deployment is reserved. The reservation can be cancelled at any time and ends by itself after
`hold_ttl_seconds`. An approved teardown that nobody starts stops counting when its approval period ends, or when it is cancelled.

An operation without a confirmed result, a deployment an operator released or an earlier teardown, does not stop a later teardown
for good. It stops counting for teardowns alone once it provably cannot act: it ended in the ledger and no restore had to judge it,
nobody holds the environment lease, and the earlier-writer inventory settled, which needs a closed workflow and expired
credentials. Until then, and when any of that cannot be read, a teardown is refused. New deployments stay refused after an
unconfirmed teardown until a later one is confirmed.

### Limits

Counted inside the reservation transaction under one lock, so two reservations can't both take the last place. Defaults:
3 workspaces, 5 running environments (2 per workspace), 5 deployments in progress (2 per workspace), one build (one per
workspace). An environment takes its place with its first reservation. A deployment that never started gives the place back at
once. One that ran keeps it, whether it succeeded or failed, until its resources are proven gone: the platform ledger has a
succeeded teardown that began after every other change there had ended, and no managed resource is still recorded. A change that
is proven never sent does not count as one, unless a restore had to judge its operation. The scheduled
pass then frees the place and clears the environment's deployed revision. With nothing deployed, a teardown compiles the revision
of the latest deployment that ran there and recorded resources, by the ledger, plus every resource still recorded; with no such
deployment it refuses, and the environment can be deleted. The same proof lets an environment be deleted after a confirmed
teardown, also when no resource was ever recorded. A reservation that needs a build holds its build place
from the moment it is reserved. A rollback is never refused for want of a place, so it may be a second build.

### Cloud dispatch

`ZENITH_CLOUD_DISPATCH` is separate from the profile. While it is off, a deploy can be reserved, is reported as on hold with
nothing started, and can be cancelled. Turning it on lets the next pass start what is still held. A start is accepted only with
the stored reservation whose workspace, project, environment, deployment and revision all match it.

### Operator

`/api/admin/ops/reviewed-deployments` (platform operators; writes need the same origin and step-up):

- `GET` lists reservations and the current limits. `?open=1` keeps the unfinished ones.
- `PUT` changes limits by version.
- `POST {workspaceId, deploymentId, note}` releases a reservation. It is refused while the platform operation may still act,
  while the workflow runs, and when Temporal gives no answer. It asks about the workflow named in the retained start, whose id
  carries the recovery epoch after a restore. It says nothing about the cloud account: inspect that first.

### Schedule

`reviewedDeploymentPass()` (`src/lib/bridge/reviewed-pass.ts`) continues interrupted reservations, settles ended ones and
closes operations a cancellation left behind. It also finishes ordinary deployments that stopped between their record and their
platform operation, after ten minutes; one whose operation already ended ends with that outcome, a minute later so that the
worker's own record comes first, and one whose author can no longer deploy is ended, operation first. One whose operation ended
without a confirmed result stays open and says so, unless its start was never sent. A record that cannot be
repaired is counted as failed and leaves the others their turn. Last, it frees places after confirmed teardowns. A click runs the same consumer for its own reservation; other recovery needs the schedule.

## What is proven, and how

| Proof | Command | Real | Not real |
| --- | --- | --- | --- |
| Transactions, races, limits, fencing, privileges | `ZENITH_REVIEWED_FIXTURE_PG_BIN=/path/to/postgres/bin node scripts/reviewed-deployment-postgres.mjs` | PostgreSQL 16, separate connections | killed processes are lapsed leases |
| Whole click, killed processes, lost acknowledgement | `ZENITH_REVIEWED_FIXTURE_PG_BIN=/path/to/postgres/bin node scripts/reviewed-deployment-live.mjs` | PostgreSQL 16 with every migration, PostgREST, Temporal dev server, separate processes ended by `SIGKILL` | no worker, no cloud; the connection's stored check results and the inventory reading are written by the fixture, and worker readiness is given |
| Every branch of the consumer, approval, rollback, operator rules | `npx vitest run tests/bridge/reviewed-dispatch.test.ts` | actions, SQL (PGlite), broker | workflow gateway and start evidence |

Both scripts create and delete only their own temporary cluster and never accept a database URL.

## AWS release gate (unchanged)

None of this is a cloud proof. Before dispatch is turned on for a customer: apply the migrations to staging, run the schedule
there, and exercise one deployment end to end with explicit approval, provider scope and a spend cap. Health and link fields in
the product store do not prove AWS roles, admission, artifact readiness or budget.
