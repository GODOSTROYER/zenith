# Guided AWS private beta: first disposable canary

Written against branch `review/zenith-dashboard-stubs`, guide input at `821f5873a07ecdc36fe4aaa06065d52058af3367`. Source documentation only; deployment and recovery acceptance remain separately recorded.

**Current decision: HOLD for live use.** This is a plan and an offline evidence checker for **one** approved, disposable, invite-only environment, one service with one application instance, synthetic data, and one real HTTPS origin. Nothing here creates an account, contacts AWS, changes maintenance, or deploys. Do not include confidential approval/evidence files in Git or public status pages.

A passing result is a narrow statement: a reviewer’s pinned records are complete, consistent with the approved scope, and fresh. It is **not** AWS authentication or a decision to merge, invite customers, use production, or incur charges.

## Before any live action: named decisions

| Who | What they supply (privately) | Without it |
|---|---|---|
| Scope owner | Separate written approval: isolated AWS account and region; workspace, environment, one service and HTTPS origin; allowed actions including rollback and cleanup; UTC start/end (maximum 24 h). | Stay local. General approval to write code is not cloud approval. |
| Release owner | Exact 40-character Git SHA and SHA-256 of the separately verified release/image receipt **for this SHA**. Pin different candidate and known-good revision IDs and different OCI image digests. Two labels for the same image cannot demonstrate this artifact-rollback drill. Pin the approved resource plan (instance size/count, storage, networking, and any database/copy). | A source checkout, successful build, mutable image tag, or a file hash alone does not verify a release. |
| Operator + stop owner | Choose integer USD cents for the total spend ceiling and a positive concurrent-operation quota; staff the window, pin `stopBudgetUsdCents` as a positive whole-cent early-stop threshold **strictly below** `ceilingUsdCents` in the approved scope, and verify one-instance resource limits, an independent alert path and who can halt new work. Confirm the maintenance switch is isolated to this canary control plane, **not shared** with customers. | Budgets and billing data lag, and Zenith queue limits do not cap AWS charges. If the resource bounds cannot keep worst-case spend acceptable, do not start. |
| Cleanup owner + independent reviewer | Identify who can approve and verify cleanup, review costs after the billing lag, and independently compare the original readbacks. Set aside budget/time for rollback, cleanup and verification **inside the authorized window**. | No owner, no rollback baseline, uncertain cloud identity, or no cleanup authority means no canary. |

Start **stateless** when possible. Choose `postgres-restore-copy` only with explicit scope and budget for *both* the synthetic source database and a distinct temporary copy. Name their IDs before the run. Never point an app at a restored copy, restore over a source, or use customer data. This check does not cover Supabase Auth, private app admission for real customers, custom-domain ownership beyond the approved origin, general AWS region support, production recovery objectives, or load/capacity.

## Future operator sequence (not commands to execute now)

| Order | Record | What a human must actually observe in the isolated target |
|---|---|---|
| 1 | `controls` | Confirm identity, invite-only access, synthetic data, reviewed resource-plan digest, one instance, configured workspace quota, admission refusal at the cap **before claim**, and a budget warning at the exact approved stop threshold routed to the stop owner. Use an ordinary permitted capacity check, not real extra billable work/load generation. [Quota and maintenance](CONTROL-PLANE-FAIRNESS.md), [spend limits](COST.md). |
| 2 | `baseline` | From outside the app, verify TLS and HTTP 200 at the exact approved origin with a trusted gateway readback of the baseline revision and pinned image (not an app-supplied marker). No redirect, fallback page, mock, or preview. Without a known-good baseline, stop. |
| 3 | `provider` → `https` | After the separately approved, human-driven deployment, independently read back **one ready AWS app instance** at the candidate revision. Then check the same exact external origin serves that revision, not just “200”, a dashboard status, or a planned route. |
| 4 | `database` (only when scoped), `telemetry` | Compare the expected synthetic seed fingerprint with the readback from the named separate restored copy; verify original binding is unchanged. For every canary, observe candidate-specific logs, healthy samples, and a test notification acknowledged by the named stop owner. [Restore](RESTORE-RUNBOOK.md), [monitoring](SLO.md). |
| 5 | `pause` | Use the **existing** isolated maintenance brake. Verify a new dispatch is refused **before claim** and record all four queues/active counts zero in `GET /api/admin/ops/maintenance`. In-flight work can finish. Paused is not drained; drained does not stop running instances or charges. |
| 6 | `rollback` | With ordinary admissions still closed, the operator uses the approved isolated recovery window and existing rollback for exactly the known-good revision. A paused dispatcher may need a tightly supervised reopen to admit that one authorized rollback; never reopen a shared plane. Read back the provider revision **and** the known-good marker at the same HTTPS origin. A successful job or a rollback button is not proof. [Rollback](ROLLING-UPGRADES.md). |
| 7 | `cleanup` | Use an explicit approved teardown review, not a rollback as deletion. Inventory approved account/region **and related global resources**, such as endpoints, storage, snapshots, logs and routing; compare with the before-inventory. Record zero unexpected/unidentified or remaining billable canary resources, a fresh conservative spend estimate, and owner for later billing reconciliation. Do not delete unowned/shared resources to force a pass. [Teardown](TEARDOWN.md). |
| 8 | Independent review | A second person compares each normalized record against original observations, checks the authenticated source/target identities and both prior digests/approvals, counts exclusions, and provides the review manifest’s digest via a trusted separate channel. The JSON format is not a signature. |

**On any unsafe or unknown result:** stop admitting new work, notify the stop owner, observe drain and preserve redacted evidence. Carry out only the particular rollback/cleanup already authorized, even if a check failed; report unresolved resources and their ongoing cost. Do not wait for the checklist to pass before stopping. If the window expires, the verifier remains HOLD; any further cloud access or disposal outside the window needs new authority. Never “fix” the outcome by backdating records, editing the budget, dropping the optional database after the fact, or relabeling fixture data as live.

## Local usage; no cloud access

Run from the repository root on its supported Node 22 release:

```sh
node --test scripts/ops/beta-canary.test.mjs
node scripts/ops/beta-canary.mjs template > scope.unfilled.json
node scripts/ops/beta-canary.mjs check /private/scope.json /private/observations "$APPROVED_SCOPE_SHA256" "$INDEPENDENT_REVIEW_SHA256"
```

The template is intentionally **incomplete**; store the real scope and observations privately. The two input pins are lowercase SHA-256 of the **exact bytes**, including whitespace/newline. Obtain the scope pin from the already approved target manifest and the review pin from the independent reviewer; **do not** derive both “expected” pins from an untrusted bundle in the same command. Release-receipt and resource-plan pins are references in the approved scope; this tool does not follow or verify their original artifacts. Exit 0 from `check` means evidence complete **for human review only**; exit 1 means HOLD; malformed command syntax exits 2. A clock at or after expiry is a HOLD even if old files once passed. The CLI offers no override clock, deploy flag or credential input.

For existing local primitives, with locked dependencies already installed, run:
```sh
./node_modules/.bin/vitest run tests/ops/maintenance.test.ts tests/ops/admission.test.ts tests/engine/rollback-origin.test.ts
```
These suites exercise local policies/fake adapters, not AWS. They cannot replace a real quota receipt, witnessed drain, HTTPS evidence or cleanup accounting.

### Private bundle format (v3)

V1 and V2 packets hold rather than upgrade silently: earlier scopes did not independently pin a stop threshold below the ceiling. Do not reuse old observations or approval pins. Issue new scope and review pins for each AWS mode (`customer-owned` or `zenith-managed`); do not relabel an old canary. Pin the selected connection or managed target plus its binding version, project, candidate/rollback OCI image digests, the prior applied configuration digest, and a nonempty, unique list of logical canary resource keys. These are canary-owned resources expected to be removed, **not** pre-existing customer resources.

For every HTTPS observation, include `identitySource: "gateway-release-binding"`, the pinned `edgeObserverId`, and `servedImageDigest` in addition to the existing origin, TLS, status, redirects and `servedRevision` fields. Cross-check the trusted edge routing trace against an independent provider workload/image readback for that request and origin. An application-generated header, page body, or generic HTTP 200 is not an identity source. If the owned gateway does not produce this evidence, **hold**, even if the site loads. The checker validates normalized evidence for review; it never issues or authenticates an edge receipt itself.

The candidate provider record adds `imageDigest`. The rollback record additionally requires `providerImageDigest`, `restoredConfigDigest`, and `retainedSecretVersions: "resolved-exactly"` (including the empty set where no secrets were configured). A missing/revoked secret version holds the drill; do not substitute an updated one. Cleanup adds `absentResourceKeys`: every scoped key must be independently confirmed absent, including before/after inventory across approved account/region and global dependencies. A zero count, empty inventory read, inaccessible resource, or delete acknowledgement alone cannot meet this gate. Do not run cloud operations to fill evidence without separate approval.


Keep each UTF-8 JSON file at or below 32 KiB; regular files only. No credentials, raw logs, content bodies, database rows, signed URLs or identity tokens. Do not copy application secrets into the evidence directory. Use `template` for the exact scope keys. `origin` is a plain canonical HTTPS origin with no port, path or credentials; timestamps are UTC ISO strings ending in `Z`. For `stateless`, the two scope database IDs must be JSON null. Lowercase hex is required for all hashes; different people fill `operator` and `reviewer`.

Each fixed `<record>.json` is a redacted normalization of genuine observations. Its keys are:
- `format: "zenith.disposable-aws-canary.observation/v3"`, `gate` (table name), `scopeDigest`, `recordedBy` (the named operator), `observedAt`, `source`, `target`, `facts`.
- `target` repeats the exact approved `runId, releaseCommit, awsAccountId, region, workspaceId, projectId, environmentId, serviceId, ownershipMode, targetBindingId, targetBindingVersion` values taken from the actual readback, not assumed from the run’s name.

| Record | Exact source | Required fact names and accepted evidence |
|---|---|---|
| controls | `operator-control-readback` | `access="invite-only", data="synthetic-only", maxActiveOperations, quotaAtLimit="refused-before-claim", maxAppInstances=1, resourcePlanSha256, stopBudgetUsdCents, budgetAlert="routed", stopOwner`. Limits/digest/owner match scope. |
| baseline, https | `external-https` | `finalOrigin, tlsVerified=true, httpStatus=200, followedRedirects=0, servedRevision, servedImageDigest, identitySource="gateway-release-binding", edgeObserverId` (baseline then candidate). |
| provider | `aws-resource-readback` | `state="ready", revision, imageDigest` (candidate), `runningAppInstances=1`. |
| database | `disposable-postgres-readback` | `sourceDatabaseId, restoredCopyId, seedFingerprint, readbackFingerprint, sourceBindingUnchanged=true`. IDs match scope; fingerprints are equal SHA-256 of the same canonical synthetic record set. |
| telemetry | `operator-monitor-readback` | `revision` (candidate), positive integer `matchingLogEvents, healthySamples`, `alertDelivery="delivered-and-acknowledged", acknowledgedBy` (stop owner). |
| pause | `zenith-ops-readback` | `mode` (`dispatch_paused` or `read_only`), `newDispatch="refused-before-claim", drained=true`; `queuedOperations, runningOperations, queuedRunnerJobs, activeRunnerJobs` are all integer zero. |
| rollback | `rollback-and-external-https` | `fromRevision` (candidate), `targetRevision, providerRevision, providerImageDigest, restoredConfigDigest, retainedSecretVersions="resolved-exactly"` (rollback) plus the HTTPS facts above (serving rollback). |
| cleanup | `operator-inventory-readback` | `scope="approved-account-region-and-global-dependencies", cleanupOwner, remainingBillableResources=0, unknownResources=0, accruedUsdCents, costAsOf, postWindowCostOwner`. Also include `absentResourceKeys` as specified above. The two owners match the approved cleanup owner. Use a conservative accrued-cost estimate (not a guarantee/final bill); it must be below the approved ceiling, as of deployment or later and no more than an hour old at inventory time. If no defensible estimate exists, hold. |

The reviewer’s `review.json` has exactly:
```json
{
  "format": "zenith.disposable-aws-canary.review/v3",
  "scopeDigest": "<approved scope SHA-256>",
  "outcome": "reviewed-canary-evidence",
  "reviewedBy": "<independent reviewer named in scope>",
  "reviewedAt": "<after last observation, while approval is still valid>",
  "observations": { "<every required gate name, no extension>": "<SHA-256 of that file>" }
}
```
Synthetic unit tests demonstrate expected shapes and failure reasons only, never live proof. The in-window signoff deliberately cannot attest final cost: no live access is granted by the checker. The named cost owner compares later provider billing data to the estimate, using independently authorized read-only access, and escalates any late charge or residual; this is a separate retrospective record, not a reason to reopen or backdate the canary. A later beta invite, upstream merge, additional deployment, data migration or production release requires its own decision.
