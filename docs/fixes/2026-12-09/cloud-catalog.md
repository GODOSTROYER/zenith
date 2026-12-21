# Fix report: cloud-catalog (compute catalog and recommendation engine)

| Item | Value |
|---|---|
| Branch | `fix/cloud-catalog`, from `origin/audit/multicloud-placement-2026-12-09` (PR #67 + master) |
| Audit | `docs/audit/2026-12-09/multicloud-placement.md` |
| Commits | `7d4765b` catalog/snapshot/streaming/recommender · `e405bf0` placement · `4db9cd4` demo key · `5c0574f` monthly-cap + latency label (found in browser check) · this report |
| Cloud usage | None. No credentials, no money. Public price pages only, fetched 2026-12-09. |

## 1. Empty catalog → dated public price snapshot (audit finding 1)

- **Snapshot data**: `src/lib/compute-catalog/snapshot/2026-12-09/{aws,gcp,azure,digitalocean,hetzner,fly}.json`.
  - 919 offers in total.
  - Each file records every source URL, its fetch time (UTC), the sha256 of the fetched body, the published-vs-derived price basis, and its spot checks.
  - Provenance and the refresh rules are in `src/lib/compute-catalog/snapshot/README.md`.
- **Builder**: `src/lib/compute-catalog/snapshot/build.ts`.
  - Strict zod validation: unknown keys, unknown regions or sources, credentialed URLs, non-USD currency and exponent prices are all rejected.
  - The output is an ordinary `ComputeCatalog` whose sources have kind `<provider>_price_snapshot`.
  - `store.ts` forbids mixing snapshot and native evidence on one offer (`store.ts:198-199`). Snapshot hardware may state only a GPU count (`store.ts:197`).
- **Live + snapshot merge**: `withSnapshot` in `src/lib/compute-catalog/snapshot/index.ts`.
  - With no live catalog, the snapshot is used alone.
  - With a live catalog, live stays authoritative for the providers it covers, and snapshot offers are added only for uncovered providers.
  - If the merge fails, the live catalog is served alone (`route.ts:55-58`).
- **Route**: `src/app/api/platform/v1/environments/[id]/compute-recommendations/route.ts`.
  - `snapshotFallbackEnabled` (`:41`) decides when the snapshot is used:
    - non-production: on by default;
    - production evidence mode (`NODE_ENV=production` or `ZENITH_COMPUTE_RECONCILIATION_DIR`): **fail-closed 503 as before**, unless `ZENITH_COMPUTE_SNAPSHOT_FALLBACK=1` or `ZENITH_DEMO_MODE=1`;
    - `ZENITH_COMPUTE_SNAPSHOT_FALLBACK=0` disables it everywhere.
  - The live refresh path (`compute:catalog`, reconciliation, admitted catalog) is unchanged.
- **Labelling**:
  - The response has `catalog.source` (`live_catalog` | `public_price_snapshot` | `live_catalog_with_snapshot_providers`) and `catalog.snapshot.capturedOn`.
  - Each candidate has `priceBasis` and `priceCapturedOn`.
  - Snapshot offers are exempt from the 24 h freshness rejection but are labelled with their date (`recommend.ts:385-391, 417`).
- **Not forged**: `docs/build/production/permissions.json` is untouched; its approval still says `expiresAt 2026-11-23T19:18:28.748Z`. See §8 for what the operator must renew.

## 2. AWS price files too large → streaming parser (audit finding 2, plus finding 5 partial)

- **New `src/lib/compute-catalog/json-stream.ts`**:
  - `JsonStreamTokenizer` (`:53`) is a byte-level tokenizer with no new dependency. It handles chunk splits inside strings, escapes, `\u` surrogates, UTF-8 and numbers. Limits: depth 64, 1 MiB per value, 2 GiB total.
  - `AwsPriceProjector` (`:407`) keeps only the products the normalizer prices (same predicate: `isAwsComputePriceProduct`, `normalize-aws.ts:57`) and their OnDemand terms. Reserved terms and irrelevant SKUs are skipped without materializing them.
- **`collect.ts`**:
  - `readAwsPriceFile` (`:233`) streams the body and hashes the native bytes incrementally.
  - The buffered cap is now 128 MiB (`:22`) and applies only to small documents; the streamed cap is 2 GiB (`:24`).
  - The 60 s timeout is now an **idle** timeout, with a 15 min ceiling (`RequestDeadline`, `:111`).
  - 500/502/504 are retried along with 429/503 (`:33`).
- **Result**: a synthetic 485.0 MB AWS-shaped file, generated as a stream and never written to disk, is parsed in 8.1 s with 12.2 MiB of retained heap growth (68 MiB peak without forced GC). The test is `tests/compute-catalog/collect-stream.test.ts` (12 tests). `ZENITH_SMALL_STREAM_TEST=1` uses a 64 MiB variant.
- **Evidence semantics**: the snapshot's `sha256` covers the full native file, while `data` holds the projected subset. The test asserts the normalizer output is identical on the full parse and on the projection.

## 3. Recommendation bugs (audit findings 3, 4, 8, 9, 11, "400 on {}")

| Bug | Fix | Where |
|---|---|---|
| `gpus.max=0` rejects all CPU VMs | A genuine type record (AWS `VCpuInfo`, GCP `guestCpus`, Azure `vCPUs`) with no GPU field now means `gpus: 0`. Non-records stay "unknown", as designed. Snapshot offers carry an explicit `gpus`. | `hardware.ts:119-121, 157-159, 179-180` |
| Phantom "AWS ap-south-1" in every option | The expansion baseline comes from the environment, then the manifest placement, then a pinned primary; otherwise a non-region stand-in. Global DNS zones and unlocated referenced/native nodes are not placed, labelled, priced or required as connections. LB, firewall, cert and DNS records follow the stack they serve. Identical candidates are merged. | `src/lib/placement/recommend.ts:138-192, 216-253`, `components.ts:180` |
| `chosen:null` with 0 probes | When the caller reports 0 registered probes (the route counts registry targets, `route.ts:156-162`), latency falls back to a distance estimate (`estimated_distance`) for known audience geographies. Otherwise ranking is cost-only (`not_measured`). Every result says so in `result.latency` and in each candidate's `latencyBasis`. A hard `maxRttP95Ms` that cannot even be estimated still fails closed. With probes registered, behaviour stays strict. | `recommend.ts:310-319, 474-484, 599-616`, `latency-estimate.ts`, doc: `docs/compute-catalog/latency-probes.md` |
| Hardware only from the request body | With no hardware in the request, it is derived from the working manifest (which the AI analysis proposes): Σ managed non-static services × replicas × size spec, plus a 512 MiB OS reserve. With no services, the default is 1 vCPU / 1 GiB. `response.requirements` shows the source and the basis. | `workload.ts`, `route.ts:94-98, 119` |
| `{}` returns 400 | Fixed by the derivation above. `costWeight` now defaults to `1 - latencyWeight`, so `{latencyWeight: 0.5}` alone is valid. | `recommend.ts:54` |
| GCP egress per GB, not GiB | The master catalog stores 0.12/GiB converted to 0.111758…/GB and keeps `listed: {usd: 0.12, per: "GiB"}`. The validator enforces the conversion, the cost evidence text shows it, and the refresh merge converts. The snapshot carries egress per GiB with `publishedRate`/`publishedUnit`. | `placement/catalog/2026-10.json:3831-3861`, `pricebook.ts:75,157-161`, `cost-model.ts:238`, `catalog-refresh/merge.ts:157-180` |
| (found during the browser check) Monthly caps ignored on the account-pricing path | `listPeriodUsd` takes min(hourly × hours, published monthly cap). Used by both the plain and the price-book/account paths. DigitalOcean c-4 now shows $84 (its cap), not $91.25. | `money.ts` (end), `price-book.ts:175,183`, `recommend.ts:430` |

## 4. D7: DigitalOcean, Hetzner, Fly.io

- **Schema**:
  - `ComputeProvider` gains `digitalocean | hetzner | fly`. `LiveComputeProvider` stays `aws | gcp | azure` for the collector (`types.ts:6-9`).
  - Offers gain optional `disk {includedGiB, type}`, `egress {includedGiBPerMonth, overageUsdPerGiB, publishedRate, publishedUnit, pooled}` and `price.monthlyUsd` (`types.ts`, `store.ts:54-57, 96-103`).
  - SQLite catalogs store offers as JSON, so **no migration is needed**. All fields are optional, so old catalogs still validate.
- **Recommender**:
  - New request field `egressGiBPerMonth` adds first-tier egress beyond the allowance into `monthlyComparedUsd` (`recommend.ts:440-449`).
  - An offer without egress terms is rejected with `missing_egress_price`; unknown egress is never treated as zero.
- **Data** is in §9: 19 DigitalOcean plans × 15 regions, 26 Hetzner plans × 6 locations, 23 Fly presets × 17 regions, plus AWS 13×7, GCP 11×6 and Azure 9×6.
  - Spot checks: **57 of 58 MATCH** (DigitalOcean 7/7, Hetzner 7/8, Fly 10/10, AWS 13/13, GCP 10/10, Azure 9/9).
  - The one mismatch is Hetzner Singapore traffic overage. Hetzner's two public datasets disagree (USD 8.30 vs 8.49 per TB). The snapshot keeps the live-price feed value, whose EUR figure matches the product page.
- I independently re-fetched `hetzner.com/cloud/general-purpose/` and confirmed the CCX price scale (€73–87 for CCX23-class), which matches the snapshot's USD values.

## 5. Demo mode signing key (audit finding 6)

- **New `src/lib/capabilities/demo-signing-key.ts`**: generates an ephemeral in-memory Ed25519 control key only when all of these hold:
  - `ZENITH_DEMO_MODE` is `1` or `true`;
  - no `ZENITH_CONTROL_SIGNING_JWK` or `ZENITH_CONTROL_KMS_KEY_ID` is set;
  - **both** Supabase variables are empty.
- **Fail-closed otherwise**, consistent with D1.
- **Behaviour**:
  - The key lives only in memory, is shared across bundles through `globalThis`, and is never logged or persisted.
  - A single `console.warn` is printed under `NODE_ENV=production`; it was seen in the server log during the browser check.
  - `signingKeySource()` returns `configured | ephemeral_demo | missing`, for a D1 banner.
- **Wiring**: the hook is in `src/lib/credentials/signing/index.ts:56-72`. Signers and verifiers in the same process share the key.
- **Limits**:
  - The key is per process and lost on restart.
  - Separate worker processes need a persistent `ZENITH_CONTROL_SIGNING_JWK`.
  - Runner result sealing still reads the env var directly.
- **Docs**: `docs/RUNNING.md:30-58`, and `docs/platform/operations/DEPLOYING.md` (rows for `ZENITH_DEMO_MODE` and `ZENITH_COMPUTE_SNAPSHOT_FALLBACK`).

## 6. HTTP API contract: `POST /api/platform/v1/environments/{id}/compute-recommendations`

This is for session 6 (`fix/modes-deploy-cost`). The contract is **additive only**: no existing field was removed or renamed.

**Request** (JSON; an empty body or `{}` is valid):
- Hardware, all optional:
  - `hardware`: structured ranges, as before.
  - `minimumVcpus`, `minimumMemoryMiB`.
  - If none of these is given, requirements are derived from the working manifest, or default to 1 vCPU / 1 GiB.
- Selection, as before: `allowedProviders` (now also `digitalocean`, `hetzner`, `fly`), `allowedRegions`, `allowedArchitectures`, `requireSustainedCpu`, `selectionMode`.
- Cost:
  - `hoursPerMonth` (730), `instanceCount` (1), `budgetUsdMonthly`, `costWeight` (default `1 - latencyWeight`), `latencyWeight` (0).
  - **new** `egressGiBPerMonth`.
- Latency, as before: `audience`, `maxRttP95Ms`, `latencyMetric`, `limit`, `pricing`, `customShapes`.

**Response 200**:
```
{ workspaceId, projectId, environmentId,
  catalog: { source: "live_catalog"|"public_price_snapshot"|"live_catalog_with_snapshot_providers",
             version, generatedAt, liveCatalog: "loaded"|"missing"|"invalid",
             snapshot?: { kind, capturedOn, providers[], spotChecks[], appliesTo[] } },        // NEW
  requirements: { minimumVcpus|null, minimumMemoryMiB|null, source: "request"|"manifest"|"default", basis[] },  // NEW
  policy: { ... as before },
  result: { chosen, alternatives[], providers{aws,azure,gcp,digitalocean,hetzner,fly}, rejected[], ...as before,
            latency: { basis: "not_requested"|"measured"|"estimated_distance"|"not_measured",
                       measured, probesRegistered, limitEnforced, note } } }                     // NEW
```

**Candidate** (`chosen` / `alternatives[]`):
- As before: `offer` (now with optional `disk`, `egress`, `price.monthlyUsd`), `monthlyComputeUsd`, `monthlyComparedUsd`, `hourlyComputeUsd`, `score`, `warnings`, …
- **new** `priceBasis`, `priceCapturedOn?`, `latencyBasis`, `monthlyEgressUsd?`.
- **Read the cost from `result.chosen.monthlyComparedUsd`**: decimal string, USD/month, compute plus requested egress. Show `priceBasis` and `priceCapturedOn` next to it.

**Errors**:
- 400 `invalid_request`: bad input, or an unenforceable manifest topology, as before.
- 503 `platform_store_unavailable` / `compute_catalog_unavailable`: only when the snapshot fallback is disabled, and always in production unless the operator opts in.
- A provider-map consumer that indexed `aws|gcp|azure` must tolerate the three new keys.

## 7. Tests and CI equivalents

New tests:
- `tests/compute-catalog/snapshot-catalog.test.ts` (23): builder, validation, staleness labelling, monthly caps on both paths, egress, CPU-only GPU fix, latency fallbacks, weight default, manifest derivation.
- `tests/compute-catalog/bundled-snapshot.test.ts` (9): bundled files valid, at least 5 spot checks each, schema normalization, every provider answers, merge rules.
- `tests/compute-catalog/collect-stream.test.ts` (12).
- `tests/compute-catalog/recommend-route.test.ts` (+6 route tests): snapshot fallback for missing and invalid catalogs, merge, merge-failure, `{}` and manifest derivation, latency fallback. The existing 503 test now sets `ZENITH_COMPUTE_SNAPSHOT_FALLBACK=0`. The existing suites pin live-only mode, and all their assertions are unchanged.
- `tests/placement/recommend-baseline.test.ts` (7), `tests/placement/gcp-egress-gib.test.ts` (4), `tests/capabilities/demo-signing-key.test.ts` (8).

| Command | Result |
|---|---|
| `NODE_OPTIONS=--max-old-space-size=5120 node scripts/ci/run-gate.mjs core --run --step typecheck` | exit 0 |
| `node scripts/ci/run-gate.mjs core --run --step lint` | exit 0 (0 errors; the same 3 vendored opa-wasm warnings as baseline) |
| `npx vitest run tests/compute-catalog` | 31 files, **419 passed** (368 at start) |
| `npx vitest run tests/placement tests/actions/placement.test.ts tests/cost` | 36 files passed / 5 skipped; 436 passed |
| `npx vitest run tests/capabilities tests/credentials tests/docs/operator-docs.test.ts` | 1240 passed / 46 skipped |
| `core --step unit --shard 1/3` | 8775 passed, 4 failed: all in `acceptance/default-stack-shutdown-diagnostics` (env-only) |
| `core --step unit --shard 2/3` | 8895 passed, 4 failed: `ci/guest-file-write-gate` (1) and `deploy/default-stack-j4` (3) (env-only) |
| `core --step unit --shard 3/3` | 8528 passed, 2 failed: `hosted/build/recipe-worker-child-compatibility` and `machines/ssm-documents` PortCheck (env-only) |

**Env-only failures.** All 10 are the same tests the audit reproduced on `origin/master` in this container, from the root user, Node 22.23.5 instead of the pinned 22.23.3, and the missing `getent`. None of them touches the files changed here.

The first shard-1 run also failed 2 compute-catalog tests: `bundled-snapshot` and `platform-prices` read fields as `undefined`. That run was loading modules while I edited `price-book.ts`/`money.ts`. Both tests pass on the committed code, and the re-run of shard 1 shown above has no compute-catalog failures.



## 8. Credentials and operator actions still needed

1. **Renew the live-scope approval.** `docs/build/production/permissions.json` → `approval` expired on 2026-11-23 (approvedBy Saivedant Hava, digest `804c6aaf…`).
   - A person must re-approve the current manifest digest; this branch does not change or extend it.
   - Then set `ZENITH_LIVE_SCOPE_FILE` and `ZENITH_LIVE_CATALOG_REFRESH=1` and run the scheduled refresh (`deploy/compute-catalog/README.md`).
   - us-east-1 and us-west-2 now stream instead of failing on the cap.
2. **AWS credentials** through the SDK chain for `awsInventory`, plus GCP and Azure token files (still not auto-minted; audit finding 5).
3. **Production**: either publish a reconciled catalog, or knowingly set `ZENITH_COMPUTE_SNAPSHOT_FALLBACK=1` to serve labelled snapshot prices.
4. **Register latency probes** per audience for measured latency: `docs/compute-catalog/latency-probes.md`.
5. **Refresh the snapshot** periodically by adding a new dated directory. It is never edited in place.

## 9. Snapshot spot checks (2026-12-09)

#### aws: 13 types, 7 regions, 90 priced cells. Spot checks 13/13 MATCH

Sources (full URLs, fetch times and sha256 are in the JSON): `aws.amazon.com`, `b0.p.awsstatic.com`, `docs.aws.amazon.com`, `pricing.us-east-1.amazonaws.com`

| Item | Snapshot | Official (independent fetch) | Verdict |
|---|---|---|---|
| AWS t3.micro us-east-1 Linux on-demand | 0.0104000000 | 0.0104000000 | MATCH |
| AWS m6i.large us-east-1 Linux on-demand | 0.0960000000 | 0.0960000000 | MATCH |
| AWS m7g.large us-east-1 Linux on-demand | 0.0816000000 | 0.0816000000 | MATCH |
| AWS c6i.xlarge us-east-1 Linux on-demand | 0.1700000000 | 0.1700000000 | MATCH |
| AWS t4g.medium us-east-1 Linux on-demand | 0.0336000000 | 0.0336000000 | MATCH |
| AWS g5.xlarge us-east-1 Linux on-demand | 1.0060000000 | 1.0060000000 | MATCH |
| AWS t3.micro ap-south-1 Linux on-demand | 0.0112000000 | 0.0112000000 | MATCH |
| AWS m6i.large ap-south-1 Linux on-demand | 0.1010000000 | 0.1010000000 | MATCH |
| AWS m7g.large ap-south-1 Linux on-demand | 0.0583000000 | 0.0583000000 | MATCH |
| AWS t4g.medium ap-south-1 Linux on-demand | 0.0224000000 | 0.0224000000 | MATCH |
| AWS c6i.xlarge ap-south-1 Linux on-demand | 0.1700000000 | 0.1700000000 | MATCH |
| AWS g5.xlarge ap-south-1 Linux on-demand | 1.2080000000 | 1.2080000000 | MATCH |
| AWS internet egress first tier (us-east-1) | 0.09 | 0.09 | MATCH |

#### azure: 9 types, 6 regions, 54 priced cells. Spot checks 9/9 MATCH

Sources (full URLs, fetch times and sha256 are in the JSON): `azure.microsoft.com`, `learn.microsoft.com`, `prices.azure.com`

| Item | Snapshot | Official (independent fetch) | Verdict |
|---|---|---|---|
| Azure Standard_D2s_v5 eastus Linux pay-as-you-go | 0.096 | 0.096 | MATCH |
| Azure Standard_B2s westeurope Linux pay-as-you-go | 0.048 | 0.048 | MATCH |
| Azure Standard_E2s_v5 southeastasia Linux pay-as-you-go | 0.152 | 0.152 | MATCH |
| Azure Standard_D2ps_v5 centralindia Linux pay-as-you-go | 0.0506 | 0.0506 | MATCH |
| Azure Standard_NC4as_T4_v3 westeurope Linux pay-as-you-go | 0.658 | 0.658 | MATCH |
| Azure Standard_F2s_v2 northeurope Linux pay-as-you-go | 0.096 | 0.096 | MATCH |
| Azure Standard_D8s_v5 westus2 Linux pay-as-you-go | 0.384 | 0.384 | MATCH |
| Azure Standard_B2ms eastus Linux pay-as-you-go | 0.0832 | 0.0832 | MATCH |
| Azure internet egress first paid tier (NA/EU, Microsoft network routing) | 0.087 | 0.087 | MATCH |

#### digitalocean: 19 types, 15 regions, 243 priced cells. Spot checks 7/7 MATCH

Sources (full URLs, fetch times and sha256 are in the JSON): `docs.digitalocean.com/facts/v1/availability.json`, `docs.digitalocean.com/platform/billing/bandwidth/`, `docs.digitalocean.com/platform/regional-availability/`, `docs.digitalocean.com/products/droplets/details/pricing/`, `www.digitalocean.com/pricing/calculator`, `www.digitalocean.com/pricing/droplets`

| Item | Snapshot | Official (independent fetch) | Verdict |
|---|---|---|---|
| DigitalOcean s-1vcpu-1gb hourly | 0.00893 | 0.00893 | MATCH |
| DigitalOcean c-2 monthly | 42.00 | 42 | MATCH |
| DigitalOcean g-2vcpu-8gb hourly | 0.09375 | 0.09375 | MATCH |
| DigitalOcean s-4vcpu-8gb-amd monthly | 56.00 | 56 | MATCH |
| DigitalOcean s-2vcpu-4gb-intel hourly | 0.04167 | 0.04167 | MATCH |
| DigitalOcean s-2vcpu-4gb monthly (rendered HTML table) | 24.00 | 24.00 | MATCH |
| DigitalOcean droplet transfer overage per GiB | 0.01 | 0.01 | MATCH |

#### fly: 23 types, 17 regions, 391 priced cells. Spot checks 10/10 MATCH

Sources (full URLs, fetch times and sha256 are in the JSON): `docs.fly.io/about/pricing`, `docs.fly.io/about/pricing.md`, `docs.fly.io/reference/regions`, `fly.io/pricing/`

| Item | Snapshot | Official (independent fetch) | Verdict |
|---|---|---|---|
| Fly shared-cpu-1x@512MB iad 30-day monthly | 3.69 | 3.69 | MATCH |
| Fly shared-cpu-1x@1024MB iad 30-day monthly | 6.70 | 6.70 | MATCH |
| Fly shared-cpu-2x@2048MB iad 30-day monthly | 13.39 | 13.39 | MATCH |
| Fly performance-2x@4096MB iad 30-day monthly | 66.00 | 66.00 | MATCH |
| Fly shared-cpu-1x@1024MB fra 30-day monthly | 7.73 | 7.73 | MATCH |
| Fly shared-cpu-1x@1024MB sin 30-day monthly | 8.50 | 8.50 | MATCH |
| Fly performance-16x@32768MB iad 30-day monthly | 528.02 | 528.02 | MATCH |
| Fly shared-cpu-8x@2048MB iad 30-day monthly | 17.55 | 17.55 | MATCH |
| Fly performance-4x@8192MB iad 30-day monthly | 132.01 | 132.01 | MATCH |
| Fly regional price multipliers (17 regions), docs vs fly.io/pricing | gru=1.615384615, jnb=1.302884615 | gru=1.615384615, jnb=1.302884615 | MATCH |

#### gcp: 11 types, 6 regions, 63 priced cells. Spot checks 10/10 MATCH

Sources (full URLs, fetch times and sha256 are in the JSON): `cloud.google.com/products/compute/pricing/accelerator-optimized`, `cloud.google.com/products/compute/pricing/general-purpose`, `cloud.google.com/vpc/network-pricing`, `docs.cloud.google.com/compute/docs/general-purpose-machines`

| Item | Snapshot | Official (independent fetch) | Verdict |
|---|---|---|---|
| GCP e2-standard-2 us-central1 on-demand | 0.06701142 | 0.06701142 | MATCH |
| GCP e2-micro asia-south1 on-demand | 0.010060545 | 0.010060545 | MATCH |
| GCP e2-medium us-east1 on-demand | 0.03350571 | 0.03350571 | MATCH |
| GCP e2-standard-8 europe-west1 on-demand | 0.29486184 | 0.29486184 | MATCH |
| GCP n2-standard-4 europe-west3 on-demand | 0.250248 | 0.250248 | MATCH |
| GCP n2-standard-2 asia-southeast1 on-demand | 0.119806 | 0.119806 | MATCH |
| GCP t2a-standard-2 asia-southeast1 on-demand | 0.09496 | 0.09496 | MATCH |
| GCP g2-standard-4 us-central1 on-demand (incl. 1x L4) | 0.706832276 | 0.706832276 | MATCH |
| GCP g2-standard-4 europe-west3 on-demand (incl. 1x L4) | 0.83302753 | 0.83302753 | MATCH |
| GCP g2-standard-4 asia-south1 on-demand (incl. 1x L4) | 0.735779379 | 0.735779379 | MATCH |

#### hetzner: 26 types, 6 regions, 78 priced cells. Spot checks 7/8 MATCH

Sources (full URLs, fetch times and sha256 are in the JSON): `www.hetzner.com/_resources/app/data/app/live_data_prices.json`, `www.hetzner.com/_resources/app/data/bench/cloud_data.json`, `www.hetzner.com/cloud/`, `www.hetzner.com/cloud/cost-optimized/`, `www.hetzner.com/cloud/general-purpose/`, `www.hetzner.com/cloud/regular-performance/`

| Item | Snapshot | Official (independent fetch) | Verdict |
|---|---|---|---|
| Hetzner CPX22 nbg1 monthly USD | 22.99 | 22.99 | MATCH |
| Hetzner CCX13 hel1 hourly USD | 0.068100 | 0.068100 | MATCH |
| Hetzner CPX31 ash monthly USD | 73.49 | 73.49 | MATCH |
| Hetzner CCX33 sin monthly USD | 205.99 | 205.99 | MATCH |
| Hetzner CPX02 hel1 hourly USD | 0.009600 | 0.009600 | MATCH |
| Hetzner CX23 nbg1 monthly EUR incl. primary IPv4 (rendered page) vs live JSON EUR + IPv4 EUR 0.50 | 5.99 | 5.99 | MATCH |
| Hetzner SIN traffic overage USD per TB | 8.30 | 8.49 | MISMATCH |
| Hetzner EU traffic overage USD per TB | 1.20 | 1.20 | MATCH |


## 10. Screenshots (`docs/fixes/2026-12-09/shots/cloud-catalog/`, real and unedited)

These come from a local production build (`npm run build` and `next start`) in demo mode:
- `ZENITH_DEMO_MODE=1 ZENITH_STORE=file ZENITH_FAST=1 ZENITH_AGENT_CONTROL=0 ZENITH_PLATFORM_DB=pglite`
- empty Supabase variables
- **no** `ZENITH_CONTROL_SIGNING_JWK`
- no compute catalog configured

Chromium was driven by Playwright with all non-localhost navigation blocked. 0 requests were blocked.

| File | Shows |
|---|---|
| `desktop-01-placement.png`, `mobile-01-placement.png` | Placement screen |
| `desktop-02-compare-europe.png`, `mobile-02-compare-europe.png` | Compare (europe, unconnected clouds included) now runs without a signing key. The audit's "cannot be signed" error is gone, and "ap-south-1" appears 0 times. The seed has no verified connections, so the honest result is "no verified connection". |
| `desktop-03-api-empty-body.png` | `{}` returns 200: snapshot catalog, requirements derived from the seeded manifest (3 vCPU / 3072 MiB), DigitalOcean c-4 at $84/mo with `priceCapturedOn 2026-12-09`, latency `not_requested` |
| `desktop-03-api-latency-europe.png` | `latencyWeight 0.5`, audience europe, 0 probes: `chosen` is set (fra1); latency is `estimated_distance`, flagged "Latency not measured" |
| `desktop-03-api-d7-only.png` | DigitalOcean, Hetzner and Fly only, with 500 GiB egress inside the allowance |

The API screenshots are the live JSON responses from the signed-in browser context, rendered as excerpted text. This endpoint has no UI yet (PR #67).

Observed in production mode with no reconciliation directory: `catalog.liveCatalog` reads `"invalid"` rather than `"missing"`, because the admitted-catalog loader reports a missing reconciliation as a validation error.

## 11. Still open

- **The deploy plan still ignores the staged placement and its cost** (audit finding 7), and the management-mode choice (D3) is not built. Both are outside this area and belong to session 6.
- **The placement UI (master's solver)** still doesn't consume `/compute-recommendations`. The D7 providers exist only in the compute catalog, not in master's static placement catalog (`placement/catalog/2026-10.json`).
- **Probe targets** accept `aws|gcp|azure` only, so D7 providers get distance estimates.
- **AWS spot rows** are still not applied to regional offers (finding 10). GCP CUDs, Savings Plans and egress volume tiers are not modeled.
- **Collector**: a body that stalls mid-stream is not retried, network errors are not retried, `generations/` pruning is not done, and GCP/Azure tokens are not minted (finding 5, partial).
- **GCP refresh normalizer** (`placement/catalog-refresh/normalize-gcp.ts`) still reads other per-GiB SKUs (inter-region, NAT, storage) as per GB. Internet egress is corrected at merge time.
- **The placement catalog version** stays `2026-10-05.2`. Bumping it touches `docs/COST.md` and three test pins.
- **Behaviour change**: with no environment and no declared location, the AWS RDS "≥2 zones" floor no longer applies to every provider's candidates.

## 12. Verify

```bash
git fetch origin fix/cloud-catalog && git checkout fix/cloud-catalog && npm ci
npx vitest run tests/compute-catalog tests/placement tests/actions/placement.test.ts tests/capabilities/demo-signing-key.test.ts
NODE_OPTIONS=--max-old-space-size=5120 node scripts/ci/run-gate.mjs core --run --step typecheck
node scripts/ci/run-gate.mjs core --run --step lint
# demo app, no signing key, no catalog:
export ZENITH_DATA=$PWD/.data-demo ZENITH_STORE=file ZENITH_FAST=1 ZENITH_AGENT_CONTROL=0 ZENITH_PLATFORM_DB=pglite ZENITH_DEMO_MODE=1 NEXT_PUBLIC_SUPABASE_URL= NEXT_PUBLIC_SUPABASE_ANON_KEY=
npx tsx scripts/seed.ts && NODE_OPTIONS=--max-old-space-size=5120 npm run build && npx next start -p 3400
# /platform/placement → europe → Compare placement; or POST {} to /api/platform/v1/environments/env-staging/compute-recommendations from the browser session
```

## 13. Shared files touched (for integration)

- `docs/platform/operations/DEPLOYING.md`: two env-var rows. A conflict is possible with the D1 session's `ZENITH_DEMO_MODE` row; keep one.
- `docs/RUNNING.md`: demo-mode section.
- `src/lib/credentials/signing/index.ts`: demo-key hook.
- `src/lib/placement/catalog/2026-10.json`: GCP egress entries.
- **Not touched**: `package.json`, `package-lock.json`, `next.config.ts`, `middleware.ts`, and no migrations. The SQLite catalog stores offers as JSON, so no schema migration was needed.
