# Scheduled compute catalog

The timer runs at 00:00, 06:00, 12:00 and 18:00 UTC with up to five minutes of jitter. Each run stages a SQLite catalog, independently reconciles inventory and rates against the target accounts, and publishes the catalog and its receipt together. The recommendation API serves only the generation’s admitted offers and eligible rates.

## Installation

Use a Linux systemd host with a local filesystem, GNU coreutils, util-linux `flock`, Bash and the Zenith checkout at `/opt/zenith`. Install the repository dependencies including `tsx`. Make the supported Node 22 release available on the service's `PATH`. The shipped units use the existing `zenith` account and systemd manages its private state directory.

1. Copy the [refresh plan](refresh.example.json) to `/etc/zenith/compute-catalog.json`. Set each account’s project or subscription and region selection to its approved scope. For AWS account inventory, set `awsInventory` to `true` and select specific regions or `"all"` for the intersection of the public price index and approved inventory regions. With `awsInventory: false`, AWS public discovery cannot qualify offers for account ranking. For GCP and Azure, `"all"` covers regions in the matching project or subscription grant.
2. Obtain the approved, unexpired read-only scope. Set `ZENITH_LIVE_SCOPE_FILE` to its absolute path and `ZENITH_LIVE_CATALOG_REFRESH=1` in `/etc/zenith/compute-catalog.env`. Supply AWS credentials through the SDK's default credential chain. Keep GCP and Azure token files readable by the service account and refresh them before expiry.
3. To enable on-demand GCP custom verification, set `ZENITH_COMPUTE_CUSTOM_QUEUE_DIR=/var/lib/zenith/compute-catalog/custom-queue` for both processes. Give the worker and API read/write access to this private queue. Lookup targets are restricted to the approved project and regions.
4. Install the service and timer from the checkout and inspect the effective command. An existing drop-in that calls `refresh-reconciled.sh` with the paths below remains compatible. Replace any override that still calls the standalone refresh command.

```sh
sudo install -m 0644 deploy/compute-catalog/zenith-compute-catalog.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
systemctl show -p ExecStart zenith-compute-catalog.service
sudo systemctl start zenith-compute-catalog.service
```

## Publish a reconciled production generation

The shipped service runs this command from `/opt/zenith`:

```sh
/opt/zenith/deploy/compute-catalog/refresh-reconciled.sh /etc/zenith/compute-catalog.json /var/lib/zenith/compute-catalog
```

The publisher locks this root and logs the new `generations/run-…` directory before collection. For an upgrade, it copies the legacy `catalog.sqlite` at the root into staging to apply the existing coverage-retention thresholds. The legacy file stays intact. After the first publication, subsequent runs use the catalog under `current` for this comparison. A failed refresh, blocked reconciliation or zero admissions preserves the active generation.

When the receipt has admissions, one rename switches the `current` symlink to the complete catalog and receipt. A verified run exits 0. A partial publication exits 2, which systemd surfaces as a failure for monitoring. Read the journal and the attempt’s receipt to distinguish a partial publication from a blocked attempt. On a fresh install there is no active generation until a run admits offers.

Configure the API and production CLI with these paths. Give readers read-only access to the publication tree, preserving the `current` symlink and its relative `generations/` target. An independently writable custom queue can be mounted separately.

```sh
ZENITH_COMPUTE_CATALOG_PATH=/var/lib/zenith/compute-catalog/current/catalog.sqlite
ZENITH_COMPUTE_RECONCILIATION_DIR=/var/lib/zenith/compute-catalog/current/receipt
```

## Verification and recovery

From the checkout, inspect the service journal and active generation. Resolve `current` once so these reads inspect the same publication across a timer tick.

```sh
journalctl -u zenith-compute-catalog.service
active=$(sudo -u zenith realpath -e /var/lib/zenith/compute-catalog/current)
sudo -u zenith /usr/bin/env node --import tsx scripts/cost/compute-catalog.ts status --catalog "$active/catalog.sqlite"
sudo -u zenith cat "$active/receipt/coverage.json"
sudo -u zenith less "$active/receipt/exclusions.ndjson"
```

The catalog status shows this generation’s version, collection attempt from `catalog.sqlite.refresh.json`, and per-region counts for discovered, priced and inventory-confirmed offers. Price freshness uses a 24-hour threshold; `mixed` indicates both fresh and stale observations. Inspect `receipt/coverage.json` for account-verified coverage and `receipt/exclusions.ndjson` for each excluded offer or price. A newer failed run has its own staging directory in the service journal. A collection failure can precede creation of the reconciliation receipt.

Enable the timer after reviewing the first result:

```sh
sudo systemctl enable --now zenith-compute-catalog.timer
systemctl list-timers zenith-compute-catalog.timer
```

Alert on service failure, overdue runs, a missing generation, exclusions and stale evidence. Check the account scope, credentials and upstream quota when investigating exclusions. The collector requires at least one priced offer per configured provider, rows for each explicitly requested region and at least half the prior price coverage in previously priced regions by default. Configure `minimumPricedPerRegion` and `minimumRetainedPricedFraction` in the refresh plan to reflect the approved scope.

The SQLite catalog supports up to one million normalized offers and a 2 GiB database. GCP and Azure partition global responses in the worker’s temporary directory. Budget disk for those partitions, the native evidence archives and each staged generation. Set retention to preserve the active generation, in-flight readers and required billing and audit history. Provision memory for the largest native join and for the API workers that load the published catalog.

[Native sources, collection limits and permissions](../../docs/platform/operations/COMPUTE-CATALOG.md)
