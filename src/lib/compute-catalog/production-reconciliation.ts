import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, createReadStream, fstatSync, ftruncateSync, openSync, writeFileSync } from "node:fs";
import { copyFile, mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { ScopeError, requireScope } from "../../../scripts/release/scope";
import { accountRegions, type AccountRegionDirectory, type AccountTarget } from "./account-regions";
import { fetchComputeArchive, importComputeArchiveParts } from "./archive";
import { ComputeCollectionError, type ComputeCollectionDeps, type ComputeCollectionRequest } from "./collect";
import { MAX_GCP_CUSTOM_TARGETS } from "./gcp-custom-shapes";
import { GCP_CUSTOM_MACHINE_TARGET } from "./gcp-machine";
import { emptyRegion, compareAccountRegion, NativeInventory, type ReconciliationExclusion, type ReconciledRegion } from "./reconcile-offers";
import { readComputeAccessToken, readComputeRefreshPlan } from "./refresh";
import { COMPUTE_CATALOG_HARNESS } from "./scope";
import { loadComputeCatalog, MAX_INDEXED_BYTES, MAX_COMPUTE_CATALOG_BYTES } from "./store";
import type { ComputeCatalog, ComputeOffer, ComputeProvider } from "./types";

type CatalogBinding = { version: string; sha256: string };
interface RegionReport extends ReconciledRegion { state: "unverified" | "partial" | "verified" }
interface ProviderReport {
  provider: ComputeProvider; accountId: string | null; directory: string | null; regions: RegionReport[];
  directoryRegions: number | null; exclusions: Record<string, number>;
}
type Input = { catalog: string; out: string; maxAgeHours: number; gcpTokenFile?: string; azureTokenFile?: string; config?: string };
export interface ReconcileRuntime extends ComputeCollectionDeps {
  directory?: typeof accountRegions;
}

class Journal {
  private hash = createHash("sha256");
  private chunk = "";
  private fd: number | undefined;
  private rows = 0;
  constructor(private readonly path: string) { this.fd = openSync(path, "ax", 0o600); }
  append(row: unknown) {
    this.chunk += JSON.stringify(row) + "\n";
    if (this.chunk.length >= 64 * 1024) this.flush();
    this.rows++;
  }
  private flush() {
    if (this.chunk && this.fd !== undefined) { writeFileSync(this.fd, this.chunk); this.hash.update(this.chunk); this.chunk = ""; }
  }
  checkpoint() {
    this.flush();
    return { size: fstatSync(this.fd!).size, hash: this.hash.copy(), rows: this.rows };
  }
  rollback(point: ReturnType<Journal["checkpoint"]>) {
    // O_APPEND ensures the next write starts at the shortened EOF.
    this.chunk = "";
    ftruncateSync(this.fd!, point.size);
    this.hash = point.hash;
    this.rows = point.rows;
  }
  close() {
    try { this.flush(); } finally { if (this.fd !== undefined) { closeSync(this.fd); this.fd = undefined; } }
  }
  receipt() {
    this.close();
    return { file: basename(this.path), sha256: this.hash.digest("hex"), rows: this.rows };
  }
}

async function fileHash(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function readPinnedCatalog(input: string, out: string) {
  const sqlite = input.endsWith(".sqlite");
  const source = await stat(input);
  if (!source.isFile() || source.size > (sqlite ? MAX_INDEXED_BYTES : MAX_COMPUTE_CATALOG_BYTES)) throw Error("Catalog fails publication size checks.");
  const path = join(out, sqlite ? "published.sqlite" : "published.json");
  await copyFile(input, path, constants.COPYFILE_EXCL);
  try {
    const catalog = await loadComputeCatalog(path);
    const sha256 = await fileHash(path);
    return { catalog, binding: { version: catalog.version, sha256 } };
  } finally { await rm(path, { force: true }); }
}

function byLocation(catalog?: ComputeCatalog) {
  const result = new Map<string, Map<string, ComputeOffer>>();
  for (const row of catalog?.offers ?? []) {
    const key = row.provider + "/" + row.region;
    const location = result.get(key) ?? new Map();
    location.set(row.id, row); result.set(key, location);
  }
  return result;
}

function reason(error: unknown, fallback: string) {
  if (error instanceof ScopeError) return { reason: "scope_" + error.code };
  if (error instanceof ComputeCollectionError) return { reason: fallback, detail: error.message };
  return { reason: fallback };
}

interface Batch {
  target: AccountTarget; directory: AccountRegionDirectory; inventory: NativeInventory; regions: string[]; archive: string;
  deferred: Set<string>;
}

/** Compare a pinned published file with fresh authenticated provider reads. No input fixture or rate overrides. */
export async function reconcileProductionCatalog(input: Input, runtime: ReconcileRuntime) {
  if (!Number.isFinite(input.maxAgeHours) || input.maxAgeHours <= 0 || input.maxAgeHours > 720) throw Error("Maximum evidence age must be within (0, 720] hours.");
  if (input.config && (input.gcpTokenFile || input.azureTokenFile)) throw Error("Use --config or individual token-file flags.");
  const plan = input.config ? await readComputeRefreshPlan(input.config) : undefined;
  const out = resolve(input.out);
  await mkdir(dirname(out), { recursive: true, mode: 0o700 });
  await mkdir(out, { mode: 0o700 }); // Exclusive receipt directory, never replace another run's evidence.
  const admissions = new Journal(join(out, "admissions.ndjson"));
  const gaps = new Journal(join(out, "exclusions.ndjson"));
  const startedAt = runtime.now();
  const providers: ProviderReport[] = [];
  let binding: CatalogBinding | null = null;
  let catalog: ComputeCatalog | undefined;
  let catalogExclusion: string | null = null;
  try {
    try {
      const pinned = await readPinnedCatalog(input.catalog, out);
      binding = pinned.binding; catalog = pinned.catalog;
    } catch (error) { catalogExclusion = (error as NodeJS.ErrnoException).code === "ENOENT" ? "catalog_missing" : "catalog_unreadable_or_invalid"; }
    const published = byLocation(catalog);
    const batches: Batch[] = [];
    const emptyAdmissions = admissions.checkpoint();
    for (const provider of ["aws", "gcp", "azure"] as const) {
      const report: ProviderReport = { provider, accountId: null, directory: null, directoryRegions: null, exclusions: {}, regions: [] };
      providers.push(report);
      const regionRows = new Map<string, RegionReport>();
      const ensure = (name: string) => {
        const row = regionRows.get(name);
        if (row) return row;
        const next: RegionReport = { ...emptyRegion(name, catalog ? published.get(provider + "/" + name)?.size ?? 0 : null), state: "unverified" };
        regionRows.set(name, next); report.regions.push(next); return next;
      };
      const gap = (issue: Omit<ReconciliationExclusion, "provider">) => {
        const counts = issue.region ? ensure(issue.region).exclusions : report.exclusions;
        counts[issue.reason] = (counts[issue.reason] ?? 0) + 1;
        gaps.append({ provider, ...issue });
      };
      for (const name of catalog?.coverage.find(c => c.provider === provider)?.regions ?? []) ensure(name);
      const source = plan?.sources.find(s => s.provider === provider);
      if (plan && !source) { gap({ reason: "provider_absent_from_refresh_plan" }); for (const name of regionRows.keys()) gap({ region: name, reason: "provider_absent_from_refresh_plan" }); continue; }
      let stage = "region_directory_unavailable";
      try {
        const currentScope = () => requireScope(COMPUTE_CATALOG_HARNESS, provider, runtime.env, () => new Date(runtime.now()));
        const scope = currentScope();
        const sandbox = scope.manifest.sandboxes;
        const id = provider === "aws" ? sandbox.aws.accountId : provider === "gcp" ? sandbox.gcp.projectId : sandbox.azure.subscriptionId;
        if (!id) throw Error("No approved account identity.");
        const target = { provider, accountId: id, regions: sandbox[provider].regions };
        if ((source?.provider === "gcp" && source.gcpProject !== id) ||
            (source?.provider === "azure" && source.azureSubscription.toLowerCase() !== id.toLowerCase())) {
          throw new ScopeError("sandbox_unconfirmed", "The refresh account differs from the approved target.");
        }
        report.accountId = id;
        const approved = new Set(target.regions);
        for (const name of approved) ensure(name);
        const checkScope = () => {
          if (currentScope().digest !== scope.digest) throw new ScopeError("approval_stale", "Account scope changed.");
          if (runtime.env.ZENITH_LIVE_CATALOG_REFRESH !== "1") throw new ComputeCollectionError("Live collection requires ZENITH_LIVE_CATALOG_REFRESH=1.");
        };
        if (source?.provider === "aws" && !source.awsInventory) {
          gap({ reason: "account_inventory_disabled_in_refresh_plan" });
          for (const name of regionRows.keys()) gap({ region: name, reason: "account_inventory_disabled_in_refresh_plan" });
          continue;
        }
        checkScope();
        stage = "account_credential_unavailable";
        const deps = { ...runtime, expectedScopeDigest: scope.digest };
        if (provider === "gcp") {
          const file = source?.provider === "gcp" ? resolve(dirname(input.config!), source.tokenFile) : input.gcpTokenFile;
          if (!file && !deps.gcpAccessToken) throw Error("Missing GCP token file.");
          if (file) deps.gcpAccessToken = await readComputeAccessToken(file);
        }
        if (provider === "azure") {
          const file = source?.provider === "azure" ? resolve(dirname(input.config!), source.tokenFile) : input.azureTokenFile;
          if (!file && !deps.azureAccessToken) throw Error("Missing Azure token file.");
          if (file) deps.azureAccessToken = await readComputeAccessToken(file);
        }
        stage = "region_directory_unavailable";
        const directory = await (runtime.directory ?? accountRegions)(target, deps, checkScope);
        report.directory = provider + "-regions.json"; report.directoryRegions = directory.regions.length;
        await writeFile(join(out, report.directory), JSON.stringify(directory) + "\n", { flag: "wx", mode: 0o600 });
        const selected: string[] = [];
        const listed = new Set(directory.regions.map(row => row.name));
        for (const { name, exclusion } of directory.regions) {
          ensure(name);
          if (exclusion) gap({ region: name, reason: exclusion });
          else if (!approved.has(name)) gap({ region: name, reason: "outside_approved_region_scope" });
          else if (source && source.regions !== "all" && !source.regions.includes(name)) gap({ region: name, reason: "outside_refresh_region_selection" });
          else selected.push(name);
        }
        for (const name of regionRows.keys()) if (!listed.has(name)) gap({ region: name, reason: "absent_from_account_region_directory" });
        for (const regions of provider === "aws" ? selected.map(r => [r]) : selected.length ? [selected] : []) {
          const inventory = new NativeInventory(new Set(regions));
          const request: ComputeCollectionRequest = { provider, regions };
          const deferred = new Set<string>();
          if (provider === "aws") request.awsInventory = true;
          if (provider === "gcp") {
            request.gcpProject = id;
            const custom = regions.flatMap(region => [...published.get(provider + "/" + region)?.values() ?? []]
              .flatMap(o => o.zone && GCP_CUSTOM_MACHINE_TARGET.test(o.zone + "/" + o.instanceType) ? [o.zone + "/" + o.instanceType] : [])).sort();
            if (custom.length) request.gcpOptionalCustomMachines = custom.slice(0, MAX_GCP_CUSTOM_TARGETS);
            for (const item of custom.slice(MAX_GCP_CUSTOM_TARGETS)) deferred.add(item);
          }
          if (provider === "azure") request.azureSubscription = id;
          const archive = join(out, provider === "aws" ? "aws-" + regions[0] : provider);
          try {
            checkScope();
            await fetchComputeArchive(request, deps, archive, page => inventory.observe(page));
            checkScope();
            batches.push({ target, regions, archive, directory, inventory, deferred });
          } catch (error) { for (const region of regions) gap({ region, ...reason(error, "native_collection_failed") }); }
        }
      } catch (error) {
        const issue = reason(error, stage); gap(issue);
        for (const row of regionRows.values()) gap({ ...issue, region: row.region });
      }
    }
    const assessedAt = runtime.now();
    const now = Date.parse(assessedAt);
    const maxAgeMs = input.maxAgeHours * 3_600_000;
    if (!Number.isFinite(now)) throw Error("Invalid assessment time.");
    for (const batch of batches) {
      const { provider } = batch.target;
      const report = providers.find(p => p.provider === provider)!;
      const processed = new Set<string>();
      const admissionStart = admissions.checkpoint(), gapStart = gaps.checkpoint();
      const directoryTimes = batch.directory.pages.map(p => Date.parse(p.retrievedAt));
      const directoryAt = directoryTimes.some(at => !Number.isFinite(at) || at > now) ? NaN : Math.min(...directoryTimes);
      const reconcile = (region: string, reference: Map<string, ComputeOffer>) => {
        if (processed.has(region)) throw Error("Duplicate regional reference partition.");
        const stats = report.regions.find(r => r.region === region)!;
        const current = published.get(provider + "/" + region) ?? new Map<string, ComputeOffer>();
        const malformed = (batch.inventory.malformed.get("*") ?? 0) + (batch.inventory.malformed.get(region) ?? 0);
        if (malformed) {
          stats.exclusions.native_rows_missing_identifiers = malformed;
          gaps.append({ provider, region, reason: "native_rows_missing_identifiers", count: malformed });
        }
        const rawIds = batch.inventory.byRegion.get(region) ?? new Set<string>();
        compareAccountRegion({ target: batch.target, stats, rawIds, reference, published: current, now, maxAgeMs, directoryAt },
          row => {
            const o = row.id && current.get(row.id);
            if (row.reason === "absent_from_account_inventory" && o && batch.deferred.has(o.zone + "/" + o.instanceType)) {
              stats.exclusions[row.reason]!--;
              if (!stats.exclusions[row.reason]) delete stats.exclusions[row.reason];
              row.reason = "custom_lookup_budget_exhausted";
              stats.exclusions[row.reason] = (stats.exclusions[row.reason] ?? 0) + 1;
            }
            gaps.append(row);
          }, row => admissions.append(row));
        stats.state = !stats.matchedInventory ? "unverified" : Object.keys(stats.exclusions).length ? "partial" : "verified";
        processed.add(region);
      };
      try {
        for await (const part of importComputeArchiveParts(batch.archive, { version: "reconcile-" + startedAt, generatedAt: assessedAt })) {
          const region = part.coverage.find(s => s.provider === provider)?.regions;
          if (!region || region.length > 1 || (region.length && !batch.regions.includes(region[0]!)) || (!region.length && part.offers.length)) {
            throw Error("Unexpected regional partition in reference archive.");
          }
          if (region.length === 1) reconcile(region[0]!, new Map(part.offers.map(o => [o.id, o])));
        }
        for (const name of batch.regions) if (!processed.has(name)) reconcile(name, new Map());
      } catch {
        // A late corrupt partition must invalidate earlier tentative admissions from this collection.
        admissions.rollback(admissionStart); gaps.rollback(gapStart);
        for (const region of batch.regions) {
          const stats = report.regions.find(r => r.region === region)!;
          Object.assign(stats, emptyRegion(region, stats.publishedOffers), { state: "unverified" });
          stats.exclusions.native_archive_validation_failed = 1;
          gaps.append({ provider, region, reason: "native_archive_validation_failed" });
        }
      }
    }
    if (binding) {
      const activeDigest = await fileHash(input.catalog).catch(() => null);
      if (activeDigest !== binding.sha256) {
        catalogExclusion = "catalog_changed_during_reconciliation";
        admissions.rollback(emptyAdmissions);
        binding = null;
        for (const p of providers) for (const row of p.regions) {
          row.publishedOffers = null; row.matchedInventory = 0; row.matchedRates = 0; row.offeredAndPriced = 0;
          row.state = "unverified"; row.exclusions[catalogExclusion] = 1;
          gaps.append({ provider: p.provider, region: row.region, reason: catalogExclusion });
        }
      }
    }
    for (const p of providers) p.regions.sort((a, b) => a.region.localeCompare(b.region));
    const state = !binding || providers.every(p => p.regions.every(r => !r.matchedInventory)) ? "blocked"
      : providers.every(p => p.directoryRegions && !Object.keys(p.exclusions).length && p.regions.every(r => r.state === "verified")) ? "verified" : "partial";
    const report = { schemaVersion: 1, state, startedAt, assessedAt, maxAgeHours: input.maxAgeHours, catalog: binding, catalogExclusion, providers,
      priceBasis: "public_on_demand_by_platform", admissions: admissions.receipt(), exclusions: gaps.receipt() };
    const tmp = join(out, ".summary-" + randomUUID());
    await writeFile(tmp, JSON.stringify(report, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    await rename(tmp, join(out, "coverage.json"));
    return report;
  } finally { admissions.close(); gaps.close(); }
}
