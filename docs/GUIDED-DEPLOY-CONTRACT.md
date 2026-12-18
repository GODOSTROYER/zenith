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

## AWS release gate

With `ZENITH_BETA_PROFILE=aws-private`, new real-cloud proposal/start is held and
shared-store guided rehearsal is unavailable. Reads/cancellation of existing history
and installations outside that profile are not disabled. Build a transactional
admission point in the authoritative shared store before lifting this gate:

1. In one transaction, lock the target environment, check current workspace authorization,
   connection, immutable draft digest, serving revision and policy. Refuse changed inputs.
2. Write a unique non-expiring (workspace, project, environment, review) reservation,
   immutable revision, deployment identity and dispatch outbox atomically. Repeated requests
   return these records; another intent cannot acquire the active environment concurrently.
3. Run a retryable outbox consumer with that same identity. Link the platform operation and
   use its existing claim/Temporal workflow ID. Unknown outcomes are reconciled against
   authoritative operation and workflow history, never re-dispatched under a fresh ID.
4. In disposable staging, prove concurrent confirms across replicas, process death at each
   commit/dispatch boundary, policy changes during review, one workflow start, and readback
   after lost acknowledgements. Fresh approval and a spend cap precede any real AWS test.

The existing broker's durable idempotency and workflow claims apply **after** revision and
deployment IDs were chosen in the separate product store. They cannot atomically compare
that store's current draft or serving revision, so they are not a substitute for step 1.
