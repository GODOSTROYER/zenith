# Zenith account coverage on December 8, 2026

**Production acceptance is blocked.** The account reconciliation command admitted zero VM offers. Its live-scope approval was expired for AWS, GCP and Azure, and the serving catalog was absent. No authorized target inventory requests ran. The denominator for target-account regional coverage and the age of target-account prices are unknown. The probe registry visible to the audit contained zero audiences. No latency probes were deployed or measured during this assessment.

The account attempt ran at 04:06 IST and the latency inventory check at 04:08 IST. The evidence below contains public market data and aggregate outcomes only. Confidential billing records and account identifiers belong in the operator’s private receipt store.

| Provider | Public reference examined | Verified target-account regions | Private price coverage |
|---|---|---|---|
| AWS | 36 region keys plus 71 other price locations in the official EC2 price index. HEAD requests established file metadata for 17 of the 36 regional files. The other 19 had no usable HEAD evidence in this check. No EC2 instance-hour prices were compared in this public check. | 0 verified. Eligible account regions unknown. | No billing evidence supplied. |
| GCP | 43 region prefixes from 130 entries in the published Compute Engine zone table. No Billing Catalog rates were compared. | 0 verified. Eligible project regions unknown. | No billing evidence supplied. |
| Azure | 60 programmatic region names in the public-cloud directory. A retail query returned 418 rows. Filtering to the exact Linux Standard_D2s_v5 consumption meter yielded one current public USD hourly rate for each of the 60 locations plus 11 additional retail location codes. | 0 verified. Eligible subscription regions unknown. | No billing evidence supplied. |

[Per-location evidence and exclusions](public-reference.csv) includes each of the 139 directory/region keys and 82 additional price-location keys. A blank hourly amount means the reference check established no hourly amount. For Azure the CSV includes the native meter ID and effective date. The date a rate became effective is distinct from the time it was retrieved. All rows carry an explicit account verification exclusion. Regional sovereign or restricted offerings can require a separate account, endpoint or directory.

| Receipt | Result |
|---|---|
| [Account reconciliation](coverage.json) and [exclusions](exclusions.ndjson) | Exit 2. All three account grants reported `scope_approval_expired`. No target catalog was present. The [admissions file](admissions.ndjson) has zero rows. |
| [Latency registry](latency.ndjson) | Exit 2. No operator-registered audience configurations were visible. The number of intended endpoints, missing samples, and existing deployments elsewhere is unknown. |
| [Public source manifest](public-sources.json) | Official sources, retrieval information, native query and checksums for the public comparison. The reporting directory is outside all serving paths. |

The public references came from the [AWS EC2 regional price index](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/region_index.json), [Google Compute Engine zone table](https://docs.cloud.google.com/compute/docs/regions-zones#available), [Azure public region directory](https://learn.microsoft.com/en-us/azure/reliability/regions-list) and [Azure Retail Prices API](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices).

Production acceptance requires a current account scope with usable identities and credentials, a freshly published target catalog, applicable source billing documents, and registered probe hosts on the intended audience networks. See the [rollout instructions](../../../../../platform/operations/COMPUTE-CATALOG.md#production-account-rollout).
