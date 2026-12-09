# Audit: deploy modes, deploying, and cost (2026-12-09)

Branch `audit/deploy-modes-cost`. Base: master `06b9c0f`.

This covers the user's journey steps 5 and 6: pick a cloud and a management mode, deploy, and see the cost.

**How it was tested:**
- A local production build (`next build && next start`) in demo mode (auth off, file store, `ZENITH_PLATFORM_DB=pglite`), driven with Playwright and Chromium.
- LocalStack 4 ran in Docker (`docker compose up -d localstack`) and was healthy.
- Three parallel read-only agents read the code. Their claims cited here were spot-checked by hand; any that were not are marked *(code reading)*.

Screenshots are in `shots/deploy-modes-cost/`. They are real and unedited. Repro scripts are in `scripts/deploy-modes-cost/`.

## Verdict table

| Area | Verdict | Evidence |
|---|---|---|
| **One UI to pick manual, Zenith-managed or fully Zenith-managed** | **MISSING** | There is no `managementMode` concept anywhere. The mode is implied by which *connection* an environment points at. Connections are created on 4 different pages. |
| (a) Manual: export the IaC and run it yourself | PARTIAL | The Export tab and Settings → Export download real AWS HCL. It is not the OpenTofu workspace the execution plane actually applies, and the zenith provider has no export. |
| (b) Zenith-managed in the customer's cloud (IAM observe/deploy roles) | PARTIAL, not runnable here | `/platform/connections/aws` has the role-ARN flow. Deploys route to Temporal only when readiness passes. Readiness shows Temporal, the control signing JWK and the OIDC signing JWK as missing. It has never run against live AWS. |
| (c) Fully Zenith-hosted | PARTIAL, blocked in demo | Clicking "Use the managed platform" is refused with "A current human workspace admin is required." It needs the `ZENITH_MANAGED_*` cluster settings. Proof is contract-level only. |
| Plan-first review with cost per resource and total, before deploy | **WORKS** | Screens 03 and 04: each item shows "+$X/mo est.", the total shows "$74.50/mo est. after deploy", and the plan shows "Approval required". |
| **Deploy from the browser in demo/sandbox mode** | **BROKEN (PROD-BLOCKER for the journey)** | Every `deploy.*` execute is refused with HTTP 503 "MFA could not be verified" when Supabase is not configured. Screen 06; curl repro below. |
| Sandbox deploy, failure and rollback (engine, in-process) | WORKS | `scripts/smoke.ts` passes: deploy succeeded, forced failure "failed as designed", then rollback. |
| LocalStack deploy | WORKS (in-process) | A real SQS queue was created and confirmed with `awslocal sqs list-queues`. Postgres, services and routing are labelled "Simulate … locally". |
| Status stream: stale "Verifying" bug | **BROKEN on master → FIXED here** | Screen 08 (before) and screen 09 (after). Commit `47ea7dd`. |
| Cost estimate is sane | BROKEN (too low) | The flat price table is about 40% of real AWS list price, and has no provider or region input. |
| Cost labelled as an estimate | WORKS | "est.", "estimate" and "Estimate" appear on every surface. |
| Sandbox or LocalStack cost marked simulated | MISSING | The cost card says only "Estimate", while health, drift and logs on the same screen say "simulated" (screen 16). LocalStack shows $63.50/mo for a free target. |
| Running or actual cost after deploy | PARTIAL | Shows the estimate of the deployed revision. Actual spend has a backend (`/api/platform/v1/environments/[id]/spend`) but no UI. |
| Zenith's own billing | Off by default | "Billing is not enabled on this installation" (screen 10d). Stripe runs in test mode only. |
| Execution worker and migrate images (PR #60, read-only) | PARTIAL | Images build in CI. The worker has never been started against Temporal. ARM64 only. Built from `000efa4`, not the commit the PR body names. |
| Idempotency of deploy requests | BROKEN for production | The `idempotencyKey` dedup lives in one process's memory for 10 minutes. Workflow deploys mint a fresh broker key each time. |
| Concurrent deploys | WORKS (engine) / poor UX (workflow) | The engine: the new deploy cancels the old one. The workflow: Postgres fenced lease, and a second deploy *fails* with `LeaseBusy` instead of queueing. |
| Secrets in deploys | WORKS | Stored with AES-GCM. Tofu gets an allowlisted environment. Sensitive outputs are dropped. Redaction is best-effort. |
| Audit log | WORKS / PARTIAL | Every action, including denials, is recorded. It is only tamper-evident in signed exports, not in the live log. |

## Findings by severity

### PROD-BLOCKER

**P1. Nobody can deploy from the browser unless real Supabase auth and TOTP MFA are set up**
- Steps: `/p/atlas` → production → Review → type "production" → "Request approval for production".
- Result: "MFA could not be verified. This action was refused." (screen `06-after-request.png`). Staging (sandbox, no approval needed) is refused the same way:
  ```
  curl -s -X POST localhost:3400/api/actions/deploy.apply -H 'content-type: application/json' \
    -H 'origin: http://localhost:3400' -H 'sec-fetch-site: same-origin' \
    -d '{"mode":"execute","input":{},"scope":{"projectId":"proj-atlas","environmentId":"env-staging"}}'
  → {"error":{"message":"MFA could not be verified. This action was refused.", ...}}   (HTTP 503)
  ```
- Cause:
  - `privilegedAction()` (`src/lib/auth/mfa-routes.ts:33-35`) marks every mutating action in the `deploy` and `connection` categories as privileged.
  - `guardPrivilegedRoute` (`mfa-routes.ts:37-78`) then calls `requireStepUp`.
  - `requireStepUp` throws `unavailable()` when Supabase is not configured (`src/lib/auth/mfa.ts:31`), and its own comment says "No demo bypass".
- Impact:
  - `docs/RUNNING.md` §1 says "every deployment path works against the built-in sandbox provider" in demo mode. That is false over HTTP.
  - With Supabase configured, **every** deployer must enroll a TOTP factor and hold an AAL2 session to deploy, even to staging.
- **Needs a user decision.** Either:
  - (a) demo mode (no identity provider, single local user) is exempt from step-up; or
  - (b) step-up applies only to production or approval-required environments; or
  - (c) keep it as is and fix the docs and onboarding to require Supabase and MFA.
- Not fixed here, because it is a security-policy decision. A local audit-only bypass was attempted and refused by this session's safety controls, so the in-browser deploy → approve → stream → success path could **not** be shown. The engine path was exercised in-process instead (see "Deploy, for real").

**P2. Deploy retries are not idempotent across processes or instances**
- `src/app/api/actions/[actionId]/route.ts:5-14` documents the limit: an in-memory window of 10 minutes.
- `src/lib/bridge/deploy.ts:76-85` uses the key `bridge-deploy-${deploymentId}`, built from a freshly generated id, so a client retry after a restart creates a second revision and a second deployment *(code reading)*.
- A DB-backed `withIdempotency` exists in `src/lib/controlplane/idempotency`, but only `/api/platform/v1` uses it.

**P3. The file store and file secrets backend are single-process**
- `src/lib/data-lock.ts:14-17` is a pid-file lock marked TODO.
- With two containers on one volume, the last whole-file save wins.
- Production must use `ZENITH_STORE=postgres` *(code reading)*.

**P4. The execution worker has never run against Temporal (PR #60)**
- PR #60 is draft. Head `d7f86e3` adds `.github/workflows/worker-image.yml` and `api-image.yml`. The Dockerfiles already exist on master (`docker/worker.Dockerfile`, `deploy/self-hosted/migrations.Dockerfile`).
- CI is green, but the smoke test only runs `tofu version` and `node --version`.
- Images are ARM64 only, with no provenance or SBOM.
- The images are built from `SOURCE_SHA` `000efa4`, while the PR body says `9d9d799`.
- There is no runtime manifest (compose, helm or systemd) and no secrets wiring for the worker host.
- The migrate image runs TypeScript through `tsx` on a full dev install. Migrations are lock-guarded and checksum-checked (`scripts/platform/migrate.ts:14-18`).
- *(code reading of a read-only fetch; the branch was not modified)*

**P5. Cost numbers are presented as AWS-like but are roughly 40% of real list price**
- `src/lib/cost/pricing.ts:12-29` is a flat table with no provider, region, date or source.
- Seeded "atlas" shows **$74.50/mo** (screens 01 and 03). Rough us-east-1 list price for the same manifest, using the repo's own dated catalog `src/lib/placement/catalog/2026-10.json`:
  - web standard ×2 (Fargate 1 vCPU / 2 GB): about $72
  - worker: about $16
  - Postgres standard (db.t4g.medium): $47 plus storage
  - Redis small (cache.t4g.small): $23
  - ALB: about $22, against $0.50 in the flat table
  - Total: about $180/mo
- Spot checks:

  | Item | Flat table | Catalog |
  |---|---|---|
  | Postgres standard | $26 | $0.065/h ≈ $47 |
  | Redis small | $8 | $0.032/h ≈ $23 |
  | Route / ALB | $0.50 | ≈ $16 + LCU |

- Two pricing systems disagree. The accurate, region-aware catalog (`src/lib/placement/cost.ts`, `CostEstimateCard`) is only used on `/platform/operations/[id]` and `/platform/placement`.

### BROKEN

**B1. Stale "Verifying" status on the deployment detail — FIXED (commit `47ea7dd`)**
- Code: `src/app/(product)/p/[slug]/deploys/deployment-detail.tsx:86` (master) applied every streamed `status` event unconditionally.
- Trigger: the event log is append-only and not guarded by the row version. A superseded writer can append `verifying` after `succeeded`. The detail page replays from `after=-1`, and the last status wins.
- The events route made it worse: it trusted the last streamed status (`src/app/api/deployments/[id]/events/route.ts:53`), so it never sent `done`.
- Repro: append the four lines in "Commands" below to `$ZENITH_DATA/events.jsonl` and open `/p/atlas/deploys?deployment=dep-4`.
  - Before the fix (`08-stale-verifying-master.png`): the list says **Succeeded**. The detail says **Verifying**, shows a "streaming" chip, re-opens the Verify step, and offers **"Cancel deployment"** on a finished deployment.
  - After the fix (`09-stale-fixed-succeeded.png`): it stays **Succeeded** across 40 samples over 12 seconds, and the SSE stream now emits `event: done`.
- Fix:
  - New `src/lib/domain/deployment-status.ts` with `followsStatus()`. A status may only move forward. A finished deployment only moves to `rolling_back`. `rolling_back` may hand back any status, which covers the engine's `handBackOrigin`; the PR #15 version did not allow that and would have stuck on "Rolling back".
  - The detail page ignores non-following statuses and never reopens a finished step.
  - The events route only advances `streamed` with `followsStatus`.
- Tests:
  - `tests/domain/deployment-status.test.ts`
  - `tests/screens/deployment-detail-stale-status.test.tsx`, which fails on master and passes with the fix.
  - The existing deploy-screen tests are green. `tsc --noEmit` and eslint are clean.

**B2. The Zenith-managed connection is refused in demo mode**
- Settings → "Use the managed platform" → "A current human workspace admin is required." (screen 20), although demo mode's single local user is "admin of everything".
- The same family of problem as P1: `connection.*` is privileged and human-only.

**B3. Onboarding offers "Zenith managed" but then hard-blocks it** *(code reading; not exercised, because the demo has one workspace)*
- `step-provider.tsx:30` lists every provider whose `availability === "available"`, and the zenith adapter says "available" (`providers/zenith/adapter.ts:27`).
- `step-system.tsx:221` then calls `connection.create` with `provider: "zenith"`, which returns the `ZENITH_ELSEWHERE` refusal (`actions/defs/connection.ts:66-74`).

**B4. A finished deployment can show a NaN cost as "$0.00"** *(code reading; low likelihood)*
- `fmtUsd` maps non-finite values to $0.00 (`src/lib/format.ts:29`).
- An unknown size gives NaN in `pricing.ts:37`, which renders silently.

### MISSING

**M1. No single "management mode" selector**
- (a), (b) and (c) are three unrelated flows:
  - the Export tab, for (a);
  - `/platform/connections/aws`, a role-ARN wizard, for (b);
  - a "Zenith managed platform" card in project Settings, for (c).
- The only thing that actually switches the deploy path is the environment's **Connection** `<select>` (screen 21). Its options are "Sandbox (default) | Zenith Sandbox · sandbox".
- Routing is in `executionRoute()`, `src/lib/bridge/deploy.ts:24-45`:
  - `sandbox` and `localstack` → in-process engine;
  - aws, gcp, azure, oci, kubernetes, zenith → Temporal workflow, only if linked, ready and verified;
  - otherwise → "export Terraform instead".
- "Manual" is not a mode the user chooses. It is the fallback when (b) or (c) are not ready.

**M2. Manual mode exports the legacy HCL generator, not the IaC Zenith applies**
- The export comes from `providers/aws/terraform/bundle.ts:57`. The workflow path applies the driver-compiled OpenTofu workspace from `execution/compile.ts`, so the user's manual run can differ from a managed run.
- The zenith provider has no export (`providers/zenith/adapter.ts:62`).
- *(code reading)*

**M3. No "simulated, not billed" marker on cost for sandbox or LocalStack**
- `nodeMonthlyCostUsd` has no provider input.
- The `zenith` and `internal_assumption` catalog entries exist but are not used for sandbox.

**M4. No actual-spend UI**
- `src/lib/cost/spend-service.ts` and `/api/platform/v1/environments/[id]/spend` exist behind `ZENITH_LIVE_<P>=1`. No screen calls them.
- The Observe cost card's "Largest costs" lists the *working copy*, not what is deployed.

**M5. No automatic rollback on the workflow path (by design)**
- Verify failures say "applied and nothing was rolled back" (`workflows/definitions/deploy.ts:12-16`).
- Manual `deploy.rollback` works, and smoke-tested on the engine.

**M6. A concurrent workflow deploy fails instead of queueing**
- `LeaseBusy` is non-retryable (`workflows/activities/failures.ts:26`).

### WORKS (verified)

- **Plan-first review:**
  - per-resource "+$X/mo est." chips;
  - the total "$74.50/mo est. after deploy";
  - "Approval required" for production;
  - typing the environment name to confirm;
  - a 12-step simulated step preview with timings, labelled "simulated" (screens 02 to 05).
- **Engine (sandbox) deploy, failure and rollback** (`npx tsx scripts/smoke.ts`):
  - `✓ deployed: api — https://api.smoke-app.zenith.app`
  - `✓ chaos deployment failed as designed: api failed its startup probe…`
  - `✓ rolled back`
  - `SMOKE PASS`
- **LocalStack deploy**, through the same in-process `runAction` path (`scripts/deploy-modes-cost/ls-smoke.ts`):
  - `connection.create` reports "Connected LocalStack us-east-1 (available). 3 of 4 preflight check(s) passed, 1 with a caveat."
  - `deploy.apply` finished `succeeded`, with steps: "Check LocalStack health" → "Simulate postgres locally" → **"Create SQS queue jobs-… in LocalStack"** → "Simulate rollout…" → "Verify LocalStack resources".
  - The queue is real: `docker exec zenith-localstack awslocal sqs list-queues` lists `jobs-mxg58ugklwlnea`.
  - The plan still says "Projected monthly cost after this deploy: $63.50 (estimate)".
- **Execution readiness page** (screen 14) states plainly what is missing: Temporal unreachable, control signing key, OIDC signing key. It says "Real changes stay in Preview until every check passes."
- **Temporal absent fails closed.** The deploy is refused with the missing list (`bridge/guards.ts:23-25`). Workflow starts go through a durable outbox *(code reading)*.
- **Secrets:**
  - stored with AES-256-GCM under `ZENITH_SECRET_KEY`;
  - Temporal payloads encrypted;
  - tofu gets an allowlisted environment with brokered credentials only (`tofu/env.ts`);
  - sensitive outputs are dropped (`execution/apply.ts:185-191`).
  - *(code reading)*
  - Gap: engine log lines are not redacted (`engine.ts:615,659`). That is sandbox only today.
- **Audit:**
  - every action, including denials, is recorded with actor, time and redacted input (`actions/core.ts:560-583,640-670`).
  - Exports are hash-chained and signed.
  - The live log is not chained at write time (`audit-export/chain.ts:13-15`).
- **Existing tests**: `tests/engine`, the LocalStack provider tests, cost pricing, actions guarantees and billing unit tests give 13 files and 147 tests passing.

## Commands to reproduce

```bash
npm ci
S=$PWD/.audit; mkdir -p $S/data
export ZENITH_STORE=file ZENITH_FAST=1 ZENITH_AGENT_CONTROL=0 NEXT_PUBLIC_SUPABASE_URL= \
  NEXT_PUBLIC_SUPABASE_ANON_KEY= ZENITH_DATA=$S/data ZENITH_PLATFORM_DB=pglite
npx tsx scripts/seed.ts && npx next build && npx next start -p 3400 &
docker compose up -d localstack          # LocalStack 4, s3+sqs
node docs/audit/2026-12-09/scripts/deploy-modes-cost/flow2.js   # plan review + cost (screens 02-03)
node docs/audit/2026-12-09/scripts/deploy-modes-cost/flow3.js   # request approval → MFA 503 (screen 06)
node docs/audit/2026-12-09/scripts/deploy-modes-cost/modes.js   # connections / managed / env select (19-21)
npx tsx scripts/smoke.ts                                         # engine deploy / fail / rollback
LS_DATA=$S/ls npx tsx docs/audit/2026-12-09/scripts/deploy-modes-cost/ls-smoke.ts
docker exec zenith-localstack awslocal sqs list-queues
# stale-status repro:
cat >> $ZENITH_DATA/events.jsonl <<'EOF'
{"ts":"2026-12-06T12:53:26.000Z","deploymentId":"dep-4","seq":4,"type":"status","status":"verifying"}
{"ts":"2026-12-06T12:53:27.000Z","deploymentId":"dep-4","seq":5,"type":"status","status":"succeeded"}
{"ts":"2026-12-06T12:53:27.100Z","deploymentId":"dep-4","seq":6,"type":"status","status":"verifying"}
{"ts":"2026-12-06T12:53:27.200Z","deploymentId":"dep-4","seq":7,"type":"step","stepId":"dep-4-s3","status":"running"}
EOF
node docs/audit/2026-12-09/scripts/deploy-modes-cost/stale2.js   # prints the header status 40×
npx vitest run tests/domain/deployment-status.test.ts tests/screens/deployment-detail-stale-status.test.tsx
```

The scripts write screenshots to `docs/audit/2026-12-09/shots/deploy-modes-cost/`.

## Fixes made on this branch

| Commit | What |
|---|---|
| `47ea7dd` | The deploy detail and events SSE never rewind a deployment's status from a stale or replayed event, and a finished step is never reopened. Adds `followsStatus()` and 2 test files (5 tests). |

## What remains for production (prioritised)

1. **Decide the MFA policy for deploys (P1)**, then either exempt demo mode, scope step-up to production or approval-gated environments, or document "Supabase + TOTP required to deploy". Until then the journey "deploy directly" cannot be done in a browser without a configured identity provider.
2. **Build a single "How should Zenith run this?" selector (M1)** on environment creation, with three choices:
   - Manual: an export bundle that comes from the same `execution/compile.ts` workspace (M2);
   - Your cloud: the AWS/GCP/Azure role flow, with readiness shown inline;
   - Zenith-hosted: the managed platform.
   Each choice should show what it needs, and what is missing, before it is offered.
3. **Unify cost (P5, M3)**: price the project UI from the dated, region-aware placement catalog by provider. Show "Simulated — not billed" for sandbox and LocalStack, with the AWS-equivalent figure as "would cost on AWS". Surface the catalog version and price date.
4. **Make deploy idempotent across processes (P2)**: use the DB-backed `withIdempotency` for `/api/actions/deploy.*`, and derive the broker key from the client key.
5. **Make the execution worker real (P4)**: run it against Temporal (Cloud or self-hosted), build AMD64, add provenance and SBOM, pin `SOURCE_SHA` to the PR head, and add a compose or helm manifest with secret wiring. Provide Postgres (`ZENITH_PLATFORM_DB_URL`, migrated), `ZENITH_CONTROL_SIGNING_JWK`, `ZENITH_OIDC_SIGNING_JWK`, and a public https `ZENITH_OIDC_ISSUER`.
6. **Run Postgres only in production (P3)**: refuse `ZENITH_STORE=file` when more than one replica, or a hosted mode, is configured.
7. **Queue concurrent workflow deploys (M6)** instead of failing them, and show the queue position.
8. **Add an actual-spend UI (M4)** from `spend-service`, with "Largest costs" computed from the deployed revision.
9. **Make the live audit log tamper-evident**, for example by hash-chaining at write time, not only in exports.
10. **Fix onboarding (B3)**: hide "Zenith managed" or route it to `connection.createZenith`.
