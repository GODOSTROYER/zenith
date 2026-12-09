# Native VM catalog and recommendations

Written against branch `prepan`, implementation snapshot `8d35cff37e30322795d2897f219184e434996b1c` (updated 2026-12-08).

Zenith ranks native VM configurations across AWS, Google Cloud, and Azure. It retains the provider's region, hardware, purchase terms, observation time, and eligibility evidence for each comparison. The operator publishes inventory and rates, and the environment API applies the caller's hardware, budget, and latency requirements.

## Implementation and rollout plan

| Step | Delivered on this branch | Production acceptance |
|---|---|---|
| 1. Discover inventory | Enumerate EC2, GCP machine types, and Azure Resource SKUs. Resolve the approved scope and retain exclusions by region. | Reconcile official region/type counts with each approved account. Investigate every missing region and unpriced family. |
| 2. Keep prices current | Refresh the VM catalog on a timer, publish atomically, and query native service tariffs separately. | Observe two scheduled cycles, force a failed refresh, and confirm the last good version and stale-data alarms. |
| 3. Measure latency | Place a probe in each audience network. Publish authenticated TCP connect measurements per environment and region. | Verify the probe vantage, endpoint identity, minimum sample count, freshness, and behavior after a probe outage. |
| 4. Compare the requested workload | Apply hardware and policy filters, explicit purchase preferences, evidenced regional usage charges, and exact monthly budget limits before ranking. | Reconcile a low-memory VM, an exact memory-heavy shape, an accelerator workload, and a licensed VM against provider quotes. Compare each with two latency weights. |
| 5. Operate the service | Return source timestamps, score contributions, rejection reasons, selected terms, and regional coverage through the API and CLI. | Record cold-load memory, query latency, remaining coverage gaps, and a live read-only smoke test in the deployment environment. |

The fixtures exercise code paths offline. Production acceptance requires an approved scope, current evidence for the requested markets, and deployed audience probes. A recommendation screens offers for a potential deployment. Launch-time quota, capacity, image compatibility, and measured application performance require the target environment.

Hardware ranges use guest-visible vCPUs and MiB of RAM. A physical-core constraint uses a separate provider observation. Set `min` and `max` to the same value for an exact size. An oversized machine can qualify for a minimum and win on price or measured latency. CPU generation or workload throughput requires its own evidence.

## Production account rollout

Production recommendations require both the active catalog and a matching account reconciliation receipt. The API resolves the AWS account, GCP project and Azure subscription from verified workspace connections. A request can select hardware and pricing preferences. Only the operator chooses the evidence stores.

1. **Establish account scope.** Provide the current owner-approved `ZENITH_LIVE_SCOPE_FILE` and `ZENITH_LIVE_CATALOG_REFRESH=1`. Grant AWS STS identity and EC2 region, type and offering reads, Google Compute regions and machine types plus Billing Catalog reads, and Azure subscription locations and Compute Resource SKUs reads. Configure the account’s permitted regions in the refresh plan. Copy GCP and Azure token files through the deployment secret mechanism. An expired grant or account mismatch produces a recorded exclusion.
2. **Publish and reconcile.** The worker enumerates provider account regions, records restricted and out-of-scope regions, takes a second native inventory and price reading, and compares it to the exact published catalog. Individual offer and OS/tenancy prices require current, matching source evidence. Keep the receipt, native page archives and checksums in a private volume. Review `coverage.json` and `exclusions.ndjson` for per-region counts, missing prices, stale rates and differing meters. An unknown account directory has a null denominator.
3. **Publish applicable account terms.** Use the billing export or signed contract for the target account. Publish its source-bound terms for the exact Zenith workspace, environment and provider account. Check a matching offer and an offer without an applicable term. The quote reports the chosen basis and reason for public fallback. Unsupported required charges exclude the quote. [Account pricing formats](../../compute-account-terms.md)
4. **Register and deploy probes.** Obtain the intended audience’s actual worker hostname and each regional TLS endpoint identity and IP. Install the registered configuration on that worker and share the protected evidence store with the API. Check `compute:latency -- status --all-registered --catalog <published-catalog>`. Review every audience/region cell, timestamp, sample count and exclusion. Configure the API with the same registration and observation directories. [Worker installation and coverage](../../../deploy/compute-latency/README.md)
5. **Exercise the serving API.** For each target account, run public and negotiated scenarios and repeat a latency-weighted request. Check the selected amount and basis against the source export. Confirm that a stale price, changed catalog file, mismatched account and stale probe each remove the affected rate or observation. Record scope, catalog SHA-256, receipt assessment time and applicable exclusions before declaring regional coverage.

For a single read-only assessment against an existing catalog, use the following command. The output directory must be new.

```sh
npm run compute:reconcile -- --config /etc/zenith/compute-catalog.json \
  --catalog /var/lib/zenith/compute-catalog/current/catalog.sqlite \
  --out /var/lib/zenith/compute-catalog/assessment-001
```

A verified report exits 0. Partial or blocked coverage exits 2. The serving path only accepts independently admitted hardware and current rates from the matched account. An admitted machine with an excluded public meter can still qualify for a documented negotiated rate. Missing, mismatched or expired receipts close production recommendations until valid evidence is available.

For scheduled publication, configure the paired publisher and API paths in the [worker guide](../../../deploy/compute-catalog/README.md#publish-a-reconciled-production-generation). The production CLI reads the same scoped sources as the API. Supply `--workspace`, `--environment`, and the intended `--aws-account`, `--gcp-project` or `--azure-subscription` values. The CLI takes its comparison timestamp from the service clock. Outside production, explicitly pass `--offline` for historical replay with local files.

[December 8 coverage report and per-location exclusions](../../build/production/evidence/compute-coverage/2026-12-08/README.md)

## Provider inputs and supported joins

| Provider | Inventory and price inputs | Normalization |
|---|---|---|
| AWS | Regional EC2 Price List files and optional EC2 type and offering inventories | Native hardware and zonal availability, joined to shared hourly Linux, Windows, RHEL, SUSE and Ubuntu Pro rates by native billing operation |
| GCP | Zonal and aggregated Compute machine types, individual custom `machineTypes.get` responses, Compute Engine billing SKUs | Predefined and custom CPU/RAM meters, separate extended-memory meters, and documented shared VM-hour bundles |
| Azure | Subscription Resource SKUs and regional Retail Prices | ARM capabilities with zonal overrides, location restrictions, constrained vCPUs, and separate Linux and Windows Consumption meters |

For GCP, supported predefined CPU/RAM families are E2, N1, N2, N2D, N4,
N4A, N4D, T2A, T2D, C2, C2D, C3, C3D, C4, C4A, and C4D. The catalog
uses dedicated custom SKUs for E2, N1, N2, N2D, N4, N4A, and N4D. Extended
memory uses a separate GiB-hour meter above 6.5 GiB per vCPU for N1 and
8 GiB per vCPU for the other supported extended-memory families. N1 f1-micro
and g1-small use VM-hour bundles. Exact zonal machine evidence supplies the
CPU count and memory. Unmatched families, GPUs, E2 shared-core shapes, and
mandatory local-SSD variants retain their hardware and an explicit unpriced
state in the baseline catalog. Complete regional VM bindings can supplement
non-shared-core machines with their native component rates. Missing, ambiguous or future meter versions cannot establish a price.
See [public Compute SKU labels](https://cloud.google.com/skus/sku-groups/on-demand-compute-in-india)
and [custom memory rules](https://docs.cloud.google.com/compute/docs/instances/creating-instance-with-custom-machine-type).

AWS metadata that omits CPU sharing behavior leaves CPU mode unknown.
Legacy minimum-size requests default to x86 and sustained CPU. Structured hardware requests include both known architectures and all CPU modes unless restricted. Strict offering selection still requires fresh native inventory.

Each offer must cite the right evidence kind: pricing sources establish prices,
and native inventory sources establish hardware. AWS Price List products can
also establish hardware fields. Inventory-only evidence cannot establish a rate.

`offeringState: offered` means the imported inventory reports an offering. It does
not mean a tenant is eligible, has quota, has a compatible image, or can launch
there now. Azure subscription restrictions and GCP obsolete/deleted machine types
are retained as `catalog_only`. Restricted offers can still appear as discovery
options with explicit warnings; they are never asserted to be deployable.

Source scope matters. GCP project inventory and Azure subscription inventory are
collected for the explicit account scope. A server-wide operator catalog can
contain these scope identifiers in source URLs. Publish only catalog metadata
appropriate to share with the deployment's authenticated workspaces. Keep production billing evidence scoped to the workspace, environment and billed child account.
Current launch quota, image compatibility, and capacity require separate
account-specific checks.

## Collect a new snapshot archive

Use the repository's supported Node 22 runtime and installed dependencies:

```sh
npm run compute:catalog -- --help
```

Network collection requires `ZENITH_LIVE_CATALOG_REFRESH=1`. The CLI never enables
that gate itself. `import`, `inspect`, and `recommend` are offline commands.
Each fetch requires either `--regions` or `--all-regions`, plus a new output
directory. For GCP and Azure, `--all-regions` expands to the approved regions
in the matching sandbox. The archive records this exact set so offline import
restricts global inventory to the same locations.

### Approved read scope

Collection also requires a current, operator-approved scope manifest selected
with `ZENITH_LIVE_SCOPE_FILE`. The repository's committed approval is preserved;
it does not grant the new `compute-catalog` operation. Prepare an operator-owned
copy with a dedicated entry under `harnesses`, granting only the provider reads
needed for the collection:

```json
{
  "compute-catalog": {
    "description": "Read-only native VM catalog collection",
    "providers": ["public", "aws", "gcp", "azure"],
    "actions": ["read"],
    "maxRunUsd": 0
  }
}
```

Public AWS price-only collection uses the `public` grant. AWS inventory uses
`aws`; authenticated GCP and Azure reads use their corresponding grants and
confirmed sandbox identities. The explicit GCP project and Azure subscription
must match the manifest. Inventory/output region checks use its provider region
allowlists. GCP/Azure APIs still return global metadata within the matched
project/subscription; a permitted output region does not imply region-confined
network responses.

AWS inventory resolves the SDK credential chain, verifies the account with
STS GetCallerIdentity, and uses those verified credentials for the EC2 reads.
Account mismatch or failed verification stops collection before regional reads.
[STS GetCallerIdentity](https://docs.aws.amazon.com/STS/latest/APIReference/API_GetCallerIdentity.html)

Review the complete copied manifest, including its identities, regions, grants,
and budgets, then approve that exact copy through the existing interactive CLI:

```sh
export ZENITH_LIVE_SCOPE_FILE=/secure/compute-catalog-scope.json
node --import tsx scripts/release/permissions-cli.ts show
node --import tsx scripts/release/permissions-cli.ts approve --by "Your name"
```

Keep `ZENITH_LIVE_SCOPE_FILE` set for the fetch commands below. Both the CLI and
collector check the scope before provider I/O; the CLI checks it before opening
token files. A missing grant, mismatched identity/region, stale digest, or expired
approval refuses collection. Offline import, inspection, and recommendation do
not need this approval. No live scope was approved or exercised by the feature's
offline verification.

### AWS

Public Price List downloads do not use AWS credentials. Add `--aws-inventory` to
explicitly use the normal AWS SDK credential chain for inventory reads. The
principal needs `ec2:DescribeInstanceTypes` and
`ec2:DescribeInstanceTypeOfferings` in the requested, enabled regions.

```sh
ZENITH_LIVE_CATALOG_REFRESH=1 npm run compute:catalog -- fetch \
  --provider aws --regions ap-south-1,us-east-1 \
  --aws-inventory --out .data/compute-catalog/raw/aws-2026-11-27
```

Price-only `--all-regions` follows the entire public regional price index.
With `--aws-inventory`, it selects the intersection of published locations
and the approved AWS region list. The archive records the collected regions.
An empty intersection stops before STS or regional requests. A separate public
price-only archive can include locations outside the native account's scope.
Inventory reads fail the complete collection if the
credential cannot read a requested ordinary region. Do not assume one credential
covers every enabled region, GovCloud, or China partition. Price-index entries
for Local/Wavelength Zone locations stay distinct price-only scopes; they are
not sent to an EC2 regional SDK endpoint or assigned their parent region's price.
If regional offering inventory includes Local, Wavelength, or unrecognized zone
locations, those offerings remain visible but unpriced. Only ordinary AZ names
and IDs can inherit their parent region's price; special zones need their own
authoritative pricing join.

### GCP

Provide an explicit project, an enabled Compute API with permission to list
machine types, and an access token accepted by the Compute and Billing Catalog
APIs. Store the short-lived token in an operator-protected file. The collector sends the token in the Authorization header.

```sh
ZENITH_LIVE_CATALOG_REFRESH=1 npm run compute:catalog -- fetch \
  --provider gcp --all-regions \
  --gcp-project your-project-id --gcp-token-file /secure/gcp-access-token \
  --out .data/compute-catalog/raw/gcp-2026-11-27
```

The collector follows global inventory and billing pagination. To discover custom machines from a workload, pass `--gcp-custom-workloads workloads.json` to `fetch`, or set `gcpCustomWorkloads` on the GCP source in the refresh config. Both accept the same array.

```json
[
  { "vcpus": { "min": 3 }, "memoryMiB": { "min": 38912 }, "series": ["n2", "e2"] }
]
```

Each dimension supports inclusive `min` and `max`. Set them equal for an exact size. Optional `zones` and `series` narrow the search. In a zone listing both example series, the planner requests an N2 shape with four vCPUs and extended memory, plus six-vCPU standard-memory N2 and E2 shapes. The ranker can then compare their actual regional rates.

The planner uses published numeric custom sizing rules for N1, E2, N2, N2D, N4, N4D and N4A, including valid CPU counts, memory ratios, 256 MiB increments and extended memory limits. It chooses the smallest legal memory quantity in the range for each CPU count. With a CPU upper bound it tests each legal count in range. With only a CPU lower bound it stops at the first standard-memory fit for each series. Subsequent larger standard shapes use at least as many units of each component under that series' public CPU/RAM rates. Shape-specific private contracts and extra resource preferences can value oversized machines differently. The general-purpose planner covers full-vCPU shapes. Shared-core E2, attached accelerators, and G2 custom sizing use separate provider rules. [Google Cloud custom machine sizing](https://docs.cloud.google.com/compute/docs/instances/creating-instance-with-custom-machine-type#limitations)

Native inventory establishes which series exist in an approved zone. Further candidates require a matching native machine response before entering the catalog. A 404 for a derived or queued shape omits that shape. For mandatory exact configurations, repeat `--gcp-custom-machine` with complete `zone/type` names. A missing mandatory target, a permission or transport failure, or a contradictory hardware response fails the staged collection. The custom lookup requires `compute.machineTypes.get` in addition to inventory list access. The per-refresh budget of 1,000 zonal lookups reserves capacity for operator-configured names and workloads. Excess operator targets require a narrower scope. For queued names that exceed the remaining capacity, the archive and published refresh status identify each skipped lookup in `deferredGcpCustomMachines`. A confirmed machine lacking complete regional price evidence remains unpriced. [Compute machineTypes.get](https://docs.cloud.google.com/compute/docs/reference/rest/v1/machineTypes/get)

Import restricts the normalized offers and coverage to the requested regions.
Partial or unreachable inventory scopes fail collection and offline import,
including top-level and scoped incomplete-result warnings. Native
`NO_RESULTS_ON_PAGE` empty pages remain valid. This implementation does not
silently accept an incomplete pagination chain.

#### Bind a complete custom VM tariff

For an unpriced zonal GCP machine, supply its native machine-types archive
envelope, a catalog built from that envelope, and a regional Compute Engine
tariff database. Copy each SKU and description from the tariff database. The
following fixture shows the configuration format for a machine with 4 vCPUs,
16 GiB, two GPUs and two local-SSD partitions. Replace the example identifiers,
descriptions, disk conversion and quantities with provider evidence for the
actual machine.

```json
{
  "provider": "gcp",
  "service": "6F81-5844-456A",
  "db": "./gcp-compute.sqlite",
  "hardwareSnapshot": "./gcp-archive/snapshot-00000.json",
  "region": "us-central1",
  "zone": "us-central1-a",
  "instanceType": "example-standard-4",
  "requiredComponents": ["cpu", "memory", "accelerator/example-gpu", "local-ssd"],
  "components": [
    {"key": "cpu", "sku": "EXAMPLE-CPU", "description": "Example Instance Core running in Americas", "unit": "h", "quantity": "4"},
    {"key": "memory", "sku": "EXAMPLE-RAM", "description": "Example Instance Ram running in Americas", "unit": "GiBy.h", "quantity": "16"},
    {"key": "accelerator/example-gpu", "sku": "EXAMPLE-GPU", "description": "Example GPU running in Americas", "unit": "h", "quantity": "2"},
    {"key": "local-ssd", "sku": "EXAMPLE-SSD", "description": "Example Local SSD running in Americas", "unit": "GiBy.h", "quantity": "750", "unitsPerPartitionHour": "375"}
  ]
}
```

The operator declares every mandatory charge and the per-partition billing
conversion from the provider's disk specifications. Zenith cross-checks CPU,
memory, accelerator types and counts, and bundled local SSD partition counts
against the native machine. The output preserves each meter, unit, quantity,
rate, validity and hourly contribution. Missing, ambiguous or stale evidence
stops the binding. For offline analysis, create a new output file and assemble an environment replay book as shown below. Production pricing for a custom machine requires admitted hardware and either an independently reconciled native price or an applicable account book covering that configuration. [Account publication](../../compute-account-terms.md)

```sh
npm run compute:vm-bindings -- --config binding.json --catalog catalog.sqlite --out custom-vm-options.json
npm run compute:price-book -- publish --workspace WORKSPACE --environment ENVIRONMENT --dir /secure/price-books --options custom-vm-options.json
```

### Azure

Provide an explicit subscription and an ARM access token with Resource SKUs read
access, including `Microsoft.Compute/skus/read`. The inventory endpoint uses the
token; the public Retail Prices endpoint does not receive it. This collector uses
Azure's public commercial endpoints.

```sh
ZENITH_LIVE_CATALOG_REFRESH=1 npm run compute:catalog -- fetch \
  --provider azure --regions centralindia,eastus \
  --azure-subscription 00000000-0000-0000-0000-000000000000 \
  --azure-token-file /secure/azure-arm-access-token \
  --out .data/compute-catalog/raw/azure-2026-11-27
```

Resource SKUs can return subscription-wide inventory. Retail Prices queries
batch up to 20 approved locations and follow every page in each batch. Import
filters the final inventory to the authorized output regions. Server-provided continuations must remain on their allowlisted host and
API path. Redirects are not followed.

Source URLs reject credential query parameters, including OAuth refresh/ID and
session-token aliases. Native `NextToken`, `pageToken`, and `$skiptoken` cursors
remain supported. These checks supplement the operator's responsibility to
provide credential-free evidence; they do not establish a snapshot's authenticity.

### Archive properties

An archive contains `manifest.json` and individually checksummed
`snapshot-00000.json` files. Each snapshot keeps its native API response, source
URL, retrieval time, provider kind, and response hash. The manifest separately
hashes the exact stored envelope bytes. This detects archive corruption; hashes
are not provider signatures or proof that a manually supplied snapshot is true.

Collection writes into a private staging directory and publishes it only after
every page succeeds. Failure removes staging files. Files use mode `0600` and
new directories `0700`. These protections supplement the operator's disk and
credential controls. Archive metadata can still identify projects/subscriptions.

## Import, inspect, and publish

Import verifies every archive file and its page chain, normalizes AWS one region
at a time, then validates the merged catalog before atomically writing the
explicit output. A bad import leaves the previous catalog file intact.

```sh
NODE_OPTIONS=--max-old-space-size=6144 npm run compute:catalog -- import \
  --snapshots .data/compute-catalog/raw/aws-2026-11-27 \
  --snapshots .data/compute-catalog/raw/gcp-2026-11-27 \
  --snapshots .data/compute-catalog/raw/azure-2026-11-27 \
  --version 2026-11-27.1 \
  --out .data/compute-catalog/catalog-2026-11-27.1.json

npm run compute:catalog -- inspect \
  --catalog .data/compute-catalog/catalog-2026-11-27.1.json
```

For production, point `ZENITH_COMPUTE_CATALOG_PATH` and `ZENITH_COMPUTE_RECONCILIATION_DIR` to the catalog and receipt in the same published generation. Replicas need a consistent pair and access to the applicable account books and registered probe records. Retain older generation pairs for rollback. [Paired publication](../../../deploy/compute-catalog/README.md#publish-a-reconciled-production-generation)

For offline import inspection and replay, set `--catalog` to the absolute imported filename. The default catalog path is `$ZENITH_DATA/compute-catalog/catalog.json`; `ZENITH_DATA` defaults to `.data`.

The reader caches a validated snapshot by file identity and modification state.
An atomic replacement is read and validated on the next request; a malformed or
missing replacement fails closed instead of silently serving a prior success.

`--input <file>` also accepts one or more small offline native-response envelopes:

```json
{
  "schemaVersion": 1,
  "snapshots": [
    {
      "kind": "aws_instance_types",
      "region": "ap-south-1",
      "url": "https://ec2.ap-south-1.amazonaws.com/?Action=DescribeInstanceTypes",
      "retrievedAt": "2026-11-27T00:00:00.000Z",
      "data": { "InstanceTypes": [] }
    }
  ]
}
```

This example deliberately contains no hardware or price. Supply complete actual
responses, including every continuation page and required price/inventory join.
Repeated `--input` files are joined together. Duplicate native offers across
separately imported archives are rejected; use one consistent snapshot revision
per scope. Re-importing an old snapshot does not renew its price freshness.

## Request a recommendation

Save a workload as `requirements.json`. This example asks for 12 through 24 vCPUs, at least 96 GiB of RAM, and sustained CPU. Linux and Windows are separate license choices. The Tokyo audience contributes 30% of the placement score through its measured latency.

```json
{
  "hardware": {
    "vcpus": {"min": 12, "max": 24},
    "memoryMiB": {"min": 98304},
    "cpuModes": ["sustained"]
  },
  "pricing": {
    "platforms": [
      {"operatingSystem": "linux", "tenancy": "shared"},
      {"operatingSystem": "windows", "tenancy": "shared"}
    ]
  },
  "hoursPerMonth": 600,
  "costWeight": 0.7,
  "latencyWeight": 0.3,
  "audience": [{"id": "tokyo", "weight": 1}],
  "limit": 10
}
```

Supply just the dimensions the application needs. `hardware: {}` searches all observed sizes in scope. An omitted dimension adds no constraint. A required characteristic with missing evidence produces a rejection. Existing callers may still send `minimumVcpus` or `minimumMemoryMiB`. Use `allowedProviders`, `allowedRegions`, `allowedZones` and `allowedArchitectures` to constrain compatible locations and instruction sets.

| Requirement | Request field | Meaning |
|---|---|---|
| Usable threads and memory | `hardware.vcpus`, `memoryMiB` | Inclusive minimum, maximum or exact quantity. Azure uses the constrained usable vCPU count when reported. |
| Physical cores and CPU sharing | `physicalCores`, `cpuModes` | Proven cores and acceptable sustained, burstable or shared operation. Shared CPU entitlement can differ from guest vCPU count. |
| Accelerators | `gpus`, `gpuDevice` | Total included GPU allocation, or devices meeting a model, count and per-device VRAM requirement together. A model-specific count requires whole identified devices. |
| Local storage and I/O | `localStorageBytes`, `networkBaselineGbps`, `maxNetworkInterfaces`, `maxDataDisks` | Included local storage, proven baseline bandwidth, interface limit and additional data disk limit. An observed storage lower bound can establish a minimum. |
| Provider-specific features | `providerCapabilities` | One compatible branch per provider. All rules in the matching branch must hold. Values accept exact scalar equality or numeric bounds. An empty branch permits that provider without native conditions. |

For a GPU workload, `"hardware": {"gpuDevice": {"models": ["A100"], "count": {"min": 2}, "memoryMiB": {"min": 40960}}}` requires two qualifying devices with at least 40 GiB each. For an application with separate AWS and Azure networking implementations, `"providerCapabilities": {"aws": {"EfaSupported": true}, "azure": {"AcceleratedNetworkingEnabled": true}}` expresses the alternatives it actually supports. Each name keeps the provider's own meaning. Inspect `offer.hardware.native` for available keys and types. Azure preserves up to 128 public scalar SKU capabilities and applies native zone overrides.

The default platform is Linux on shared tenancy. AWS list rates cover supported license-included OS operations and Azure list rates cover Windows VM meters. GCP premium images and other OS/tenancy combinations require complete, independently sourced billing evidence for the selected platform. Production contract records identify the operating system and tenancy. Historical environment books used Linux/shared for options without a platform. For dedicated instance terms, include applicable region-wide or ancillary fees in the modeled workload. `pricing.models` selects acceptable purchase models globally. `pricing.providerModels` can narrow the list per cloud. For example, an application allowed to restart on AWS alone may select global models `["on_demand","spot"]`, set `allowInterruptions: true`, and set `providerModels: {"gcp":["on_demand"],"azure":["on_demand"]}`.

Run the normal CLI from the deployment environment with the same published stores as the API. Supply at least one intended provider account. With `selectionMode: "connected_offerings"`, the CLI also requires platform-store access and checks the workspace’s verified connection for each account. Other selection modes use the supplied targets to select reconciled evidence. This example compares all three. For a latency-weighted request, configure the registered audience and observation directories used by the API.

```sh
export ZENITH_COMPUTE_CATALOG_PATH=/var/lib/zenith/compute-catalog/current/catalog.sqlite
export ZENITH_COMPUTE_RECONCILIATION_DIR=/var/lib/zenith/compute-catalog/current/receipt
npm run compute:catalog -- recommend --request requirements.json \
  --workspace "$WORKSPACE_ID" --environment "$ENVIRONMENT_ID" \
  --aws-account "$AWS_ACCOUNT_ID" --gcp-project "$GCP_PROJECT_ID" \
  --azure-subscription "$AZURE_SUBSCRIPTION_ID"
```

For historical replay use a separate non-production shell with `NODE_ENV` set to a non-production value and `ZENITH_COMPUTE_RECONCILIATION_DIR` unset. The optional `--price-book`, `--latency-file`, and `--now` flags belong to this explicit offline command.

```sh
npm run compute:catalog -- recommend --offline \
  --catalog .data/compute-catalog/catalog-2026-11-27.1.json \
  --request requirements.json
```

The same requirements are the JSON body of:

```text
POST /api/platform/v1/environments/<environment-id>/compute-recommendations
```

The REST handler uses existing session/linked-agent authentication, environment
ownership, `placement.solve` authorization, and admission/no-store behavior. A
linked agent needs the existing plan scope. It enforces explicit manifest
provider/region/residency requirements and the tightest applicable budget. Unknown
geography cannot satisfy a residency rule. The reused geography registry is
limited; adding worldwide residency metadata is a separate workstream.

The body cannot supply a catalog, path, connection list, latency evidence, or
apply flag. Scoped authorization runs before body validation, so malformed
requirements cannot reveal the existence of a forbidden environment. The
operator catalog is read only after authorization. Missing or
invalid catalogs return a redacted 503. As with existing placement POSTs, method
gating during read-only maintenance also blocks this endpoint.

The response contains environment/project/workspace IDs, a `policy` summary,
and `result`. The result includes `chosen` (or `null`), alternatives, total
considered/eligible/rejected counts, at most 500 rejection details, a truncation
flag, coverage, source evidence, score components, and cost exclusions.
`result.providers` returns the best qualifying offer and eligible and considered counts for each cloud, including clouds outside the global top results. `chosen.configuration` identifies the selected OS and tenancy. `offer.price` is the legacy Linux/shared list rate. The response carries the selected hourly and monthly compute estimate, monthly comparison total, and any commitment obligation. A pure upfront commitment has a null hourly quote. A usage scenario sets `costScope` to `modeled_usage`.

`selectionMode: "offered"` requires fresh offering evidence. `"connected_offerings"` also requires a verified workspace connection to the provider. `"discovery"` includes catalog-only entries for investigation. AWS checks hardware and the individual regional or zonal offering page independently. Legacy AWS catalogs need one unambiguous checksummed offering page for that region to qualify in strict modes. Recollect older paginated catalogs to associate each offer with its source. Price and inventory freshness default to 24 hours. A connection does not establish account-specific entitlement to each SKU.

### GCP custom shapes in a recommendation

The default for structured hardware is `customShapes: "plan"`. With CPU and memory bounds, the result proposes native lookups for the supported full-vCPU custom series observed in each permitted zone. Eligible environment price-book options with a matching custom machine name are checked first, including larger shapes with negotiated or shape-specific rates. The generator then considers the smallest suitable RAM size for each relevant CPU count under the documented series rules. Proposals are separate from ranked, verified inventory. The strategy covers common public CPU/RAM tariffs. A new private contract or shape outside this strategy requires its native price evidence and exact shape lookup.

`customShapes: "catalog"` ranks published offers only. The environment API additionally accepts `"queue"` to record bounded local demand for native verification by the scheduled collector. Set `ZENITH_COMPUTE_CUSTOM_QUEUE_DIR` to the same private local directory for both services. An approved collector in the corresponding GCP project and region verifies the exact machine with Google and publishes its available rates. Rerun the request after publication. Catalog lookups, immediate rankings, and planned proposals work with the queue disabled.

The response distinguishes pending targets from previously observed generated targets, and reports how many requests the queue accepted. It returns at most 64 in each list. If `truncated` is true, narrow the region, zone, or workload range. A false flag means the returned strategy fit within the response limit. Queue entries renew on demand and expire after seven days. The collector reserves its lookup budget for operator-configured targets before queued ones. The refresh status records deferred targets. See the [worker setup](../../../deploy/compute-catalog/README.md).

## Latency evidence and scoring

The ranker checks every eligible offer and retains the requested number of results. It minimizes the following preference score using fixed reference values. The defaults are $150 and 80 ms. Equal scores use the exact monthly comparison cost, then the stable offer ID.

```text
costWeight × monthlyComparedUsd / costReferenceUsd
  + latencyWeight × weightedLatencyP95Ms / latencyReferenceMs
```

Set `costWeight` to 1 for the lowest comparable price. For a 70/30 price/latency preference, set the weights to 0.7 and 0.3 and supply at least one audience. Every requested group must have 100 or more samples inside the freshness window, which defaults to 60 minutes. A hard latency ceiling applies separately to each group. The score uses the audience-weighted mean of the group p95 values.

The production API and normal CLI use registered, environment-scoped observations and the current service time. Their default metric is `tcp_connect_p95_ms`. Historical replay with `recommend --offline` can read separately measured `rtt_p95_ms` using `--latency-file` and evaluate it against the explicit `--now` time. The result records the selected metric. A required measurement that is missing, stale, or from a different metric excludes the candidate. Install the [audience probe and timer](../../../deploy/compute-latency/README.md).

## Service tariffs and workload costs

The production request uses applicable verified account terms and reports the basis of any public-price fallback. Workload charges require a current, account-bound flat meter for the requested region, key and unit. Publish source documents with `compute:price-book -- publish-account`. [Account export formats and supported terms](../../compute-account-terms.md)

For public tariff research or historical replay, sync the service price lists and bind the exact product and unit used by the workload. Use a separate SQLite output for each provider and service filter. Omitting the service filter enumerates the provider's service directory. The raw records retain pricing dimensions, tier thresholds, products, units, and term attributes. The AWS collector follows the separate Savings Plans indices. GCP commitment allocation and AWS Savings Plans shared-spend discount allocation require the actual contract and workload portfolio.

```sh
export ZENITH_LIVE_SERVICE_PRICES=1
npm run compute:prices -- sync --provider aws --db /srv/zenith/aws.sqlite
npm run compute:prices -- sync --provider azure --db /srv/zenith/azure.sqlite
npm run compute:prices -- sync --provider gcp --gcp-project "$GCP_PROJECT" --gcp-token-file /run/zenith/gcp-token --db /srv/zenith/gcp.sqlite
npm run compute:prices -- query --db /srv/zenith/aws.sqlite --service AmazonS3 --region us-east-1 --limit 20
```

Use an approved `service-prices` read grant for `public` (AWS and Azure) or `gcp` (Google Cloud). Each database records its collection scope and completion time. Queries support exact SKU/region/service filters and an `--after-id` cursor within a single snapshot.

For an offline replay book, collect AWS Spot with `compute:spot` with the inventory catalog, approved regions and a fresh output path. For AWS all-upfront EC2 reservations use `compute:reserved`. For Azure and GCP supported native purchase options use `compute:native-options`. The resulting files are arrays of options. The following command assembles historical environment fragments for offline replay. Keep them within the owning environment.

```sh
npm run compute:spot -- --regions us-east-1 --catalog /srv/zenith/catalog.sqlite --out /srv/zenith/aws-spot.json
npm run compute:reserved -- --db /srv/zenith/aws.sqlite --catalog /srv/zenith/catalog.sqlite --out /srv/zenith/aws-reserved.json
npm run compute:native-options -- --db /srv/zenith/azure.sqlite --catalog /srv/zenith/catalog.sqlite --out /srv/zenith/azure-options.json
npm run compute:native-options -- --db /srv/zenith/gcp.sqlite --catalog /srv/zenith/catalog.sqlite --out /srv/zenith/gcp-options.json
npm run compute:price-book -- publish --workspace "$WORKSPACE" --environment "$ENVIRONMENT" --dir /srv/zenith/books --options /srv/zenith/aws-spot.json --options /srv/zenith/aws-reserved.json --options /srv/zenith/azure-options.json --options /srv/zenith/gcp-options.json --bindings /etc/zenith/workload-meters.json
```

The scheduled tariff and Spot workers update these replay inputs. The `publish` action replaces the entire legacy environment book. Use its returned filename only with `compute:catalog -- recommend --offline --price-book <file>`. Production uses separate account-scoped artifacts from `publish-account`. [Tariff worker guide](../../../deploy/compute-prices/README.md)

A legacy replay binding describes a workload charge using the provider, database path, service, native SKU, region, exact native billing unit, and workload key. Azure also needs the native meter ID and AWS needs the offer term code. For AWS directional transfer meters, specify the destination region or location in `destination`. Set `sourceScope` to `global` only for provider-identified global tariffs. For tiered Google Cloud meters the binding requires a dedicated monthly aggregation pool. Supply `usageUnit` and `nativeUnitsPerUsageUnit` when providers bill the same workload quantity in different units. Use `--charges` for explicitly priced operator contract tiers. All usage quantities are fleet-wide totals for the modeled month.

For a production comparison, merge this pricing preference into the hardware request after publishing the account’s permitted purchase terms and a documented flat `public-egress` meter in GB for the relevant regions.

```json
{
  "pricing": {
    "models": ["on_demand", "spot", "commitment", "private"],
    "allowInterruptions": true,
    "maxCommitmentMonths": 12,
    "monthlyUsage": [{"key":"public-egress","unit":"GB","quantity":"250"}]
  }
}
```

A VM needs a current price for an allowed model and an unambiguous rate for every requested charge. The selected option yields the least modeled cost for that VM. Interruptible quotes can change after observation. Commitment comparisons charge the full recurring obligation plus amortized upfront cost even for a lightly utilized VM. The output includes cash due upfront and total term obligation. Shared usage pools, taxes, unbound meters, account credits, multi-resource commitment utilization, and runtime billing adjustments require account-specific inputs before estimating a bill.

## Scale and operational limits

Use the indexed SQLite VM catalog for larger scopes. The JSON format retains its 64 MiB and 100,000-offer bounds. The indexed format supports one million normalized offers and a 2 GiB published file. The importer partitions AWS, Azure, and Google Cloud inputs by region. The 512 MiB in-memory join bound applies per region. The API materializes the active hardware catalog on cold load. Size workers using production cardinality and measure refresh time and memory before enabling wider scopes. Service tariff files are streamed into a separate SQLite database, with paginated reads by region, service, and SKU.

The comparison reports the cheapest qualifying offer in the imported evidence at the stated time. Providers can omit products, restrict accounts or partitions, and change prices or capacity between observations. Review each provider's unpriced and missing regions alongside the winner. Service catalog ingestion preserves more native rows than the optimizer can turn into comparable VM offers.

## References and verification

Primary API references:

- [AWS bulk price files](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/using-ppslong.html)
- [EC2 DescribeInstanceTypes](https://docs.aws.amazon.com/AWSEC2/latest/APIReference/API_DescribeInstanceTypes.html)
- [EC2 DescribeInstanceTypeOfferings](https://docs.aws.amazon.com/AWSEC2/latest/APIReference/API_DescribeInstanceTypeOfferings.html)
- [AWS Local Zone pricing scope](https://docs.aws.amazon.com/local-zones/latest/ug/what-is-aws-local-zones.html)
- [EC2 billing operation/platform fields](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/billing-info-fields.html)
- [GCP machineTypes.aggregatedList](https://cloud.google.com/compute/docs/reference/rest/v1/machineTypes/aggregatedList)
- [GCP services.skus.list](https://cloud.google.com/billing/docs/reference/rest/v1/services.skus/list)
- [Azure Resource SKUs](https://learn.microsoft.com/en-us/rest/api/compute/resource-skus/list)
- [Azure Retail Prices API](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices)

Implementation: `src/lib/compute-catalog/`,
`scripts/cost/compute-catalog.ts`, and the environment compute-recommendations
route. Offline tests: `tests/compute-catalog/`.

```sh
npx vitest run tests/compute-catalog tests/placement tests/cost \
  tests/auth/middleware.test.ts tests/adversarial/cross-tenant.test.ts
NODE_OPTIONS=--max-old-space-size=6144 npm run typecheck
```
