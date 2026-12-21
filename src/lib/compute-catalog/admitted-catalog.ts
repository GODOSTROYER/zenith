import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { z } from "zod";
import { canonicalComputeAccount } from "./account-identity";
import { BASE_PLATFORM, PlatformSchema, samePlatform } from "./platform";
import { ComputeCatalogValidationError, loadComputeCatalog, MAX_COMPUTE_CATALOG_BYTES, MAX_INDEXED_BYTES, MAX_INDEXED_OFFERS, readBoundedJson } from "./store";
import type { ComputeCatalog, ComputeCatalogCoverage, ComputeOffer, ComputeProvider, SourceEvidence } from "./types";

const provider = z.enum(["aws", "gcp", "azure"]);
const label = z.string().min(1).max(256);
const time = z.string().datetime({ offset: true });
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const receiptSchema = z.object({
  schemaVersion: z.literal(1), state: z.enum(["partial", "verified"]), assessedAt: time, maxAgeHours: z.number().positive().max(720),
  catalog: z.object({ sha256: hash, version: label }),
  admissions: z.object({ file: z.literal("admissions.ndjson"), sha256: hash, rows: z.number().int().min(0).max(MAX_INDEXED_OFFERS) }),
  providers: z.array(z.object({ provider, accountId: label.nullable(), regions: z.array(z.object({
    region: label, state: z.enum(["unverified", "partial", "verified"]), matchedInventory: z.number().int().nonnegative(),
  })).max(1000) })).max(3),
});
const lineSchema = z.object({
  provider, region: label, id: label, inventoryValidUntil: time,
  platforms: z.array(PlatformSchema.extend({ validUntil: time })).max(16),
}).strict();
type Admission = z.infer<typeof lineSchema>;
type Targets = Partial<Record<ComputeProvider, string>>;
const invalid = (reason: string) => new ComputeCatalogValidationError([reason]);

export const productionComputeEvidenceRequired = (env: Readonly<Record<string, string | undefined>> = process.env) =>
  env.NODE_ENV === "production" || Boolean(env.ZENITH_COMPUTE_RECONCILIATION_DIR);

function fileIdentity(s: BigIntStats): string {
  return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join("/");
}

async function loadReceipt(catalogPath: string, reportPath: string, linesPath: string) {
  const report = receiptSchema.parse(await readBoundedJson(reportPath, 16 * 1024 * 1024));
  if (new Set(report.providers.map(p => p.provider)).size !== report.providers.length) throw invalid("Duplicate reconciliation provider.");
  const regionCounts = new Map<string, number>();
  for (const p of report.providers) for (const region of p.regions) {
    const key = p.provider + "/" + region.region;
    if (regionCounts.has(key)) throw invalid("Duplicate receipt location.");
    regionCounts.set(key, region.state === "unverified" || !p.accountId ? 0 : region.matchedInventory);
  }
  const handle = await open(catalogPath, "r");
  const digest = createHash("sha256");
  try {
    const info = await handle.stat();
    const max = catalogPath.endsWith(".sqlite") ? MAX_INDEXED_BYTES : MAX_COMPUTE_CATALOG_BYTES;
    if (!info.isFile() || info.size > max) throw invalid("Invalid reconciled catalog file.");
    for await (const chunk of handle.createReadStream({ autoClose: false })) digest.update(chunk);
  } finally { await handle.close(); }
  if (digest.digest("hex") !== report.catalog.sha256) throw invalid("Reconciliation covers a different catalog file.");
  const catalog = await loadComputeCatalog(catalogPath);
  if (catalog.version !== report.catalog.version) throw invalid("Reconciliation covers a different catalog version.");
  const admissions = new Map<string, Admission>();
  const lines = await open(linesPath, "r");
  const checksum = createHash("sha256");
  try {
    const info = await lines.stat();
    if (!info.isFile() || info.size > MAX_INDEXED_BYTES) throw invalid("Invalid reconciliation admissions file.");
    let tail = Buffer.alloc(0);
    for await (const raw of lines.createReadStream({ autoClose: false })) {
      const chunk = Buffer.from(raw as Buffer);
      checksum.update(chunk);
      const data = tail.length ? Buffer.concat([tail, chunk]) : chunk;
      let offset = 0, end: number;
      while ((end = data.indexOf(10, offset)) !== -1) {
        if (end === offset || end - offset > 8192) throw invalid("Invalid reconciliation admission line.");
        const row = lineSchema.parse(JSON.parse(data.toString("utf8", offset, end)));
        if (admissions.has(row.id) || admissions.size >= report.admissions.rows) throw invalid("Duplicate or excess reconciliation admission.");
        const key = row.provider + "/" + row.region, left = regionCounts.get(key);
        if (!left) throw invalid("Admission exceeds the confirmed regional inventory.");
        regionCounts.set(key, left - 1);
        admissions.set(row.id, row);
        offset = end + 1;
      }
      tail = Buffer.from(data.subarray(offset));
      if (tail.length > 8192) throw invalid("Oversized reconciliation admission.");
    }
    if (tail.length) throw invalid("Incomplete reconciliation admission line.");
  } finally { await lines.close(); }
  if ([...regionCounts.values()].some(left => left !== 0) || admissions.size !== report.admissions.rows || checksum.digest("hex") !== report.admissions.sha256) throw invalid("Reconciliation admission count or digest mismatch.");
  return { report, catalog, admissions };
}

type Verified = Awaited<ReturnType<typeof loadReceipt>>;
const cache = new Map<string, Promise<Verified>>();
async function verified(catalogPath: string, directory: string): Promise<Verified> {
  // Resolve one immutable receipt generation; a 'current' symlink may rotate during the request.
  const catalogParent = dirname(resolve(catalogPath));
  const sameGeneration = dirname(resolve(directory)) === catalogParent;
  const parent = sameGeneration ? await realpath(catalogParent) : undefined;
  const dir = await realpath(parent ? resolve(parent, basename(directory)) : directory);
  const file = parent ? resolve(parent, basename(catalogPath)) : await realpath(catalogPath);
  const files = [file, resolve(dir, "coverage.json"), resolve(dir, "admissions.ndjson")] as const;
  const identify = async () => (await Promise.all(files.map(f => stat(f, { bigint: true })))).map(fileIdentity).join("|");
  const identity = await identify();
  const key = JSON.stringify([files, identity]);
  const existing = cache.get(key);
  if (existing) return existing;
  const result = (async () => {
    const snapshot = await loadReceipt(...files);
    if (await identify() !== identity) throw invalid("Catalog or reconciliation changed during verification.");
    return snapshot;
  })();
  cache.set(key, result);
  if (cache.size > 2) cache.delete(cache.keys().next().value!);
  try { return await result; } catch (e) { cache.delete(key); throw e; }
}

/** The operator owns the read-only receipt mount. All public rates require a match
 * against an independently collected native offer under the same provider account. */
export async function loadAdmittedCatalog(catalogPath: string, directory: string | undefined, targets: Targets, now: number): Promise<ComputeCatalog> {
  if (!directory) throw invalid("Production recommendations require a reconciliation receipt directory.");
  let evidence: Verified;
  try { evidence = await verified(catalogPath, directory); }
  catch { throw invalid("The production catalog and its reconciliation receipt could not be validated together."); }
  const { report, catalog, admissions } = evidence;
  const age = now - Date.parse(report.assessedAt);
  if (!(age >= 0 && age < report.maxAgeHours * 3_600_000)) throw invalid("The account reconciliation receipt is stale or future-dated.");
  const allowed = new Set(report.providers.filter(p => p.accountId && canonicalComputeAccount(p.provider, p.accountId) && canonicalComputeAccount(p.provider, p.accountId) === canonicalComputeAccount(p.provider, targets[p.provider])).map(p => p.provider));
  const sources = new Map<string, SourceEvidence>();
  const offers: ComputeOffer[] = [];
  const coverage: ComputeCatalogCoverage[] = [];
  const warnings: string[] = [];
  const counts = new Map<ComputeProvider, { regions: Set<string>; rows: number; priced: number; excluded: number; excludedPrices: number }>();
  for (const p of provider.options) {
    if (allowed.has(p)) counts.set(p, { regions: new Set(), rows: 0, priced: 0, excluded: 0, excludedPrices: 0 });
    else warnings.push(p + ": no reconciliation for the verified target account. Offers excluded.");
  }
  function retain(source: SourceEvidence) {
    sources.set(JSON.stringify([source.kind, source.url, source.retrievedAt, source.sha256]), source);
  }
  for (const offer of catalog.offers) {
    const count = counts.get(offer.provider);
    if (!count) continue;
    const row = admissions.get(offer.id);
    if (!row || row.provider !== offer.provider || row.region !== offer.region || Date.parse(row.inventoryValidUntil) <= now) {
      count.excluded++;
      continue;
    }
    const valid = row.platforms.filter(p => Date.parse(p.validUntil) > now);
    const price = valid.some(p => samePlatform(p, BASE_PLATFORM)) ? offer.price : null;
    const platformRates = offer.platformRates?.filter(r => valid.some(p => samePlatform(p, r.platform)));
    count.excludedPrices += Number(Boolean(offer.price && !price)) + (offer.platformRates?.length ?? 0) - (platformRates?.length ?? 0);
    offers.push({ ...offer, price, platformRates });
    count.rows++;
    count.regions.add(offer.region);
    if (price || platformRates?.length) count.priced++;
    retain(offer.specSource);
    if (offer.offeringSource) retain(offer.offeringSource);
    if (price) retain(price.source);
    for (const r of platformRates ?? []) retain(r.price.source);
  }
  for (const [p, count] of counts) {
    const notes = [count.excluded + " catalog offers and " + count.excludedPrices + " public rates excluded by account reconciliation."];
    coverage.push({ provider: p, regions: [...count.regions].sort(), offerCount: count.rows, pricedOfferCount: count.priced, scope: "imported_snapshots", warnings: notes });
    warnings.push(p + ": " + notes[0]);
  }
  warnings.push("Independently reconciled at " + report.assessedAt + ". Regional gaps and price exclusions are recorded in the operator coverage report.");
  return { schemaVersion: 1, version: catalog.version, generatedAt: catalog.generatedAt, offers, sources: [...sources.values()], coverage, warnings };
}
