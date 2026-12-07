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

On the worker, install the same Zenith release and its Node dependencies, including tsx. Create an operator-owned configuration in `/etc/zenith/compute-latency/mumbai.json`. Replace the placeholders with your actual names and the endpoint's literal public IP. The TLS hostname is used for certificate verification and server identity. The address never undergoes DNS lookup. The probe checks the authenticated response against the configured target, provider, region and optional zone. Actual geographic placement depends on the registered inventory and network path.

```json
{
  "schemaVersion": 1,
  "workspaceId": "ws-prod",
  "environmentId": "env-prod",
  "audienceId": "Mumbai",
  "vantageId": "mumbai-office",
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

Run once from that worker with `npm run compute:latency -- --config /etc/zenith/compute-latency/mumbai.json`. To refresh continuously, install both unit files in `/etc/systemd/system`, adjust the installation directory and service account as needed, run `systemctl daemon-reload`, then `systemctl enable --now zenith-compute-latency@mumbai.timer`. Check `journalctl -u zenith-compute-latency@mumbai.service` for rejected targets. The timer schedules another run five minutes after the prior run ends. Ensure a full collection completes inside the request's latency freshness window.

The collector times 100 new TCP connections per target by default. A successful window publishes its nearest-rank p95. Every sample must complete and authenticate; a failed target is omitted from the replacement snapshot, and the process exits nonzero after publishing the successful targets. Each scope has a separate atomic snapshot. The API selects only the authorized environment's requested audience IDs, respects their weights, and applies the freshness limit to the start of each sampling window.

For example, send `costWeight: 0.65`, `latencyWeight: 0.35`, and `audience: [{"id":"Mumbai","weight":1}]` alongside the vCPU and memory requirements. The API defaults to `latencyMetric: "tcp_connect_p95_ms"`. It checks the hard `maxRttP95Ms` cap for every audience before ranking. Match manifest `constraints.userRegions` labels exactly. Requesting `selectionMode: "connected_offerings"` also requires a verified provider connection in the authorized workspace. A provider connection and an inventory offering leave live quota, subscription-specific restrictions, and launch capacity to the deployment preflight.
