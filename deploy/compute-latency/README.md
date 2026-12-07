# Regional latency measurements

Deploy one probe worker in each audience network you want to model. A measurement describes a TCP connection from that worker to a dedicated regional endpoint. It includes TCP connection setup and excludes DNS resolution, TLS, and application processing. Each regional observation applies to the regional comparison, including offers in that region's zones. For a zone-specific or application SLO, measure the intended deployment directly.

For each region, register a dedicated public IP, its certificate hostname, a unique target ID, and the provider and region from your deployment inventory. Avoid CDNs, global load balancers, proxies, and anycast targets. When inventory identifies a specific zone, set the same zone on both ends. On the regional endpoint, serve HTTPS on port 443 and return status 200 to HEAD on the fixed path shown below. For example, add this location to an existing TLS server at the corresponding region. Substitute the actual deployment's identity.

```nginx
location = /.well-known/zenith-latency {
    add_header X-Zenith-Target india-aws-1 always;
    add_header X-Zenith-Provider aws always;
    add_header X-Zenith-Region ap-south-1 always;
    add_header X-Zenith-Zone ap-south-1a always;
    return 200;
}
```

On the worker, install the same Zenith release and its Node dependencies, including tsx. Create an operator-owned configuration in `/etc/zenith/compute-latency/mumbai.json`. Replace the placeholders with your actual names and the endpoint's literal public IP. The TLS hostname is used for certificate verification and server identity. Set `expectedHostname` to the actual hostname of the registered audience worker and verify the audience network from deployment inventory. The collector compares this identity to the host it runs on before opening sockets. The address never undergoes DNS lookup. The probe checks the authenticated response against the configured target, provider, region and optional zone. Actual geographic placement depends on the registered inventory and network path.

```json
{
  "schemaVersion": 1,
  "workspaceId": "ws-prod",
  "environmentId": "env-prod",
  "audienceId": "Mumbai",
  "vantageId": "mumbai-office",
  "expectedHostname": "mumbai-office-worker",
  "targets": [{
    "targetId": "india-aws-1",
    "provider": "aws",
    "region": "ap-south-1",
    "zone": "ap-south-1a",
    "serverName": "probe-mumbai.example.org",
    "address": "<public endpoint IP>"
  }]
}
```

Set `ZENITH_COMPUTE_LATENCY_DIR` in `/etc/zenith/compute-latency/mumbai.env` to a private directory shared with the API over a trusted filesystem that supports atomic rename. Point the API at the same directory and mount it read-only there. The writer and reader need access to mode-0600 files, usually by running under the same service UID. Use exactly one writer per workspace, environment, and audience. A worker may write to a dedicated spool shared only with its authorized environment when file access must be isolated. If no directory is configured, the default is `$ZENITH_DATA/compute-catalog/latency`, with `.data` as the default data root.

Publish the configuration in the serving registry first. The registry is controlled by the operator, independently of the writable snapshot spool. By default registrations live in `/etc/zenith/compute-latency/registrations`. A private directory set by `ZENITH_COMPUTE_LATENCY_REGISTRY_DIR` can be used by both the publisher and the API. Grant the API read access and mount the registry read-only on API and probe workers. The publisher writes mode-0640 files. A change to the registered hostname, vantage, endpoint address, certificate hostname, identity, zone or required sample count takes effect when serving the next comparison. Rankable windows carry a matching registration digest and actual worker hostname.

```sh
npm run compute:latency -- register --config /etc/zenith/compute-latency/mumbai.json
```

On the registered Linux worker, prepare `/opt/zenith`, the `zenith` service account, the private config, the shared snapshot directory and the instance environment described above. Run `sudo /opt/zenith/deploy/compute-latency/install.sh mumbai`. The installer validates the worker and endpoints, installs the systemd service and timer, and starts the first measurement cycle. A failed target returns a nonzero service status while the timer retries. The manual installation process follows.

Run once from that worker with `npm run compute:latency -- --config /etc/zenith/compute-latency/mumbai.json`. To refresh continuously, install both unit files in `/etc/systemd/system`, adjust the installation directory and service account as needed, run `systemctl daemon-reload`, then `systemctl enable --now zenith-compute-latency@mumbai.timer`. Check `journalctl -u zenith-compute-latency@mumbai.service` for rejected targets. The timer schedules another run five minutes after the prior run ends. Ensure a full collection completes inside the request's latency freshness window.

The collector times 100 new TCP connections per target by default. A successful window publishes its nearest-rank p95. Every sample must complete and authenticate; a failed target records the window start, number of successfully authenticated samples and a failure code. Only completed windows supply a p95. The process exits nonzero after publishing all target outcomes. Each scope has a separate atomic snapshot. The API selects only the authorized environment's requested audience IDs, respects their weights, and applies the freshness limit to the start of each sampling window.

For example, send `costWeight: 0.65`, `latencyWeight: 0.35`, and `audience: [{"id":"Mumbai","weight":1}]` alongside the vCPU and memory requirements. The API defaults to `latencyMetric: "tcp_connect_p95_ms"`. It checks the hard `maxRttP95Ms` cap for every audience before ranking. Match manifest `constraints.userRegions` labels exactly. Requesting `selectionMode: "connected_offerings"` also requires a verified provider connection in the authorized workspace. A provider connection and an inventory offering leave live quota, subscription-specific restrictions, and launch capacity to the deployment preflight.


## Verify the deployed coverage

From a host reading the same registry and spool as the API, run a status check per intended audience. The command has no network side effects. Supply the real catalog to include its regions even when the worker has no registered endpoint there. Without a catalog, the report covers the intended and registered targets for that audience.

```sh
npm run --silent compute:latency -- status --config /etc/zenith/compute-latency/mumbai.json --catalog /var/lib/zenith/compute-catalog/catalog.sqlite --max-age-minutes 60 > audience-coverage.json
```

Each provider/region row gives the target ID, sample timestamp and count when available, and the exclusion reason. A current, fully authenticated window on the registered worker carries its measured p95 and endpoint digest. Stale, future, incomplete, mismatched, unregistered and missing windows have no usable p95 in this report. Status exits 0 for complete fresh coverage, 2 for a valid report with exclusions, and 1 for invalid inputs or storage failures. Recollect legacy snapshots and publish the actual registration before enabling latency-weighted requests. A hostname and TLS endpoint establish which resources produced a window; the operator must confirm that those resources are physically in the intended audience network and provider region.

For a deployment-wide audit of every locally registered audience, use `npm run --silent compute:latency -- status --all-registered --catalog /var/lib/zenith/compute-catalog/catalog.sqlite`. This emits one JSON line per audience plus a final registry summary. An empty registry produces an incomplete report with zero observed audiences. Reconcile the registered audience IDs with the intended audience roster in the environment manifest.
