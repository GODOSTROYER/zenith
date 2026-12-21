import { randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, open, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { customQueuePath, desiredCustomShapes } from "./custom-queue";
import { GcpCustomWorkloadsSchema } from "./gcp-custom-shapes";
import { z } from "zod";
import { fetchComputeArchive, importComputeArchiveParts, mergeComputeCatalogs } from "./archive";
import type { ComputeCollectionRequest } from "./collect";
import { catalogCoverage, type RefreshCoverage } from "./coverage";
import { canonicalPath } from "./paths";
import { publishIndexedCatalog, readIndexedCoverage } from "./indexed-store";
import { requireComputeCollectionScope } from "./scope";
import { ComputeCatalogUnavailableError, loadComputeCatalog, MAX_INDEXED_BYTES, readBoundedBytes, readBoundedJson, saveComputeCatalog } from "./store";
import type { ComputeCatalog } from "./types";

const ranges = z.union([z.literal("all"), z.array(z.string().regex(/^[a-z][a-z0-9-]{1,63}$/)).min(1).max(1000)]);
const tokenPath = z.string().min(1).max(4096);
const sourcePlan = z.discriminatedUnion("provider", [
  z.object({ provider: z.literal("aws"), regions: ranges, awsInventory: z.boolean().default(false) }).strict(),
  z.object({ provider: z.literal("gcp"), regions: ranges, gcpProject: z.string().min(1), gcpCustomWorkloads: GcpCustomWorkloadsSchema.optional(), gcpCustomMachines: z.array(z.string().min(1).max(256)).max(1000).optional(), tokenFile: tokenPath }).strict(),
  z.object({ provider: z.literal("azure"), regions: ranges, azureSubscription: z.string().min(1), tokenFile: tokenPath }).strict(),
]);
const Plan = z.object({
  sources: z.array(sourcePlan).min(1).max(3),
  minimumPricedPerRegion: z.number().int().nonnegative().default(0),
  minimumRetainedPricedFraction: z.number().min(0).max(1).default(0.5),
}).strict().superRefine((plan, ctx) => {
  const providers = plan.sources.map(s => s.provider);
  if (new Set(providers).size !== providers.length) ctx.addIssue({ code: "custom", message: "Specify each refresh provider once." });
});
type Plan = z.infer<typeof Plan>;
export async function readComputeRefreshPlan(path: string): Promise<Plan> {
  return Plan.parse(await readBoundedJson(path, 256 * 1024));
}
export interface RefreshRuntime { env: Readonly<Record<string, string | undefined>>; fetch: typeof fetch; now: () => string }
type Status = { state: "running" | "published" | "failed"; startedAt: string; stoppedAt?: string; stage?: string; version: string; coverage?: RefreshCoverage };

export async function readComputeAccessToken(path: string): Promise<string> {
  let token: string;
  try { token = (await readBoundedBytes(resolve(path), 16 * 1024)).toString("utf8").trim(); }
  catch { throw new Error("Cannot read the access-token file; use a regular file of at most 16 KiB."); }
  if (!token || /\s/.test(token)) throw new Error("The access-token file must contain one token without internal whitespace.");
  return token;
}

function requestFor(source: Plan["sources"][number]): ComputeCollectionRequest {
  const request: ComputeCollectionRequest = { provider: source.provider };
  if (source.regions !== "all") request.regions = source.regions;
  if (source.provider === "aws") request.awsInventory = source.awsInventory;
  if (source.provider === "gcp") {
    request.gcpProject = source.gcpProject;
    if (source.gcpCustomWorkloads) request.gcpCustomWorkloads = source.gcpCustomWorkloads;
    if (source.gcpCustomMachines) request.gcpCustomMachines = source.gcpCustomMachines;
  }
  if (source.provider === "azure") request.azureSubscription = source.azureSubscription;
  return request;
}

export function checkRefreshCoverage(plan: Pick<Plan, "minimumPricedPerRegion" | "minimumRetainedPricedFraction">, requests: ComputeCollectionRequest[], candidate: RefreshCoverage, previous?: RefreshCoverage): void {
  for (const request of requests) {
    const current = candidate.regions.filter(r => r.provider === request.provider);
    if (!current.some(r => r.priced > 0)) throw new Error(`Refresh has no priced offers for ${request.provider}.`);
    const expected = request.regions ?? current.map(r => r.region);
    for (const region of expected) {
      const row = current.find(r => r.region === region);
      if (!row || (request.regions && row.offers === 0) || row.priced < plan.minimumPricedPerRegion) throw new Error(`Refresh coverage is below the configured floor for ${request.provider}/${region}.`);
    }
    // For "all" scopes, a formerly priced region may vanish from the new index.
    // Treat that as zero before deciding whether it can be published.
    const old = previous?.regions.filter(r => r.provider === request.provider && (!request.regions || expected.includes(r.region))) ?? [];
    for (const region of old) {
      const priced = current.find(r => r.region === region.region)?.priced ?? 0;
      if (priced < region.priced * plan.minimumRetainedPricedFraction) throw new Error(`Priced coverage for ${request.provider}/${region.region} fell below its retention threshold.`);
    }
  }
}

async function writeStatus(catalogPath: string, state: Status): Promise<void> {
  const file = catalogPath + ".refresh.json";
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    const handle = await open(tmp, "wx", 0o600);
    try { await handle.writeFile(JSON.stringify(state) + "\n"); await handle.sync(); }
    finally { await handle.close(); }
    await rename(tmp, file);
  } finally { await rm(tmp, { force: true }); }
}

async function priorCoverage(dest: string): Promise<RefreshCoverage | undefined> {
  try {
    if (dest.endsWith(".sqlite")) {
      const file = await stat(dest);
      if (!file.isFile() || file.size > MAX_INDEXED_BYTES) throw new Error("Invalid indexed catalog file or size.");
      return readIndexedCoverage(dest);
    }
    return catalogCoverage(await loadComputeCatalog(dest));
  } catch (error) {
    if (error instanceof ComputeCatalogUnavailableError || (error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export async function refreshStatus(dest: string, now: string, maxPriceAgeHours = 24) {
  const active = await priorCoverage(dest);
  let lastAttempt: unknown = null;
  try { lastAttempt = await readBoundedJson(dest + ".refresh.json", 4 * 1024 * 1024); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  const cutoff = Date.parse(now) - maxPriceAgeHours * 3_600_000;
  const regions = active?.regions.map(region => ({
    ...region, priceFreshness: !region.newestPriceAt ? "unpriced"
      : Date.parse(region.newestPriceAt) < cutoff ? "stale"
      : region.oldestPriceAt && Date.parse(region.oldestPriceAt) < cutoff ? "mixed" : "fresh",
  }));
  return { lastAttempt, active: active ? { ...active, regions } : null, evaluatedAt: now, maxPriceAgeHours };
}

/** One publisher per target on local storage. The OS releases SQLite's write lock on process exit. */
async function withRefreshLock<T>(dest: string, work: () => Promise<T>): Promise<T> {
  await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
  const lockPath = dest + ".refresh-lock.sqlite";
  const lock = new DatabaseSync(lockPath);
  try {
    await chmod(lockPath, 0o600);
    try { lock.exec("PRAGMA busy_timeout=0; BEGIN IMMEDIATE"); }
    catch (error) {
      if ((error as { errcode?: number }).errcode === 5) throw new Error("Another catalog refresh already holds this destination's lock.");
      throw error;
    }
    return await work();
  } finally { lock.close(); }
}

export async function refreshComputeCatalog(configPath: string, dest: string, runtime: RefreshRuntime): Promise<RefreshCoverage> {
  const plan = await readComputeRefreshPlan(configPath);
  dest = resolve(dest);
  // Control files, secret inputs, and the publication path must stay independent.
  const inputs = [resolve(configPath), ...plan.sources.flatMap(s => "tokenFile" in s ? [resolve(dirname(configPath), s.tokenFile)] : []),
    ...(runtime.env.ZENITH_LIVE_SCOPE_FILE ? [resolve(runtime.env.ZENITH_LIVE_SCOPE_FILE)] : [])];
  const queueDir = runtime.env.ZENITH_COMPUTE_CUSTOM_QUEUE_DIR;
  const queue = queueDir && customQueuePath(queueDir);
  const outputs = [dest, dest + ".refresh.json", dest + ".refresh-lock.sqlite", ...(queue ? [queue] : [])];
  const [canonicalInputs, canonicalOutputs] = await Promise.all([Promise.all(inputs.map(canonicalPath)), Promise.all(outputs.map(canonicalPath))]);
  if (canonicalInputs.some(file => canonicalOutputs.includes(file)) || new Set(canonicalOutputs).size !== outputs.length) throw new Error("Refresh output paths must be separate from config, scope, and token files.");
  return withRefreshLock(dest, async () => {
    const startedAt = runtime.now();
    const version = startedAt + "-" + randomUUID();
    let stage = "checking collection scope";
    let published = false;
    let workspace: string | undefined;
    try {
      await writeStatus(dest, { state: "running", startedAt, version, stage });
      if (runtime.env.ZENITH_LIVE_CATALOG_REFRESH !== "1") throw new Error("Set ZENITH_LIVE_CATALOG_REFRESH=1 to allow read-only official API collection.");
      const requests = plan.sources.map(requestFor);
      for (const request of requests) {
        const scope = requireComputeCollectionScope(request, runtime.env, runtime.now);
        if (queue && request.provider === "gcp" && request.gcpProject) {
          const approvedRegions = request.regions ?? scope.manifest.sandboxes.gcp.regions;
          const targets = desiredCustomShapes(queue, request.gcpProject, approvedRegions, Date.parse(runtime.now()));
          if (targets.length) request.gcpOptionalCustomMachines = targets;
        }
      }
      const previous = await priorCoverage(dest);
      const prefix = "." + basename(dest) + ".refresh-";
      const marker = ".zenith-refresh-owner";
      // The lock excludes live publishers. Retain unrelated directories even if their names match.
      for (const entry of await readdir(dirname(dest), { withFileTypes: true })) {
        if (entry.isDirectory() && entry.name.startsWith(prefix) && /^[a-zA-Z0-9]{6}$/.test(entry.name.slice(prefix.length))) {
          const orphan = join(dirname(dest), entry.name);
          const owned = await readBoundedBytes(join(orphan, marker), 8192).catch(() => undefined);
          if (owned?.toString("utf8") === dest) await rm(orphan, { recursive: true, force: true });
        }
      }
      workspace = await mkdtemp(join(dirname(dest), prefix));
      await writeFile(join(workspace, marker), dest, { mode: 0o600, flag: "wx" });
      const archives: string[] = [];
      const expected: ComputeCollectionRequest[] = [];
      const deferredGcpCustomMachines: string[] = [];
      for (const [i, source] of plan.sources.entries()) {
        stage = "collecting " + source.provider;
        const request = requests[i]!;
        requireComputeCollectionScope(request, runtime.env, runtime.now);
        const token = "tokenFile" in source ? await readComputeAccessToken(resolve(dirname(configPath), source.tokenFile)) : undefined;
        const directory = join(workspace, source.provider);
        const manifest = await fetchComputeArchive(request, {
          ...runtime, ...(source.provider === "gcp" ? { gcpAccessToken: token } : {}),
          ...(source.provider === "azure" ? { azureAccessToken: token } : {}),
        }, directory);
        archives.push(directory);
        expected.push(manifest.request);
        if (manifest.deferredGcpCustomMachines) deferredGcpCustomMachines.push(...manifest.deferredGcpCustomMachines);
      }
      stage = "validating and publishing";
      const options = { version, generatedAt: runtime.now() };
      async function* parts() {
        for (const archive of archives) yield* importComputeArchiveParts(archive, options);
      }
      const check = (coverage: RefreshCoverage) => checkRefreshCoverage(plan, expected, coverage, previous);
      let coverage: RefreshCoverage;
      if (dest.endsWith(".sqlite")) {
        coverage = await publishIndexedCatalog(parts(), dest, options, check);
      } else {
        const collected: ComputeCatalog[] = [];
        for await (const part of parts()) collected.push(part);
        const catalog = mergeComputeCatalogs(collected, options);
        coverage = catalogCoverage(catalog);
        check(coverage);
        await saveComputeCatalog(catalog, dest);
      }
      published = true;
      await writeStatus(dest, { state: "published", startedAt, stoppedAt: runtime.now(), version, coverage,
        ...(deferredGcpCustomMachines.length ? { deferredGcpCustomMachines } : {}),
      });
      return coverage;
    } catch (error) {
      if (!published) await writeStatus(dest, { state: "failed", startedAt, stoppedAt: runtime.now(), version, stage });
      throw error;
    } finally { if (workspace) await rm(workspace, { recursive: true, force: true }); }
  });
}
