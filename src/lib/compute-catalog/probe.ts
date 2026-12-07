/** Operator-managed probe. Only this CLI can select destinations; the recommendation API reads files. */
import https from "node:https";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { ProbeLocationSchema, ProbeScopeSchema, type ProbeSnapshot } from "./latency";
import { MIN_LATENCY_SAMPLES } from "./recommend";
import { isPublicAddress } from "../execution/prober";

const DNS_NAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TargetSchema = ProbeLocationSchema.extend({
  address: z.string().max(45).refine(isPublicAddress, "A literal public IP address is required."),
  serverName: z.string().regex(DNS_NAME),
});
type Target = z.infer<typeof TargetSchema>;
export const ProbeConfigSchema = ProbeScopeSchema.extend({
  schemaVersion: z.literal(1), samples: z.number().int().min(MIN_LATENCY_SAMPLES).max(300).default(MIN_LATENCY_SAMPLES),
  targets: z.array(TargetSchema).min(1).max(512),
}).superRefine(({ targets }, ctx) => {
  for (const labels of [
    targets.map((t) => JSON.stringify([t.provider, t.region])),
    targets.map((t) => t.targetId),
    targets.map((t) => t.address.toLowerCase()),
  ]) {
    if (new Set(labels).size !== labels.length) ctx.addIssue({ code: "custom", path: ["targets"], message: "Each regional endpoint needs a unique location, target ID, and address." });
  }
});

/** Measure the TCP handshake only. Release a sample only after authenticating the same socket and verifying its endpoint labels. */
export function measureRegionalTcp(target: Target): Promise<number> {
  TargetSchema.parse(target);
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
      else reject(new Error("Unverified regional latency endpoint."));
    });
    const deadline = setTimeout(() => request.destroy(new Error("Regional probe timed out.")), 5000);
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
  const { targets, samples, workspaceId, environmentId, audienceId, vantageId } = ProbeConfigSchema.parse(input);
  const snapshot: ProbeSnapshot = { schemaVersion: 1, metric: "tcp_connect_p95_ms", workspaceId, environmentId, audienceId, vantageId, observations: [] };
  const failedTargets: string[] = [];
  // A fresh socket per sample. Up to eight distinct regions are measured concurrently.
  let next = 0;
  async function worker() {
    while (next < targets.length) {
      const target = targets[next++]!;
      const observedAt = new Date().toISOString(); // oldest sample in this window
      const timings: number[] = [];
      try {
        for (let i = 0; i < samples; i++) {
          if (i) await pause();
          const ms = await measure(target);
          if (!Number.isFinite(ms) || ms < 0 || ms > 5000) throw new Error("Invalid connection duration.");
          timings.push(ms);
        }
      } catch {
        // A failed connection is not a fast connection. Withhold the entire location instead of computing a survivors-only p95.
        failedTargets.push(target.targetId);
        continue;
      }
      timings.sort((a, b) => a - b);
      snapshot.observations.push({
        provider: target.provider, region: target.region, zone: target.zone, targetId: target.targetId,
        observedAt, sampleCount: samples, valueMs: timings[Math.ceil(0.95 * samples) - 1]!,
      });
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, targets.length) }, worker));
  snapshot.observations.sort((a, b) => a.targetId.localeCompare(b.targetId));
  return { snapshot, failedTargets: failedTargets.sort() };
}
