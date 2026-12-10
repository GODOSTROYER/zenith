import { createHash, randomUUID } from "node:crypto";
import { mkdir, opendir, rename, rm, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { isPublicAddress } from "../execution/prober";
import { MIN_LATENCY_SAMPLES } from "./recommend";
import { readBoundedJson } from "./store";

const ScopeId = z.string().min(1).max(256).regex(/^[^\u0000-\u001f\u007f]+$/);
export const ProbeLabel = z.string().min(1).max(100).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/);
export const ProbeScopeSchema = z.object({
  workspaceId: ScopeId, environmentId: ScopeId, audienceId: ScopeId, vantageId: ProbeLabel,
}).strict();
export const ProbeLocationSchema = z.object({
  provider: z.enum(["aws", "gcp", "azure"]), region: ProbeLabel, zone: ProbeLabel.optional(), targetId: ProbeLabel,
}).strict();

const DNS_NAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
export const TargetSchema = ProbeLocationSchema.extend({
  address: z.string().max(45).refine(isPublicAddress, "A literal public IP address is required."),
  serverName: z.string().regex(DNS_NAME),
});
export type Target = z.infer<typeof TargetSchema>;
function canonicalAddress(value: string): string {
  return isIP(value) === 6 && !value.includes("%") ? new URL("http://[" + value + "]").hostname.slice(1, -1) : value;
}
export function probeEndpointSha256(target: Target): string {
  return createHash("sha256").update(JSON.stringify([
    target.provider, target.region, target.zone ?? null, target.targetId, canonicalAddress(target.address), target.serverName,
  ])).digest("hex");
}

export const ProbeConfigSchema = ProbeScopeSchema.extend({
  schemaVersion: z.literal(1), samples: z.number().int().min(MIN_LATENCY_SAMPLES).max(300).default(MIN_LATENCY_SAMPLES),
  expectedHostname: z.string().min(1).max(253).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/).optional(),
  targets: z.array(TargetSchema).min(1).max(512),
}).superRefine(({ targets }, ctx) => {
  for (const labels of [
    targets.map((t) => JSON.stringify([t.provider, t.region])),
    targets.map((t) => t.targetId),
    targets.map((t) => canonicalAddress(t.address)),
  ]) {
    if (new Set(labels).size !== labels.length) ctx.addIssue({ code: "custom", path: ["targets"], message: "Each regional endpoint needs a unique location, target ID, and address." });
  }
});

export type ProbeConfig = z.infer<typeof ProbeConfigSchema>;

export function verifyProbeOrigin(config: ProbeConfig, workerHostname: string, requireRegistration = false): void {
  if (!config.expectedHostname && requireRegistration) throw new Error("Configure the registered audience worker's expectedHostname.");
  if (config.expectedHostname && config.expectedHostname.toLowerCase() !== workerHostname.toLowerCase()) throw new Error("This worker hostname does not match the audience registration.");
}

export type AudienceScope = Pick<ProbeConfig, "workspaceId" | "environmentId" | "audienceId">;

export function audienceScopeFile(scope: AudienceScope): string {
  return createHash("sha256").update(JSON.stringify([scope.workspaceId, scope.environmentId, scope.audienceId])).digest("hex") + ".json";
}
function registryDirectory(): string {
  return resolve(process.env.ZENITH_COMPUTE_LATENCY_REGISTRY_DIR || "/etc/zenith/compute-latency/registrations");
}
export function probeRegistrationPath(scope: AudienceScope): string {
  return resolve(registryDirectory(), audienceScopeFile(scope));
}

/** Operator-owned registration, shared read-only with the recommendation API. */
export async function publishProbeRegistration(input: unknown): Promise<string> {
  const config = ProbeConfigSchema.parse(input);
  if (!config.expectedHostname) throw Error("Register the audience worker's expectedHostname before publication.");
  const path = probeRegistrationPath(config);
  await mkdir(dirname(path), { mode: 0o750, recursive: true });
  const temporary = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, JSON.stringify(config), { flag: "wx", mode: 0o640 });
    await rename(temporary, path);
  } finally { await rm(temporary, { force: true }); }
  return path;
}

export async function readProbeRegistration(scope: AudienceScope): Promise<ProbeConfig | undefined> {
  let raw;
  try { raw = await readBoundedJson(probeRegistrationPath(scope), 512 * 1024); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  const config = ProbeConfigSchema.parse(raw);
  if (config.workspaceId !== scope.workspaceId || config.environmentId !== scope.environmentId || config.audienceId !== scope.audienceId || !config.expectedHostname) {
    throw Error("Invalid audience registration scope or worker identity.");
  }
  return config;
}

export function matchesProbeRegistration(config: ProbeConfig, target: Target,
  snapshot: { vantageId: string; workerHostname?: string }, window: { endpointSha256?: string; targetId: string; zone?: string }): boolean {
  return !!config.expectedHostname && snapshot.workerHostname?.toLowerCase() === config.expectedHostname.toLowerCase() &&
    snapshot.vantageId === config.vantageId && window.targetId === target.targetId && window.zone === target.zone && window.endpointSha256 === probeEndpointSha256(target);
}


/** Operator CLI only. Validate each registration against its own scope-derived filename. */
export async function* listProbeRegistrations(): AsyncGenerator<ProbeConfig> {
  const root = registryDirectory();
  let directory;
  try { directory = await opendir(root); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  for await (const entry of directory) {
    if (!/^[a-f0-9]{64}\.json$/.test(entry.name)) continue;
    if (!entry.isFile()) throw Error("Invalid audience registration file.");
    const config = ProbeConfigSchema.parse(await readBoundedJson(resolve(root, entry.name), 512 * 1024));
    if (entry.name !== audienceScopeFile(config) || !config.expectedHostname) throw Error("Invalid audience registration name or worker identity.");
    yield config;
  }
}
