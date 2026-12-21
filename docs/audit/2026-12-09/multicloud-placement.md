# Audit: multicloud-placement: compare every cloud (PR #67, branch `prepan`)

Date: 2026-12-09.

| Item | Value |
|---|---|
| Base | `origin/master` @ `06b9c0f` |
| PR head | `origin/prepan` @ `0978b18` |
| Audit branch | `audit/multicloud-placement-2026-12-09` (prepan merged with current master; nothing was pushed to `prepan`) |
| Evidence | Real local production build and real Chromium screenshots under `shots/multicloud-placement/` (not edited) |
| Cloud usage | No real cloud credentials and no money were used |

Finding classes:
- **WORKS**: verified by running it.
- **BROKEN**: repro is given.
- **MISSING**: the feature does not exist.
- **PROD-BLOCKER**: blocks production use.

## Verdict

| Area | Verdict | One line |
|---|---|---|
| Merge with master | WORKS | Two conflicts (`package.json`, `package-lock.json`), resolved in master's favour. `cross-spawn` 7.1.2 and `glob` 14.0.6 kept. |
| Typecheck / lint / build | WORKS | `tsc` exit 0. `eslint` 0 errors, 3 warnings (vendored opa-wasm). `next build` exit 0. |
| PR unit tests (`tests/compute-catalog`) | WORKS | 28 files, 368 tests pass. |
| Full unit suite (CI `core --step unit`, 3 shards) | BROKEN → FIXED, plus env-only failures | One real merge regression: `tests/ci/dependency-remediation.test.ts` pinned cross-spawn 7.1.1. Fixed on this branch. The other 13 failures reproduce identically on master in this container (root user, Node 22.23.5 vs pinned 22.23.3, no `getent`, process settlement). |
| Coverage: "every cloud" | MISSING | PR #67 covers AWS, GCP and Azure VMs only. Master's planner adds OCI and Zenith-managed in 15 regions. None of DigitalOcean, Hetzner, Linode, Vultr, Scaleway, OVH, IBM, Alibaba, Tencent, Fly, Render, Railway, Heroku, Cloudflare or Vercel exists as a target. |
| PR catalog contents | PROD-BLOCKER | 0 admitted offers. The live scope approval expired 2026-11-23. us-east-1 and us-west-2 AWS price files exceed the collector's 450 MiB cap. |
| Price correctness: what users see (master static catalog) | WORKS | 15 of 15 spot-checked prices match official list prices today. One unit caveat: GCP egress per GiB vs GB. |
| Latency "measured" (PR) | WORKS (code) / PROD-BLOCKER (data) | Real TCP-connect p95 from operator probes, but 0 probes are registered. Master's UI latency is a remembered table. |
| Recommendation logic (PR) | WORKS with gaps | Cheapest adequate offer wins, results are deterministic, and spot is opt-in. It does not derive hardware from the AI/manifest workload. A CPU-only (`gpus.max=0`) request rejects all real CPU VMs. |
| PR UI | MISSING | PR #67 adds no UI. `/compute-recommendations` is REST-only and has no apply path. |
| Placement UI (master) | WORKS with BROKEN parts | You can compare, select and stage into the manifest. Demo mode needs a signing key. The deploy plan ignores the staged cloud and cost. There is a phantom "AWS ap-south-1" in every option. |
| Selection → deploy | BROKEN / MISSING | Staging writes `placement` and `nodePlacement`, but the environment keeps its sandbox connection. The deploy plan still says $74.50/mo against a $253.62 candidate. There is no manual / Zenith-managed / fully-managed choice. |

## CI-equivalent status

Run on the merged branch, with commands from `.github/workflows/ci.yml`. Logs are in this session's scratchpad.

| Step | Result |
|---|---|
| `npm ci`-equivalent | `npm install` from master's lockfile plus PR package.json additions (`csv-parse@7.0.3`). The lockfile diff vs master is +15/−8 lines: `csv-parse` only, plus libc metadata. |
| `node scripts/ci/run-gate.mjs core --run --step typecheck` (`NODE_OPTIONS=--max-old-space-size=5120`) | exit 0 |
| `node scripts/ci/run-gate.mjs core --run --step lint` | exit 0 (0 errors, 3 warnings in `src/lib/policy/vendor/opa-wasm/builtins/sprintf.js`) |
| `npm run build` | exit 0. Next 15.5.29. Route `/api/platform/v1/environments/[id]/compute-recommendations` is built. |
| `npx vitest run tests/compute-catalog` | 28 files, 368 passed |
| `npx vitest run tests/actions/placement.test.ts tests/placement` | 19 files passed, 2 skipped; 298 tests passed |
| `core --step unit --shard 1/3` | 3 files / 6 tests failed of 9247. Details below. |
| `core --step unit --shard 2/3` | 3 files / 5 tests failed of 9558: `dependency-remediation` (**caused by the PR, fixed**), `guest-file-write-gate` (1), `default-stack-j4` (3) |
| `core --step unit --shard 3/3` | 2 files / 2 tests failed of 9329: `recipe-worker-child-compatibility` (Node pin 22.23.3) and `ssm-documents` PortCheck (`getent`) |
| Same failing files on an `origin/master` worktree | All fail identically on master, except `execution/plan.test.ts`, which passes in isolation on both branches (a load flake). After the fix below, #67 + master introduces **no** unit regressions. |

Shard 1 failures:

| Test file | Failing tests |
|---|---|
| `tests/acceptance/default-stack-shutdown-diagnostics.test.ts` | 4 |
| `tests/ci/packaged-workers.test.ts` | "external cancellation settles actual inherited children…" |
| `tests/execution/plan.test.ts` | "aborts tofu and raises LeaseLost…" |

None of these files is touched by PR #67. I re-ran them on an `origin/master` worktree. The acceptance and packaged-workers failures reproduce on master (`default-stack:requires-unprivileged-host-user`; "Native owned process settlement is unconfirmed"). `plan.test.ts` passes in isolation on both branches, so it is a flake under load.

### Dependency resolution
- **The cross-spawn conflict** was between prepan `"cross-spawn@7": "7.1.1"` and master `"7.1.2"`, so master won.
- **The lockfile** was regenerated from master's lock rather than from the PR's lock. `npm ls` then shows `cross-spawn@7.1.2` and `glob@14.0.6` (overridden).
- **The `glob 14.0.3` downgrade** reported in the earlier analysis is not present in `prepan`'s current lockfile; it already pins `glob` 14.0.6. The only security regression on the PR side was cross-spawn 7.1.1.
- **The PR's `eslint-config-next` bump (15.5.24 → 15.5.29)** carries the matching override key `@next/eslint-plugin-next@15.5.29`, so the `fast-glob → glob@14.0.6` override still applies.

## Findings by severity

### PROD-BLOCKER

1. **The PR catalog is empty, and there is no path to fill it as shipped.**
   - The committed evidence `docs/build/production/evidence/compute-coverage/2026-12-08/coverage.json` shows `admissions.rows: 0` and `scope_approval_expired` for aws, gcp and azure.
   - In the CSV, AWS (107 locations) and GCP (43) have no hourly price. Azure has only `Standard_D2s_v5`.
   - Any live run refuses with "The live scope approval has expired; a person must approve it again". The approval file is `docs/build/production/permissions.json`, expired 2026-11-23.
   - A fresh install's `/compute-recommendations` returns **503 `platform_store_unavailable` (`compute_catalog_unavailable`)**. In production it also requires `ZENITH_COMPUTE_RECONCILIATION_DIR` (`src/lib/compute-catalog/admitted-catalog.ts:31`).
   - Verified by the route harness and by `route.ts:30-44`.

2. **AWS's biggest regions cannot be collected.**
   - `MAX_RESPONSE_BYTES = 450 * 1024 * 1024` (471,859,200) at `src/lib/compute-catalog/collect.ts:20`.
   - Verified today with `curl -sI …/AmazonEC2/current/us-east-1/index.json`: `Content-Length: 484550249`. us-west-2 is 477,916,703. ap-northeast-1, eu-west-1, us-east-2 and eu-central-1 are within 6% of the cap.
   - The shipped `deploy/compute-catalog/refresh.example.json` (aws `us-east-1`) therefore always fails.
   - Raising the cap is not a fix. The body is buffered and parsed as one string (`collect.ts:91-111`, then `JSON.parse`), and V8's maximum string length is about 512 MiB.
   - The real fix is a streaming JSON parser or the per-region CSV/`savingsPlan`-style smaller files. Not fixed here.
   - Also: the 60 s `AbortSignal.timeout` (`collect.ts:22,120`) covers the body read, which needs ≥ 8 MB/s sustained.

3. **No latency probes exist, so every latency-aware recommendation returns `chosen: null`.**
   - `latency.ndjson` shows `audiences: 0`.
   - With `latencyWeight > 0` or a latency cap, all offers are rejected `latency_missing` (`recommend.ts:368-379`).
   - With defaults (`latencyWeight=0`), latency is ignored and only a warning is emitted (`recommend.ts:442-443`).

4. **Hardware needs are never derived from the workload.**
   - `/compute-recommendations` requires `hardware` or `minimumVcpus`/`minimumMemoryMiB` in the request body (`recommend.ts:52-55`). An empty body returns 400.
   - Nothing reads the AI repo analysis or manifest services/resources sizing. Journey step 3→4, "AI reads the repo → compare every cloud for it", is not connected.

5. **Operations gaps in the refresh jobs.**
   - `deploy/compute-catalog/refresh-reconciled.sh:12` creates `generations/run-*` four times a day and never prunes them, including failed runs. Each can hold up to a 2 GiB SQLite catalog.
   - GCP and Azure 1-hour OAuth token files are never minted or rotated (`deploy/compute-catalog/README.md:10`).
   - The collector retries only 429/503 (`collect.ts:115-129`). 500, 502 and 504 fail the whole run.
   - The last good catalog is kept (`refresh.ts:60-77`). After 24 h every offer is `stale_price`, and the API returns 200 with no candidates and no alerting beyond the systemd exit code.
   - The SQLite reader loads and zod-validates every offer into each API worker per generation (`src/lib/compute-catalog/indexed-store.ts:70-76`).

### BROKEN

6. **Demo mode cannot compare placements without a control-plane signing key.**
   - Repro: on a clean seed with `ZENITH_STORE=file ZENITH_FAST=1 ZENITH_AGENT_CONTROL=0 ZENITH_PLATFORM_DB=pglite` and no `ZENITH_CONTROL_SIGNING_JWK`, `/platform/placement` → Compare shows "Capability grants cannot be signed: the control-plane signing key is not configured or is unusable." (`src/lib/capabilities/credential-signer.ts:30`).
   - Screenshots: `desktop-02-compare-fails-no-signing-key.png`, `mobile-02-compare-fails-no-signing-key.png`.
   - Workaround used for the rest of the audit: generate a local Ed25519 JWK. docs/RUNNING.md's demo-mode claim that "every deployment path works" does not hold for placement.

7. **The deploy plan ignores the staged cloud and its cost.**
   - Staging `single:aws:eu-west-1` ($253.62/mo) from the UI writes `placement: {provider: aws, regions: [eu-west-1], zones: 2}` plus `nodePlacement` pins (verified in `state.json`).
   - The review dialog shows **`$0.00 est./mo`** (`desktop-03-review-dialog.png`). The cost delta comes from the V1 manifest editor (`src/lib/actions/defs/placement.ts:92`; `project-manifest.ts:140`).
   - `deploy.plan` for staging then says "Projected monthly cost after this deploy: **$74.50**" with `costDeltaUsd: 0`.
   - The environment stays on `conn-sandbox` / `local-1`. The placement is recorded but does not drive the deploy target or the cost shown at deploy time.
   - Repro: `curl -X POST localhost:3400/api/actions/deploy.plan -H 'content-type: application/json' -H 'origin: http://localhost:3400' -d '{"input":{"projectId":"prj-atlas","environmentId":"env-staging"},"mode":"plan","scope":{"projectId":"prj-atlas","environmentId":"env-staging"}}'`.

8. **A phantom "AWS ap-south-1" appears in every placement option.**
   - Without an environment, recommend expands the manifest with a hard-coded baseline `aws`/`ap-south-1` (`src/lib/placement/recommend.ts:152,156`).
   - The external `dns_zone/zenith.app` keeps that baseline, so every candidate is labelled "AWS ap-south-1 + …". Examples: "Review AWS ap-south-1 + AWS eu-west-1" (`desktop-03-review-dialog.png`) and "AWS ap-south-1 + Oracle Cloud us-ashburn-1" (`desktop-03-unconnected-discovery.png`).
   - Consequences:
     - An OCI-only option claims to need an AWS connection.
     - European users see Mumbai in every option.
     - After staging, a re-compare lists `network/main` and the LB firewalls in ap-south-1 next to the eu-west-1 stack, at a different price of $292.31 (`mobile-05-compare-rerun-after-staging.png`).

9. **A CPU-only hardware request rejects every real CPU VM (PR).**
   - When `GpuInfo` or `accelerators` is absent, `awsGpu`/`gcpGpu` leave `gpus` undefined (`src/lib/compute-catalog/hardware.ts:63-64,133-134`). The matcher treats undefined as `hardware_unverified` (`hardware-requirements.ts:106-107`).
   - The PR tests pass only because the fixtures set `gpus: 0` (`tests/compute-catalog/recommend.test.ts:433`).
   - This is a deliberate "absent = unknown" design (`hardware-inventory.test.ts:39-40`), so it was not changed here. AWS DescribeInstanceTypes omits `GpuInfo` exactly when there is no GPU, so `gpus: 0` is safe for AWS.

10. **AWS spot prices are never applied to regional offers (PR, minor).**
    - Spot rows must be zonal (`src/lib/compute-catalog/price-book.ts:208`), but they are only looked up for offers that carry a zone (`price-book.ts:191`). Regional catalog offers never get them.

11. **GCP egress unit.**
    - Master's catalog `gcp.network.internet_gb` is 0.12 per **GB**. Google lists $0.12 per **GiB** (first TiB). Read as GB, this overstates by ~7.4%.
    - Free allowances and volume tiers are ignored for AWS, Azure and GCP egress.

### MISSING

12. **"Every cloud" coverage.**

    | Provider | Priced | Recommended | Deployable |
    |---|---|---|---|
    | AWS | master 4 regions; PR 36 regions + 71 local zones, 0 prices | both | drivers; engine Preview |
    | GCP | master 4 (20/160 entries official); PR 43 regions, 0 prices | both | partial drivers (no GCE, no Functions); engine "Planned" |
    | Azure | master 4; PR 60 regions + 11 retail locations (one SKU priced) | both | drivers; engine "Planned" |
    | OCI | master 3 (no EU) | master only | drivers, but `"oci"` is absent from domain `ProviderId` (`src/lib/domain/types.ts:196-204`) |
    | Zenith-managed | master 4, every price `internal_assumption` | master only | k8s-wrapped |
    | DigitalOcean, Hetzner, Linode/Akamai, Vultr, Scaleway, OVH, IBM, Alibaba, Tencent, Fly, Render, Railway, Heroku | — | — | — |
    | Cloudflare, Vercel | — (only Zenith's own host) | — | — |

    - PR `ComputeProvider = "aws" | "gcp" | "azure"` (`src/lib/compute-catalog/types.ts:6`).
    - Master regions are hard-coded in `src/lib/placement/latency.ts:178-198`, and an unknown region throws (`:223`). With a residency constraint, the PR's route rejects every region outside that table (`route.ts:105-108`).
    - GovCloud, China and sovereign clouds have no partition handling (`collect.ts:14,17`). GovCloud rows are unflagged in the CSV.

13. **Service classes.**
    - The PR is VM-only (`store.ts:68-88`). Egress, disks, IPv4, NAT, LB and licences are excluded by default (`costScope: "compute_only"`, `recommend.ts:172-179`).
    - Master prices containers, managed Postgres/Redis, object storage, egress, NAT and LB. It has no serverless functions, Kubernetes cluster or MySQL pricing (`src/lib/placement/capabilities.ts:176-222`).

14. **Pricing models.**
    - The PR catalog holds on-demand Linux shared-tenancy only (`store.ts:79-81`).
    - Spot, Azure reservations and AWS RIs come in through an operator price book. AWS RIs are All Upfront only (`scripts/cost/aws-reserved-options.ts:122`).
    - GCP CUDs are missing. AWS Savings Plans are collected but never converted to options (`scripts/cost/service-prices/native.ts:94-122`).
    - USD only, with no conversion (`normalize-aws.ts:157`, `normalize-azure.ts:70`).

15. **The PR has no UI and no apply path.**
    - No component calls `/compute-recommendations`.
    - `placement-comparison.tsx`, `cost-estimate-card.tsx` and `price-evidence.ts` are unchanged by #67 and render master's solver result.

16. **There is no management-mode choice** (manual / Zenith-managed / fully Zenith-managed) on the placement screen. "zenith" appears only as one more provider column.

17. **Latency semantics.**
    - A manifest's `userRegions` alone does not enable latency in the PR route (`route.ts:82-85`).
    - `constraints.latencyTargetMs`, a user-facing p95 in master's solver, is reused as a TCP-connect cap (`route.ts:79-80`).
    - The library defaults `latencyMetric` to `rtt_p95_ms`, which nothing produces (`recommend.ts:224`).
    - Master's UI latency is "rounded from public cloud ping datasets (as remembered 2026-09-30; not measured, not fetched)", and the UI says so.

### WORKS (verified)
- **Price arithmetic.** It uses exact BigInt decimals (`src/lib/compute-catalog/money.ts`). An offline import of the real AWS ap-east-2 (52 MB) and ap-northeast-1 (445 MB, 1110 offers, ~1.8 GB RSS) price files produced correct monthly figures, for example 0.049 × 730 = 35.77.
- **Staleness fails closed.** With `--now` 25 h later, every offer is rejected `stale_price` (24 h default, `recommend.ts:43,375`).
- **Ranking.**
  - The score is `costWeight·monthly/$150 + latencyWeight·meanMs/80` (`recommend.ts:423-427`). Results are deterministic (tie → offer id, `recommend.ts:290-291`).
  - 1 vCPU/1 GiB → gcp e2-standard-2 $48.91; 8/32 → Azure D8s_v5 $280.32.
  - GPU requests (`gpus.min=1`) → g2-standard-4 / g5.xlarge.
  - A Europe audience with 50/50 weights → europe-west1. Spot is used only with `allowInterruptions`.
- **Real latency probe design.** HTTPS HEAD to a registered IP, TCP handshake timed, 100 samples, nearest-rank p95, the whole window discarded if any sample fails, 60-minute max age (`src/lib/compute-catalog/probe.ts:23-82`).
- **Security.**
  - SSRF: pagination URLs are pinned to the expected host/HTTPS/path with `redirect: "error"` (`collect.ts:78-89`, `source-url.ts`).
  - Archive and price-book paths are regex/sha256-named.
  - No secrets appear in errors.
- **Atomic publication and locking.** flock plus `BEGIN IMMEDIATE`, with staging → rename → symlink swap (`refresh.ts:119-131`, `archive.ts:57-86`).
- **Master's placement UI.**
  - Compare works with a user region.
  - Unconnected discovery lists options with the reason.
  - Review opens the plan-first dialog.
  - "Stage placement" writes the manifest ("Source saved — 1 change staged for the next deploy", `desktop-04-staged.png`).
  - Mobile has no page-level horizontal scroll; the comparison table scrolls inside its card.

### Price spot-check: 15 items vs official pages, 2026-12-09

These are master's catalog `2026-10-05.2` values, which are what the UI shows. The PR catalog has no data to check.

| # | Item | Zenith | Official | Δ | Verdict |
|---|---|---|---|---|---|
| 1 | AWS t3.medium us-east-1 | 0.0416/h | 0.0416 | 0 | MATCH |
| 2 | AWS m6i.large us-east-1 | 0.096/h | 0.096 | 0 | MATCH |
| 3 | AWS Fargate vCPU-h / GB-h | 0.04048 / 0.004445 | same | 0 | MATCH |
| 4 | AWS RDS PG db.t4g.medium | 0.065/h | 0.065 | 0 | MATCH |
| 5 | AWS DTO internet | 0.09/GB | 0.09 (to 10 TB) | 0 | MATCH (tiers ignored) |
| 6 | AWS EBS gp3 | 0.08/GB-mo | 0.08 | 0 | MATCH |
| 7 | AWS public IPv4 | 0.005/h | 0.005 | 0 | MATCH |
| 8 | Azure D2s_v5 eastus / westeurope / centralindia | 0.096 / 0.115 / 0.101 | same | 0 | MATCH |
| 9 | Azure B2s eastus | 0.0416/h | 0.0416 | 0 | MATCH |
| 10 | Azure PG Flex B1ms / B2s | 0.017 / 0.068 | same | 0 | MATCH |
| 11 | Azure egress eastus | 0.087/GB | 0.087 | 0 | MATCH (100 GB free ignored) |
| 12 | GCP e2-standard-2 us-central1 | 0.067/h | 0.06701142 | 0.02% | MATCH (labelled third_party_mirror; official confirms) |
| 13 | GCP Cloud Run vCPU-h / GiB-h | 0.0648 / 0.0072 | 0.000018/s, 0.000002/s | 0 | MATCH (instance-based billing only) |
| 14 | GCP Premium egress | 0.12/GB | 0.12/**GiB** | ~7% if read as GB | MATCH, unit caveat |
| 15 | OCI E4.Flex OCPU-h / GB-h | 0.025 / 0.0015 | same | 0 | MATCH |

Sources:
- AWS: `b0.p.awsstatic.com` meteredUnitMaps and the Price List bulk files for AmazonRDS, AmazonECS, AWSDataTransfer and AmazonVPC.
- Azure: `prices.azure.com/api/retail/prices`. I re-checked item 8 myself.
- GCP: `cloud.google.com/products/compute/pricing/general-purpose`, `/run/pricing`, `/vpc/network-pricing`.
- OCI: the `apexapps.oracle.com` cetools API (B93113/B93114).

Of the master catalog's 711 entries, only 317 come from a price feed or page. 354 are remembered, derived or internal assumptions, which the UI discloses.

## Screenshots (`shots/multicloud-placement/`)

| File | What it shows |
|---|---|
| `desktop-01-placement.png`, `mobile-01-placement.png` | Placement screen |
| `*-02-compare-fails-no-signing-key.png` | Finding 6 |
| `*-02-compare-no-user-region.png` | Default "Use manifest user regions" on the seeded project: raw `constraints.userRegions is empty` message |
| `*-02-compare-europe-no-connection.png` | Every provider ruled out; no verified connection |
| `desktop-03-unconnected-discovery.png` | Discovery options, each with the phantom ap-south-1 |
| `desktop-05-compare-with-verified-aws.png` | Comparison with one verified AWS connection (faked locally, see below) |
| `desktop-03-review-dialog.png` | Review dialog: $0.00 est./mo vs $253.62 candidate |
| `desktop-04-staged.png` | "Source saved — 1 change staged" |
| `mobile-05-compare-rerun-after-staging.png`, `mobile-06-comparison-table.png`, `mobile-07-stage-buttons.png` | Mobile |
| `desktop-06-deploys-after-staging.png` | Deploys page still on the sandbox simulation |

## Reproduce

Run these on branch `audit/multicloud-placement-2026-12-09`.

```bash
git fetch origin master prepan
git checkout -b audit/multicloud-placement-2026-12-09 origin/prepan
git merge origin/master            # resolve package.json: keep "cross-spawn@7": "7.1.2"
git checkout origin/master -- package-lock.json && npm install --no-audit --no-fund
NODE_OPTIONS=--max-old-space-size=5120 node scripts/ci/run-gate.mjs core --run --step typecheck
node scripts/ci/run-gate.mjs core --run --step lint
for i in 1 2 3; do node scripts/ci/run-gate.mjs core --run --step unit --shard $i/3; done
npx vitest run tests/compute-catalog tests/actions/placement.test.ts tests/placement

# Demo app
export ZENITH_DATA=$PWD/.data-audit ZENITH_STORE=file ZENITH_FAST=1 ZENITH_AGENT_CONTROL=0 ZENITH_PLATFORM_DB=pglite NEXT_PUBLIC_SUPABASE_URL= NEXT_PUBLIC_SUPABASE_ANON_KEY=
npx tsx scripts/seed.ts
NODE_OPTIONS=--max-old-space-size=5120 npm run build
npx next start -p 3400        # finding 6: Compare fails here
export ZENITH_CONTROL_SIGNING_JWK="$(node -e "const {generateKeyPairSync}=require('crypto');const j=generateKeyPairSync('ed25519').privateKey.export({format:'jwk'});j.kid='local';j.alg='EdDSA';console.log(JSON.stringify(j))")"
npx next start -p 3400        # /platform/placement: user region "europe" → Compare placement
```

The UI walk-through scripts are Playwright: `drive.js`, `explore.js`, `deploys.js` and `mobile.js`. They open `/platform/placement`, select the region, compare, review, stage and then call `deploy.plan`. They were kept in the session scratchpad, not the repo.

To get a selectable recommendation, the audit inserted a **fake verified AWS connection** into the local PGlite store. It used `repos.connections.create` plus `recordVerification`, with account `111122223333`, no credentials, and detail text "AUDIT: faked locally". No real account was contacted.

PR catalog checks:
```bash
curl -sI https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/us-east-1/index.json | grep -i content-length   # 484550249 > 471859200
ZENITH_LIVE_CATALOG_REFRESH=1 npm run compute:catalog -- fetch --provider aws --regions ap-east-2 --out /tmp/x   # "live scope approval has expired"
```

## Fixes made
- **`tests/ci/dependency-remediation.test.ts:15-16`.** PR #67 added this test pinning `cross-spawn@7` to **7.1.1**. After merging master's security pin (7.1.2, PR #88, GHSA-w3gc-668g-rf8f) it fails. I updated the expectation to 7.1.2, covering the package.json override and every lockfile entry.
  - Verified: `npx vitest run tests/ci/dependency-remediation.test.ts tests/ci/dependency-remediation-next-lint.test.ts` → 36/36 pass.
  - **When #67 is rebased it must take this change**, or CI goes red.

I made no product-code fixes. Every other defect is either a design decision of the PR author or not small and clearly correct:
- the absent-GPU semantics;
- the cap, which needs a streaming parser;
- baseline-region expansion;
- deploy-plan pricing of V2 placement.

The merge commit, the test fix above, this report and the screenshots are the only changes on this branch.

## What remains for production (prioritized)
1. **Wire selection to deploy.** Staging a placement must change, or prompt to change, the environment's connection/region. `deploy.plan` and the review dialog must price the V2 placement (findings 7 and 16), and the user needs the management-mode choice.
2. **Fill the PR catalog.**
   - Renew the live-scope approval.
   - Replace whole-body JSON parsing with streaming so us-east-1 and us-west-2 load.
   - Automate GCP/Azure token minting, retry 5xx, prune `generations/`, and alert on stale catalogs.
3. **Connect the AI analysis/manifest to hardware requirements** for `/compute-recommendations`, build a UI for it, and merge it with (or replace) master's static 15-region solver.
4. **Register latency probes** for real audiences, or fall back explicitly and visibly to the estimated table instead of `chosen: null`.
5. **Fix the baseline-region expansion** so global/external resources (DNS zone) do not pin every candidate to `aws/ap-south-1` (finding 8).
6. **Treat absent AWS `GpuInfo` as `gpus: 0`** (finding 9). Apply AWS spot rows to regional offers (finding 10).
7. **Make demo mode generate or require a signing key**, and document it in RUNNING.md (finding 6).
8. **Expand coverage toward "every cloud":**
   - add providers to `ComputeProvider` and master `NATIVE_TYPES`, in order: DigitalOcean, Hetzner, Linode, Vultr, OCI in the PR, then Alibaba/IBM/OVH/Scaleway;
   - add serverless/K8s/MySQL roles, GCP CUDs and AWS Savings Plans;
   - add GovCloud/China partition handling.
9. **Price fidelity:** model egress tiers and free allowances, fix the GCP GiB unit, and re-source the `model_knowledge` entries (354 of 711).
