/** Only an operator-managed worker selects and contacts registered endpoints. */
import { hostname } from "node:os";
import https from "node:https";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { isPublicAddress } from "../execution/prober";
import type { ProbeSnapshot } from "./latency";
import { ProbeConfigSchema, TargetSchema, probeEndpointSha256, verifyProbeOrigin, type Target } from "./probe-registration";
export { ProbeConfigSchema } from "./probe-registration";

type Failure = NonNullable<ProbeSnapshot["failedWindows"]>[number]["reason"];
class ProbeFailure extends Error {
  constructor(readonly reason: Failure, message: string) { super(message); }
}

/** Measure the TCP handshake only. Release a sample only after authenticating the same socket and verifying its endpoint labels. */
export function measureRegionalTcp(input: Target): Promise<number> {
  const target = TargetSchema.parse(input);
  // Enforce the literal address boundary at the socket even if the registration schema changes.
  if (!isPublicAddress(target.address)) throw new Error("A literal public probe address is required.");
  return new Promise((resolve, reject) => {
    let connectedMs: number | undefined;
    const request = https.request({
      hostname: target.address, family: net.isIP(target.address), port: 443, servername: target.serverName,
      method: "HEAD", path: "/.well-known/zenith-latency", headers: { host: target.serverName },
      agent: false, rejectUnauthorized: true, maxHeaderSize: 8192,
    }, (response) => {
      const { headers } = response;
      const matches = response.statusCode === 200 && headers["x-zenith-target"] === target.targetId &&
        headers["x-zenith-provider"] === target.provider && headers["x-zenith-region"] === target.region &&
        (target.zone === undefined || headers["x-zenith-zone"] === target.zone);
      response.destroy();
      if (connectedMs !== undefined && matches) resolve(connectedMs);
      else reject(new ProbeFailure("endpoint_identity", "Unverified regional latency endpoint."));
    });
    const deadline = setTimeout(() => request.destroy(new ProbeFailure("timeout", "Regional probe timed out.")), 5000);
    request.once("socket", (socket) => {
      const started = performance.now();
      socket.once("connect", () => { connectedMs = performance.now() - started; });
    });
    request.once("error", reject);
    request.once("close", () => {
      clearTimeout(deadline);
      reject(new Error("Regional probe closed before verification."));
    });
    request.end();
  });
}

export async function collectProbeSnapshot(input: unknown, measure = measureRegionalTcp, pause: () => Promise<void> = () => delay(250)):
Promise<{ snapshot: ProbeSnapshot; failedTargets: string[] }> {
  const config = ProbeConfigSchema.parse(input);
  const workerHostname = hostname();
  verifyProbeOrigin(config, workerHostname);
  const { targets, samples, workspaceId, environmentId, audienceId, vantageId } = config;
  const failedWindows: NonNullable<ProbeSnapshot["failedWindows"]> = [];
  const snapshot: ProbeSnapshot = { schemaVersion: 1, metric: "tcp_connect_p95_ms", workspaceId, environmentId, audienceId, vantageId, workerHostname, observations: [], failedWindows };
  const failedTargets: string[] = [];
  // A fresh socket per sample. Up to eight distinct regions are measured concurrently.
  let next = 0;
  async function worker() {
    while (next < targets.length) {
      const target = targets[next++]!;
      const observedAt = new Date().toISOString(); // oldest sample in this window
      const location = { provider: target.provider, region: target.region, zone: target.zone, targetId: target.targetId, endpointSha256: probeEndpointSha256(target) };
      const timings: number[] = [];
      try {
        for (let i = 0; i < samples; i++) {
          if (i) await pause();
          const ms = await measure(target);
          if (!Number.isFinite(ms) || ms < 0 || ms > 5000) throw new ProbeFailure("invalid_duration", "Invalid connection duration.");
          timings.push(ms);
        }
      } catch (error) {
        // A failed connection is not a fast connection. Withhold the entire location instead of computing a survivors-only p95.
        failedWindows.push({ ...location, observedAt, sampleCount: timings.length, reason: error instanceof ProbeFailure ? error.reason : "connection_or_tls" });
        failedTargets.push(target.targetId);
        continue;
      }
      timings.sort((a, b) => a - b);
      snapshot.observations.push({
        ...location, observedAt, sampleCount: samples, valueMs: timings[Math.ceil(0.95 * samples) - 1]!,
      });
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, targets.length) }, worker));
  snapshot.observations.sort((a, b) => a.targetId.localeCompare(b.targetId));
  failedWindows.sort((a, b) => a.targetId.localeCompare(b.targetId));
  return { snapshot, failedTargets: failedTargets.sort() };
}
