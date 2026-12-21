# Registering latency probe hosts

`POST /api/platform/v1/environments/{id}/compute-recommendations` scores latency only from **measured** TCP-connect p95s. Measurements come from probe workers that an operator registers per audience.

## When no probes are registered

When a request asks for latency (`latencyWeight > 0` or `maxRttP95Ms`) and no probe targets are registered for its audiences, the endpoint falls back. It no longer rejects every offer and returns `chosen: null`. The response says which fallback it used:

| `result.latency.basis` | When | Effect |
|---|---|---|
| `measured` | At least one probe target is registered | Strict: offers without fresh measurements are rejected (`latency_missing` / `latency_stale`). |
| `estimated_distance` | 0 probes, and the audience is a known geography (`india`, `singapore`, `us-east`, `us-west`, `europe`, `japan`, `australia`, `brazil`) | The score uses a great-circle distance estimate, `(5 ms + 1.4 × km/100) × 1.5`. Any latency limit is applied to that estimate and flagged in rejection reasons as "estimated (not measured)". |
| `not_measured` | 0 probes, and the audience geography is unknown | The ranking is cost-only. A hard latency limit cannot be checked, so every offer is rejected with `latency_missing` (fail closed). |

Every candidate also carries `latencyBasis`. Its warnings start with "Latency not measured" unless the latency was measured. `weightedRttP95Ms` stays `null` for estimates, and `weightedLatencyP95Ms` holds the estimate.

## How to register probes

The full procedure is in [`deploy/compute-latency/README.md`](../../deploy/compute-latency/README.md). In short:

1. For each provider region you want measured, serve `HEAD /.well-known/zenith-latency` over HTTPS on a dedicated public IP. Send the `X-Zenith-Target`/`-Provider`/`-Region` headers.
2. On a worker inside each audience network, write `/etc/zenith/compute-latency/<audience>.json`. It holds `workspaceId`, `environmentId`, `audienceId` (use the same id the API request or `constraints.userRegions` uses), `vantageId`, `expectedHostname`, and `targets[]`.
3. Run `npm run compute:latency -- register --config /etc/zenith/compute-latency/<audience>.json`. This writes to the registry, `ZENITH_COMPUTE_LATENCY_REGISTRY_DIR` (default `/etc/zenith/compute-latency/registrations`). The API reads the same directory, so it must be readable by the API.
4. Install the `zenith-compute-latency@<audience>.timer` unit, which runs `collect`. Check the result with `npm run compute:latency -- status --all-registered`.

Probe targets currently support `aws`, `gcp` and `azure` regions only. DigitalOcean, Hetzner and Fly.io offers fall back to distance estimates until the probe schema is extended.
