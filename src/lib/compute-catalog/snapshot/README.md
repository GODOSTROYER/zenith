# Public list-price snapshots

`2026-12-09/<provider>.json` are **dated snapshots** of public list prices for AWS, GCP, Azure, DigitalOcean, Hetzner Cloud and Fly.io. Each was fetched on 2026-12-09 from the provider's public pricing pages or public, unauthenticated price APIs. No credentials were used.

They exist so a fresh install can answer `/compute-recommendations` without operator credentials. Before this snapshot, that endpoint returned 503 `compute_catalog_unavailable`.

## What each file records

- `sources[]`: every URL, its fetch time (UTC) and the sha256 of the fetched body.
- `offers[]`: vCPU, RAM (MiB), architecture, CPU mode, GPU count, included disk, egress terms, and per-region `hourlyUsd` and `monthlyUsd`. `priceBasis` says whether a price was published or derived, and how.
- `egress`: first-tier internet egress, normalized to USD per **GiB**. The published rate and unit are kept in `publishedRate` / `publishedUnit`.
- `spotChecks[]`: at least five prices per provider, re-checked against an independent fetch. These record both MATCH and MISMATCH.
- `fx`: currency conversion, if any. All current files are null, because USD is published.

## How the snapshot is used

- `build.ts` validates the files strictly. It then emits a normal `ComputeCatalog` whose sources have kind `<provider>_price_snapshot`.
- `index.ts` decides when the snapshot is used:
  - **No usable live catalog:** the snapshot is used alone.
  - **A live catalog exists:** the live catalog stays authoritative for the providers it covers. Snapshot offers are added only for providers it does not cover; the live collector has no DigitalOcean, Hetzner or Fly adapter.
- `recommend.ts` exempts snapshot offers from the 24-hour freshness limits. Every candidate is labelled `priceBasis: "public_price_snapshot"` with `priceCapturedOn`, and the response carries `catalog.source` and `catalog.snapshot`.
- **Production evidence mode** (`NODE_ENV=production` or `ZENITH_COMPUTE_RECONCILIATION_DIR` set) stays fail-closed. The snapshot is used there only with `ZENITH_COMPUTE_SNAPSHOT_FALLBACK=1`, or in the explicit demo (`ZENITH_DEMO_MODE=1`). `ZENITH_COMPUTE_SNAPSHOT_FALLBACK=0` disables it everywhere.

## Refreshing

To refresh, add a new dated directory, point `index.ts` at it, and keep the old directory for history. Never edit prices in place: a snapshot is evidence of what a page said on its date. `tests/compute-catalog/bundled-snapshot.test.ts` validates the bundled files and their spot checks.
