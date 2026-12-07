import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { MIN_LATENCY_SAMPLES, type ComputeLatencyObservation } from "./recommend";
import { readBoundedJson } from "./store";

const ScopeId = z.string().min(1).max(256).regex(/^[^\u0000-\u001f\u007f]+$/);
export const ProbeLabel = z.string().min(1).max(100).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);
export const ProbeScopeSchema = z.object({
  workspaceId: ScopeId, environmentId: ScopeId, audienceId: ScopeId, vantageId: ProbeLabel,
}).strict();
export const ProbeLocationSchema = z.object({
  provider: z.enum(["aws", "gcp", "azure"]), region: ProbeLabel, zone: ProbeLabel.optional(), targetId: ProbeLabel,
}).strict();
const MeasurementSchema = ProbeLocationSchema.extend({
  observedAt: z.string().datetime({ offset: true }),
  valueMs: z.number().finite().nonnegative().max(10_000),
  sampleCount: z.number().int().min(MIN_LATENCY_SAMPLES).max(300),
});
export const ProbeSnapshotSchema = ProbeScopeSchema.extend({
  schemaVersion: z.literal(1), metric: z.literal("tcp_connect_p95_ms"),
  observations: z.array(MeasurementSchema).max(512),
}).superRefine((snapshot, ctx) => {
  const keys = snapshot.observations.map((entry) => JSON.stringify([entry.provider, entry.region]));
  if (new Set(keys).size !== keys.length) ctx.addIssue({ code: "custom", path: ["observations"], message: "Duplicate region in latency snapshot." });
});
export type ProbeSnapshot = z.infer<typeof ProbeSnapshotSchema>;
type AudienceScope = Pick<ProbeSnapshot, "workspaceId" | "environmentId" | "audienceId">;
const SNAPSHOT_BYTES = 512 * 1024;

export function computeLatencyPath(scope: AudienceScope): string {
  const directory = process.env.ZENITH_COMPUTE_LATENCY_DIR || resolve(process.env.ZENITH_DATA || ".data", "compute-catalog", "latency");
  const key = createHash("sha256").update(JSON.stringify([scope.workspaceId, scope.environmentId, scope.audienceId])).digest("hex");
  return resolve(directory, key + ".json");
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
export async function readAudienceObservations(scope: AudienceScope): Promise<ComputeLatencyObservation[]> {
  let raw: unknown;
  try {
    raw = await readBoundedJson(computeLatencyPath(scope), SNAPSHOT_BYTES);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const snapshot = ProbeSnapshotSchema.parse(raw);
  if (scope.workspaceId !== snapshot.workspaceId || scope.environmentId !== snapshot.environmentId || scope.audienceId !== snapshot.audienceId) {
    throw new Error("Latency snapshot scope mismatch.");
  }
  return snapshot.observations.map(({ provider, region, zone, targetId, valueMs, observedAt, sampleCount }) => ({
    provider, region, audienceId: scope.audienceId, metric: snapshot.metric, valueMs, observedAt, sampleCount,
    source: `tcp-connect/${snapshot.vantageId}/${targetId}/${provider}/${region}${zone ? "/" + zone : ""}`,
  }));
}
