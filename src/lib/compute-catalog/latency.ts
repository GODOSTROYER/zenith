import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { MIN_LATENCY_SAMPLES, type ComputeLatencyObservation } from "./recommend";
import { readBoundedJson } from "./store";

import { audienceScopeFile, ProbeLocationSchema, ProbeScopeSchema, readProbeRegistration, matchesProbeRegistration, type AudienceScope } from "./probe-registration";

const EndpointDigest = z.string().regex(/^[0-9a-f]{64}$/);
const MeasurementSchema = ProbeLocationSchema.extend({
  endpointSha256: EndpointDigest.optional(),
  observedAt: z.string().datetime({ offset: true }),
  valueMs: z.number().finite().nonnegative().max(10_000),
  sampleCount: z.number().int().min(MIN_LATENCY_SAMPLES).max(300),
});
export const ProbeSnapshotSchema = ProbeScopeSchema.extend({
  schemaVersion: z.literal(1), metric: z.literal("tcp_connect_p95_ms"),
  workerHostname: z.string().min(1).max(253).regex(/^[A-Za-z0-9._-]+$/).optional(),
  observations: z.array(MeasurementSchema).max(512),
  failedWindows: z.array(ProbeLocationSchema.extend({
    endpointSha256: EndpointDigest, observedAt: z.string().datetime({ offset: true }),
    sampleCount: z.number().int().min(0).max(299),
    reason: z.enum(["endpoint_identity", "timeout", "connection_or_tls", "invalid_duration"]),
  })).max(512).optional(),
}).superRefine((snapshot, ctx) => {
  const keys = [...snapshot.observations, ...(snapshot.failedWindows ?? [])].map((entry) => JSON.stringify([entry.provider, entry.region]));
  if (keys.length > 512 || new Set(keys).size !== keys.length) ctx.addIssue({ code: "custom", path: ["observations"], message: "Duplicate region in latency snapshot." });
});
export type ProbeSnapshot = z.infer<typeof ProbeSnapshotSchema>;
const SNAPSHOT_BYTES = 512 * 1024;

export function computeLatencyPath(scope: AudienceScope): string {
  const directory = process.env.ZENITH_COMPUTE_LATENCY_DIR || resolve(process.env.ZENITH_DATA || ".data", "compute-catalog", "latency");
  return resolve(directory, audienceScopeFile(scope));
}

/** One scheduled writer per audience publishes the complete observation window, including empty windows. */
export async function publishProbeSnapshot(input: ProbeSnapshot): Promise<void> {
  const snapshot = ProbeSnapshotSchema.parse(input);
  const path = computeLatencyPath(snapshot);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, JSON.stringify(snapshot), { flag: "wx", mode: 0o600 });
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
}

/** Called only after the broker authorizes this workspace and environment. No user-supplied paths or endpoints. */
export async function readProbeSnapshot(scope: AudienceScope): Promise<ProbeSnapshot | undefined> {
  let raw: unknown;
  try {
    raw = await readBoundedJson(computeLatencyPath(scope), SNAPSHOT_BYTES);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  const snapshot = ProbeSnapshotSchema.parse(raw);
  if (scope.workspaceId !== snapshot.workspaceId || scope.environmentId !== snapshot.environmentId || scope.audienceId !== snapshot.audienceId) {
    throw new Error("Latency snapshot scope mismatch.");
  }
  return snapshot;
}

export async function readAudienceObservations(scope: AudienceScope): Promise<ComputeLatencyObservation[]> {
  const [snapshot, config] = await Promise.all([readProbeSnapshot(scope), readProbeRegistration(scope)]);
  if (!snapshot || !config) return [];
  const targets = new Map(config.targets.map(target => [target.provider + "/" + target.region, target]));
  return snapshot.observations.filter(row => {
    const target = targets.get(row.provider + "/" + row.region);
    return target && matchesProbeRegistration(config, target, snapshot, row) && row.sampleCount >= config.samples;
  }).map(({ provider, region, zone, targetId, valueMs, observedAt, sampleCount, endpointSha256 }) => ({
    provider, region, audienceId: scope.audienceId, metric: snapshot.metric, valueMs, observedAt, sampleCount, endpointSha256,
    source: `tcp-connect/${snapshot.vantageId}/${targetId}/${provider}/${region}${zone ? "/" + zone : ""}`,
  }));
}
