# Native VM catalog and recommendations

Written against branch `prepan`, extending implementation snapshot `c66683471778d56f48bb4898d8b87390eedf4884` (updated 2026-12-07).

Zenith ranks native Linux shared-tenancy VMs across AWS, Google Cloud, and Azure. It retains the provider's region, hardware, purchase terms, observation time, and eligibility evidence for each comparison. The operator publishes inventory and rates, and the environment API applies the caller's hardware, budget, and latency requirements.

## Implementation and rollout plan

| Step | Delivered on this branch | Production acceptance |
|---|---|---|
| 1. Discover inventory | Enumerate EC2, GCP machine types, and Azure Resource SKUs. Resolve the approved scope and retain exclusions by region. | Reconcile official region/type counts with each approved account. Investigate every missing region and unpriced family. |
| 2. Keep prices current | Refresh the VM catalog on a timer, publish atomically, and query native service tariffs separately. | Observe two scheduled cycles, force a failed refresh, and confirm the last good version and stale-data alarms. |
| 3. Measure latency | Place a probe in each audience network. Publish authenticated TCP connect measurements per environment and region. | Verify the probe vantage, endpoint identity, minimum sample count, freshness, and behavior after a probe outage. |
| 4. Compare the requested workload | Apply hardware and policy filters, explicit purchase preferences, tiered usage charges, and exact monthly budget limits before ranking. | Reconcile a 4-vCPU, 16-GiB request against provider quotes under identical terms and compare the winner under two latency weights. |
| 5. Operate the service | Return source timestamps, score contributions, rejection reasons, selected terms, and regional coverage through the API and CLI. | Record cold-load memory, query latency, remaining coverage gaps, and a live read-only smoke test in the deployment environment. |

The fixtures exercise code paths offline. Production acceptance requires an approved scope, current evidence for the requested markets, and deployed audience probes. A recommendation screens offers for a potential deployment. Launch-time quota, capacity, image compatibility, and measured application performance require the target environment.

“4 cores, 16 GB” must become an explicit requirement. This API uses **vCPUs** and
**MiB**: 4 vCPUs and 16 GiB are `minimumVcpus: 4` and
`minimumMemoryMiB: 16384`. Physical cores, vCPUs, CPU generations, and application
throughput are not interchangeable. A larger machine can win if it satisfies the
minimums and has the better score; spare hardware does not earn a bonus.

## Provider inputs and supported joins

| Provider | Inventory and price inputs | Normalization |
|---|---|---|
| AWS | Regional EC2 Price List files and optional EC2 type and offering inventories | Native hardware and zonal availability, joined to hourly Linux `RunInstances` rates |
| GCP | Zonal and aggregated Compute machine types, individual custom `machineTypes.get` responses, Compute Engine billing SKUs | Predefined and custom CPU/RAM meters, separate extended-memory meters, and documented shared VM-hour bundles |
| Azure | Subscription Resource SKUs and regional Retail Prices | ARM capabilities with zonal overrides, location restrictions, constrained vCPUs, and Linux Consumption meters |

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
Default matching requires sustained CPU, so a price-only AWS archive generally
needs native inventory enrichment.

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
appropriate to share with the deployment's authenticated workspaces. Keep private pricing evidence in the workspace and environment price book.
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

The collector follows the global aggregated inventory and billing pagination.
For a specific custom shape, repeat the optional argument
`--gcp-custom-machine us-central1-a/n2-custom-4-16384` with each desired
zone/type. This performs a native read for each exact configuration. It requires
`compute.machineTypes.get` in addition to the inventory list permission. Each
zone must belong to a requested and approved region. A missing or mismatched
resource fails the staged collection. A supported machine with an incomplete
regional billing composition remains visible as unpriced.
[Compute machineTypes.get](https://docs.cloud.google.com/compute/docs/reference/rest/v1/machineTypes/get)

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
stops the binding. Create a new output file, then publish it to the intended
workspace and environment.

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

Choose the snapshot by setting the server's `ZENITH_COMPUTE_CATALOG_PATH` to the
absolute catalog filename. Without it, the server reads
`$ZENITH_DATA/compute-catalog/catalog.json`; `ZENITH_DATA` defaults to `.data`.
Subsequent imports can atomically replace that configured file. Keep old versioned
archives/catalogs for comparison and rollback. In replicated deployments the
operator must distribute the selected file to every instance or mount shared storage. The scheduled publisher uses one writer, coverage thresholds, and a status command. See the [refresh deployment guide](../../../deploy/compute-catalog/README.md).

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

Save the requirement below as `requirements.json`:

```json
{
  "minimumVcpus": 4,
  "minimumMemoryMiB": 16384,
  "allowedArchitectures": ["x86_64"],
  "requireSustainedCpu": true,
  "hoursPerMonth": 730,
  "instanceCount": 1,
  "costWeight": 1,
  "latencyWeight": 0,
  "limit": 10
}
```

```sh
npm run compute:catalog -- recommend \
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
The response carries the selected hourly and monthly compute estimate, monthly comparison total, and any commitment obligation. A pure upfront commitment has a null hourly quote. The original base VM rate remains in `offer.price`. A usage scenario sets `costScope` to `modeled_usage`.

`selectionMode: "offered"` requires fresh offering evidence. `"connected_offerings"` also requires a verified workspace connection to the provider. `"discovery"` includes catalog-only entries for investigation. AWS checks hardware and the individual regional or zonal offering page independently. Legacy AWS catalogs need one unambiguous checksummed offering page for that region to qualify in strict modes. Recollect older paginated catalogs to associate each offer with its source. Price and inventory freshness default to 24 hours. A connection does not establish account-specific entitlement to each SKU.

## Latency evidence and scoring

The ranker checks every eligible offer and retains the requested number of results. It minimizes the following preference score using fixed reference values. The defaults are $150 and 80 ms. Equal scores use the exact monthly comparison cost, then the stable offer ID.

```text
costWeight × monthlyComparedUsd / costReferenceUsd
  + latencyWeight × weightedLatencyP95Ms / latencyReferenceMs
```

Set `costWeight` to 1 for the lowest comparable price. For a 70/30 price/latency preference, set the weights to 0.7 and 0.3 and supply at least one audience. Every requested group must have 100 or more samples inside the freshness window, which defaults to 60 minutes. A hard latency ceiling applies separately to each group. The score uses the audience-weighted mean of the group p95 values.

The API loads environment-scoped evidence after authorization. Its default metric is `tcp_connect_p95_ms`. The CLI can use separately measured `rtt_p95_ms` with `--latency-file`; `--now` reproduces a historical comparison. The result records the selected metric. A required measurement that is missing, stale, or from a different metric excludes the candidate. Install the [audience probe and timer](../../../deploy/compute-latency/README.md).

## Service tariffs and workload costs

The default request compares public base VM compute. To include other kinds of charges, first sync the service price lists, then bind the exact product and unit used by the workload. Use a separate SQLite output for each provider and service filter. Omitting the service filter enumerates the provider's service directory. The raw records retain pricing dimensions, tier thresholds, products, units, and term attributes. The AWS collector follows the separate Savings Plans indices. GCP commitment allocation and AWS Savings Plans shared-spend discount allocation require the actual contract and workload portfolio.

```sh
export ZENITH_LIVE_SERVICE_PRICES=1
npm run compute:prices -- sync --provider aws --db /srv/zenith/aws.sqlite
npm run compute:prices -- sync --provider azure --db /srv/zenith/azure.sqlite
npm run compute:prices -- sync --provider gcp --gcp-project "$GCP_PROJECT" --gcp-token-file /run/zenith/gcp-token --db /srv/zenith/gcp.sqlite
npm run compute:prices -- query --db /srv/zenith/aws.sqlite --service AmazonS3 --region us-east-1 --limit 20
```

Use an approved `service-prices` read grant for `public` (AWS and Azure) or `gcp` (Google Cloud). Each database records its collection scope and completion time. Queries support exact SKU/region/service filters and an `--after-id` cursor within a single snapshot.

For AWS Spot use `compute:spot` with the inventory catalog, approved regions and a fresh output path. For AWS all-upfront EC2 reservations use `compute:reserved`. For Azure and GCP supported native purchase options use `compute:native-options`. The resulting files are arrays of options. Import a private contract as an operator-owned option with its exact VM, region, terms, source, retrieval, effective, and expiration times. Keep negotiated rates within the owning environment.

```sh
npm run compute:spot -- --regions us-east-1 --catalog /srv/zenith/catalog.sqlite --out /srv/zenith/aws-spot.json
npm run compute:reserved -- --db /srv/zenith/aws.sqlite --catalog /srv/zenith/catalog.sqlite --out /srv/zenith/aws-reserved.json
npm run compute:native-options -- --db /srv/zenith/azure.sqlite --catalog /srv/zenith/catalog.sqlite --out /srv/zenith/azure-options.json
npm run compute:native-options -- --db /srv/zenith/gcp.sqlite --catalog /srv/zenith/catalog.sqlite --out /srv/zenith/gcp-options.json
npm run compute:price-book -- publish --workspace "$WORKSPACE" --environment "$ENVIRONMENT" --dir /srv/zenith/books --options /srv/zenith/aws-spot.json --options /srv/zenith/aws-reserved.json --options /srv/zenith/azure-options.json --options /srv/zenith/gcp-options.json --bindings /etc/zenith/workload-meters.json
```

Run the [scheduled tariff and Spot workers](../../../deploy/compute-prices/README.md) to keep the book current. Point the API's `ZENITH_COMPUTE_PRICE_BOOK_DIR` at the published directory. The CLI accepts an explicit trusted `--price-book` file. Each publish replaces the entire environment book, so include every active rate fragment. A binding describes a workload charge using the provider, database path, service, native SKU, region, exact native billing unit, and workload key. Azure also needs the native meter ID and AWS needs the offer term code. For AWS directional transfer meters, specify the destination region or location in `destination`. Set `sourceScope` to `global` only for provider-identified global tariffs. For tiered Google Cloud meters the binding requires a dedicated monthly aggregation pool. Supply `usageUnit` and `nativeUnitsPerUsageUnit` when providers bill the same workload quantity in different units. Use `--charges` for explicitly priced operator contract tiers. All usage quantities are fleet-wide totals for the modeled month.

For example, merge this pricing preference into the CPU and memory request. Here `public-egress` means the network path the operator bound for each region.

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
