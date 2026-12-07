# Scheduled compute catalog

The timer runs the read-only compute collector at 00:00, 06:00, 12:00 and 18:00 UTC, with up to five minutes of jitter. Each run stages native pages for every configured provider, verifies their checksums, normalizes them and publishes a complete file with one rename. The recommendation API reads this file locally. A failed collection or coverage check preserves the previous file.

## Installation

Use a Linux systemd host with a local filesystem and the Zenith checkout at `/opt/zenith`. Install the repository dependencies (including `tsx`) and make the project's supported Node 22 release available to the service through `PATH`. Configure the service and API to run as a user with access to the same private catalog file. The example units use the existing `zenith` account.

1. Copy [refresh.example.json](refresh.example.json) to `/etc/zenith/compute-catalog.json`. Set each project, subscription and region list to match the approved collection scope. For AWS public price discovery, set `regions` to `"all"` and `awsInventory` to `false`. For AWS inventory, set an explicit list of approved account regions or use `"all"` to collect the intersection of the regional price index and the approved AWS inventory regions. For GCP and Azure, `"all"` covers the regions listed in the matching project or subscription grant.
2. Obtain the repository's approved, unexpired read-only scope for these sources. Set `ZENITH_LIVE_SCOPE_FILE` to its absolute path and `ZENITH_LIVE_CATALOG_REFRESH=1` in `/etc/zenith/compute-catalog.env`. Supply AWS credentials for inventory through the SDK's default credential chain and arrange to rotate the GCP and Azure token files before expiry. The worker reads tokens at execution time. Keep the private inputs readable by the service account.
3. Set `ZENITH_COMPUTE_CATALOG_PATH=/var/lib/zenith/compute-catalog/catalog.sqlite` in the API environment. For a local JSON catalog, override the path for both processes with the same `.json` destination.
4. To enable on-demand GCP custom verification, set `ZENITH_COMPUTE_CUSTOM_QUEUE_DIR=/var/lib/zenith/compute-catalog/custom-queue` in both the worker and API environments. Use the same service account with read/write access to this private local directory. Lookup targets are restricted to the approved worker project and regions. Without a queue, the API can still return a proposed lookup and rank the published inventory.
5. Install the service and timer, run the initial refresh, and enable the timer after checking the result.

```sh
sudo install -m 0644 deploy/compute-catalog/zenith-compute-catalog.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start zenith-compute-catalog.service
sudo systemctl enable --now zenith-compute-catalog.timer
systemctl list-timers zenith-compute-catalog.timer
```

## Verification and recovery

```sh
sudo -u zenith /usr/bin/env node --import tsx scripts/cost/compute-catalog.ts status --catalog /var/lib/zenith/compute-catalog/catalog.sqlite
journalctl -u zenith-compute-catalog.service
```

The status command returns the active version and per-region counts for discovered, priced, inventory-confirmed and both confirmed-and-priced offers. Each hardware offer counts once if any native platform list rate exists. Environment-specific negotiated rates are counted during recommendation. The status also reports the age of the underlying price observation using a 24-hour threshold and the latest refresh attempt state. `mixed` means a region has both fresh and stale price evidence. Alert on a missing catalog, a failed or overdue refresh, and stale prices. The counts describe the collected scope. They cannot establish immediate capacity or identify which products a provider has omitted upstream.

By default, each provider must return at least one priced offer, explicitly requested regions must have inventory or catalog rows, and previously priced regions must retain at least half their priced rows. Set `minimumPricedPerRegion` to enforce a higher floor. A deliberate scope reduction can require changing `minimumRetainedPricedFraction`. After a failure, correct the scope, credentials, upstream quota or retention threshold and restart the service. A local SQLite lock rejects overlapping refreshes for the same path and releases on process exit. Use a single publisher and point all readers at its atomically published file. A killed worker can leave a running receipt. Compare its timestamp with the service and active version. The next run reclaims its marked staging directory.

The SQLite output stores source evidence once and writes each cloud region incrementally. GCP and Azure partition global responses into a temporary SQLite database under the worker’s temporary directory. Budget disk for these partitions and the native page archive. The published SQLite catalog supports up to one million normalized offers and a 2 GiB database. JSON retains its 64 MiB and 100,000-offer limits. Raw collection and individual joins retain their documented bounds. Provision adequate memory for the largest native join and for API workers that load the active catalog.

[Native sources, collection limits and permissions](../../docs/platform/operations/COMPUTE-CATALOG.md)


## Publish a reconciled production generation

Use the existing timer and service account. Set a systemd `ExecStart` override for the service to run the paired publisher in the repository working directory:

```ini
[Service]
ExecStart=
ExecStart=/opt/zenith/deploy/compute-catalog/refresh-reconciled.sh /etc/zenith/compute-catalog.json /var/lib/zenith/compute-catalog
```

Configure the API with the following read-only locations:

```sh
ZENITH_COMPUTE_CATALOG_PATH=/var/lib/zenith/compute-catalog/current/catalog.sqlite
ZENITH_COMPUTE_RECONCILIATION_DIR=/var/lib/zenith/compute-catalog/current/receipt
```

Ensure the authorized scope, AWS identity and provider token files are available to the worker. Reload systemd and start the service once. Review its printed generation path. The publisher takes an exclusive lock, refreshes into a private generation, independently reconciles that catalog, and atomically switches the `current` link after validating that there are admitted offers. A blocked run preserves the last publication. A partial generation serves its admitted rows and exits 2 so monitoring sees the exclusions. As evidence ages out, individual inventory rows and platform rates stop qualifying. The worker retains private native evidence and failed attempts under `generations/`. Size this volume and set a retention period that preserves the active generation and the billing/audit history required by the account owner.
