# Scheduled purchase options and workload prices

Use these systemd units alongside the [hardware catalog timer](../compute-catalog/README.md). Each instance corresponds to one Zenith workspace and environment. Its private working directory is `/var/lib/zenith/compute-prices/<instance>`. Run a single publisher for each workspace/environment price book.

The tariff timer collects the enabled sources every 12 hours. This leaves room to retry within the 24-hour native-option lifetime. It writes one SQLite file per provider, then builds public purchase options for the providers selected by the operator. AWS supports eligible all-upfront EC2 reservations, Azure supports eligible Spot and reservations, and GCP supports recognized Spot CPU and memory compositions. All requested sources must succeed before the directory changes. The previous generation remains readable throughout the refresh.

The publication timer runs every five minutes. It optionally captures current AWS Spot prices for the listed account regions, opens the active tariff generation, and combines the selected options with local charges, bindings and private rates. It publishes a scoped book atomically. The API uses evidence timestamps and expirations when quoting a request. After a failed refresh, an expired Spot quote drops out even while the last successful book remains on disk.

## Configure and install

1. Install Zenith with its dependencies and supported Node 22 and npm on a Linux systemd host with bash and util-linux `flock`. The units use an existing `zenith` service user, the working directory `/opt/zenith` and a local filesystem. Provide the same readable private price-book directory to the API through `ZENITH_COMPUTE_PRICE_BOOK_DIR`.
2. Copy [environment.example](environment.example) to `/etc/zenith/compute-prices/example.env`, replace identifiers and set permissions so only the service user and administrator can read it. Supply approved collector grants, AWS SDK credentials and a rotated GCP access-token file for the selected sources. GCP billing requires the approved project. AWS Spot requires approved regional inventory and account identity. Set `ZENITH_LIVE_SERVICE_PRICES=1` and/or `ZENITH_LIVE_CATALOG_REFRESH=1` only for collectors that require them.
3. List enabled tariff providers in the space-separated `ZENITH_PRICE_SOURCES`. The default service per provider is its VM service. Override `ZENITH_PRICE_AWS_SERVICE`, `ZENITH_PRICE_GCP_SERVICE` or `ZENITH_PRICE_AZURE_SERVICE` with a native service code or `all` for the whole public service directory. A full-directory refresh can take substantially longer and use substantial disk. Budget for both the active and next generation. Include a provider in `ZENITH_PRICE_OPTION_PROVIDERS` only when its selected tariff scope includes VM rates and the active hardware catalog includes the relevant regions. Use an empty list for tariff-only collection.
4. Set `ZENITH_PRICE_AWS_SPOT_REGIONS` to a comma-separated subset of authorized regions with recent inventory. Leave it unset to disable this capture. Capture and publication must finish before the ten-minute Spot expiration. Adjust the timer and region count to the measured runtime and API quotas.
5. To price workload components, point `ZENITH_PRICE_BINDINGS` at the supported price-book bindings JSON. Each binding's `db` path can refer to `/var/lib/zenith/compute-prices/example/tariffs-current/<provider>.sqlite`. Use `ZENITH_PRICE_PRIVATE_OPTIONS` and `ZENITH_PRICE_CHARGES` for independently sourced, scoped price-book arrays. These paths are operator-managed. At least one option, charge, binding or Spot source is required for publication.

```sh
sudo install -d -m 0700 -o zenith -g zenith /var/lib/zenith/price-books
sudo install -m 0644 deploy/compute-prices/*.service deploy/compute-prices/*.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start zenith-prices-tariffs@example.service
sudo systemctl start zenith-prices-publish@example.service
sudo systemctl enable --now zenith-prices-tariffs@example.timer zenith-prices-publish@example.timer
systemctl list-timers 'zenith-prices-*@example.timer'
journalctl -u zenith-prices-tariffs@example.service -u zenith-prices-publish@example.service
```

Use a separate instance name, environment file and price-book scope for each environment. Alert on failed units and elapsed time since the last successful publication. Change either schedule with a systemd timer override. Consult the [compute catalog guide](../../docs/platform/operations/COMPUTE-CATALOG.md) for supported terms, verification and scope.
