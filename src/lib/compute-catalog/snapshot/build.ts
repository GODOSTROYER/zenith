/**
 * Dated public list-price snapshots: a fresh install's fallback compute catalog.
 *
 * Each `snapshot/<date>/<provider>.json` file was fetched from the provider's
 * public pricing pages or public unauthenticated price APIs on `capturedOn`,
 * with every source URL, fetch time and body sha256 recorded, plus spot
 * checks against an independent fetch. The builder validates the files
 * strictly and turns them into an ordinary `ComputeCatalog` whose source
 * kinds are `<provider>_price_snapshot`, so every downstream consumer can tell
 * snapshot evidence from live native evidence.
 *
 * A snapshot is NOT a live quote: it never proves current prices, account
 * eligibility, quota or capacity. The recommender labels every snapshot offer
 * (see recommend.ts `priceBasis`).
 */
import { z } from "zod";
import { parseComputeCatalog } from "../store";
import type { ComputeCatalog, ComputeCatalogCoverage, ComputeEgress, ComputeOffer, ComputeProvider, ComputeSnapshotKind, SourceEvidence } from "../types";

const Usd = z.string().regex(/^(?:0|[1-9]\d{0,8})(?:\.\d{1,12})?$/);
const Timestamp = z.string().datetime({ offset: true });
const Slug = z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._@:+/-]*$/);
const Continent = z.enum(["north_america", "south_america", "europe", "asia", "oceania", "africa", "middle_east"]);

const RawEgress = z.object({
  includedGiBPerMonth: z.number().finite().nonnegative().nullable(),
  overageUsdPerGiB: Usd,
  publishedRate: Usd,
  publishedUnit: z.enum(["GB", "GiB", "TB", "TiB"]),
  pooled: z.boolean(),
  notes: z.string().max(2000).optional(),
  sourceId: z.string().min(1).max(64).optional(),
}).strict();

const RawSnapshot = z.object({
  schemaVersion: z.literal(1),
  provider: z.enum(["aws", "gcp", "azure", "digitalocean", "hetzner", "fly"]),
  capturedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  retrievedAt: Timestamp,
  currency: z.literal("USD"),
  sources: z.array(z.object({
    id: z.string().min(1).max(64),
    url: z.string().url().max(4096),
    retrievedAt: Timestamp,
    sha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    description: z.string().max(2000),
  }).strict()).min(1).max(500),
  fx: z.object({ from: z.string().length(3), to: z.literal("USD"), rate: Usd, sourceUrl: z.string().url(), date: z.string() }).strict().nullable(),
  egress: RawEgress.nullable(),
  regions: z.array(z.object({
    id: Slug, name: z.string().min(1).max(200), country: z.string().length(2), continent: Continent,
    lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180),
  }).strict()).min(1).max(500),
  offers: z.array(z.object({
    instanceType: Slug,
    vcpus: z.number().positive().max(100_000),
    memoryMiB: z.number().int().positive(),
    architecture: z.enum(["x86_64", "arm64"]),
    cpuMode: z.enum(["shared", "sustained", "burstable"]),
    gpus: z.number().int().nonnegative(),
    disk: z.object({ includedGiB: z.number().nonnegative(), type: z.enum(["local_ssd", "network_ssd", "none"]) }).strict().nullable(),
    egress: RawEgress.nullable(),
    prices: z.record(Slug, z.object({ hourlyUsd: Usd, monthlyUsd: Usd.nullable() }).strict()),
    priceBasis: z.enum(["published_hourly", "published_monthly_cap", "derived_from_monthly", "derived_from_per_second", "derived_from_components"]),
    sourceId: z.string().min(1).max(64),
    nativeSku: z.string().min(1).max(256).optional(),
  }).strict()).min(1).max(5000),
  spotChecks: z.array(z.object({
    item: z.string().max(500), snapshotValue: z.string().max(200), officialValue: z.string().max(200),
    url: z.string().url(), checkedAt: Timestamp, verdict: z.enum(["MATCH", "MISMATCH"]), notes: z.string().max(2000).optional(),
  }).strict()).max(500),
  notes: z.array(z.string().max(4000)).max(100),
}).strict();
export type RawPriceSnapshot = z.infer<typeof RawSnapshot>;

export interface SnapshotRegion {
  provider: ComputeProvider;
  id: string;
  name: string;
  country: string;
  continent: z.infer<typeof Continent>;
  lat: number;
  lon: number;
}

export interface PriceSnapshotInfo {
  kind: "public_price_snapshot";
  /** Calendar date the prices were captured. Older snapshots stay labelled, not hidden. */
  capturedOn: string;
  providers: ComputeProvider[];
  spotChecks: { provider: ComputeProvider; checked: number; matched: number }[];
}

export class PriceSnapshotError extends Error {
  constructor(readonly issues: string[]) {
    super(`Invalid public price snapshot: ${issues.slice(0, 5).join("; ")}`);
    this.name = "PriceSnapshotError";
  }
}

export function parseRawPriceSnapshot(input: unknown): RawPriceSnapshot {
  const result = RawSnapshot.safeParse(input);
  if (!result.success) throw new PriceSnapshotError(result.error.issues.map(i => `${i.path.join(".")}: ${i.message}`));
  const raw = result.data;
  const issues: string[] = [];
  const sourceIds = new Set(raw.sources.map(s => s.id));
  const regionIds = new Set(raw.regions.map(r => r.id));
  if (sourceIds.size !== raw.sources.length) issues.push("Duplicate source id.");
  if (regionIds.size !== raw.regions.length) issues.push("Duplicate region id.");
  for (const source of raw.sources) {
    const url = new URL(source.url);
    if (url.protocol !== "https:" || url.username || url.password || url.hash) issues.push(`Source ${source.id} must be a credential-free HTTPS URL.`);
  }
  for (const egress of [raw.egress, ...raw.offers.map(o => o.egress)]) {
    if (egress?.sourceId && !sourceIds.has(egress.sourceId)) issues.push(`Egress references unknown source ${egress.sourceId}.`);
  }
  const types = new Set<string>();
  for (const offer of raw.offers) {
    if (types.has(offer.instanceType)) issues.push(`Duplicate instance type ${offer.instanceType}.`);
    types.add(offer.instanceType);
    if (!sourceIds.has(offer.sourceId)) issues.push(`${offer.instanceType} references unknown source ${offer.sourceId}.`);
    const regions = Object.keys(offer.prices);
    if (regions.length === 0) issues.push(`${offer.instanceType} has no regional price.`);
    for (const region of regions) if (!regionIds.has(region)) issues.push(`${offer.instanceType} is priced in unknown region ${region}.`);
  }
  if (issues.length) throw new PriceSnapshotError(issues);
  return raw;
}

const snapshotKind = (provider: ComputeProvider) => `${provider}_price_snapshot` as ComputeSnapshotKind;

function egressOf(raw: z.infer<typeof RawEgress> | null): ComputeEgress | undefined {
  if (!raw) return undefined;
  return {
    includedGiBPerMonth: raw.includedGiBPerMonth, overageUsdPerGiB: raw.overageUsdPerGiB,
    publishedRate: raw.publishedRate, publishedUnit: raw.publishedUnit, pooled: raw.pooled,
  };
}

/** Build one validated catalog from several providers' snapshot files of the same capture. */
export function buildSnapshotCatalog(inputs: readonly unknown[]): { catalog: ComputeCatalog; regions: SnapshotRegion[]; info: PriceSnapshotInfo } {
  const raws = inputs.map(parseRawPriceSnapshot);
  if (raws.length === 0) throw new PriceSnapshotError(["No snapshot files."]);
  const providers = raws.map(r => r.provider);
  if (new Set(providers).size !== providers.length) throw new PriceSnapshotError(["Duplicate provider snapshot."]);
  const capturedOn = [...new Set(raws.map(r => r.capturedOn))].sort();
  const sources: SourceEvidence[] = [];
  const offers: ComputeOffer[] = [];
  const coverage: ComputeCatalogCoverage[] = [];
  const regions: SnapshotRegion[] = [];
  let generatedAt = 0;
  for (const raw of [...raws].sort((a, b) => a.provider.localeCompare(b.provider))) {
    const evidence = new Map<string, SourceEvidence>();
    for (const source of raw.sources) {
      const entry: SourceEvidence = { kind: snapshotKind(raw.provider), url: source.url, retrievedAt: new Date(source.retrievedAt).toISOString(), ...(source.sha256 ? { sha256: source.sha256 } : {}) };
      evidence.set(source.id, entry);
      sources.push(entry);
      generatedAt = Math.max(generatedAt, Date.parse(entry.retrievedAt));
    }
    generatedAt = Math.max(generatedAt, Date.parse(raw.retrievedAt));
    const label = `Public list-price snapshot captured ${raw.capturedOn}; not a live quote. Taxes, discounts and account-specific rates are excluded.`;
    const fxWarning = raw.fx ? [`Converted from ${raw.fx.from} at ${raw.fx.rate} USD per ${raw.fx.from} (${raw.fx.date}); the provider bills in ${raw.fx.from}.`] : [];
    const providerOffers: ComputeOffer[] = [];
    for (const offer of raw.offers) {
      const source = evidence.get(offer.sourceId)!;
      for (const [region, price] of Object.entries(offer.prices).sort(([a], [b]) => a.localeCompare(b))) {
        const egress = egressOf(offer.egress ?? raw.egress);
        providerOffers.push({
          id: `${raw.provider}:${region}:${offer.instanceType}`,
          provider: raw.provider, region, instanceType: offer.instanceType,
          vcpus: offer.vcpus, memoryMiB: offer.memoryMiB, hardware: { gpus: offer.gpus },
          architecture: offer.architecture, cpuMode: offer.cpuMode,
          operatingSystem: "linux", tenancy: "shared", purchaseModel: "on_demand",
          price: { hourlyUsd: price.hourlyUsd, ...(price.monthlyUsd ? { monthlyUsd: price.monthlyUsd } : {}), source, ...(offer.nativeSku ? { nativeSku: offer.nativeSku } : {}) },
          specSource: source,
          offeringState: "offered",
          ...(offer.disk ? { disk: { includedGiB: offer.disk.includedGiB, type: offer.disk.type } } : {}),
          ...(egress ? { egress } : {}),
          warnings: [label, ...fxWarning, ...(offer.priceBasis.startsWith("derived") ? [`Hourly rate ${offer.priceBasis.replaceAll("_", " ")} published prices.`] : [])],
        });
      }
    }
    offers.push(...providerOffers);
    const regionIds = [...new Set(providerOffers.map(o => o.region))].sort();
    coverage.push({
      provider: raw.provider, regions: regionIds, offerCount: providerOffers.length, pricedOfferCount: providerOffers.length,
      scope: "imported_snapshots", warnings: [label, ...raw.notes.slice(0, 20)],
    });
    for (const region of raw.regions) regions.push({ provider: raw.provider, ...region });
  }
  const catalog = parseComputeCatalog({
    schemaVersion: 1,
    version: `public-snapshot-${capturedOn.at(-1)}`,
    generatedAt: new Date(generatedAt).toISOString(),
    sources, coverage, offers,
    warnings: [`This catalog is a dated public list-price snapshot (${capturedOn.join(", ")}), bundled so a fresh install works without operator credentials. Refresh a live catalog with compute:catalog for current prices.`],
  });
  return {
    catalog, regions,
    info: {
      kind: "public_price_snapshot", capturedOn: capturedOn.at(-1)!, providers: [...providers].sort(),
      spotChecks: raws.map(r => ({ provider: r.provider, checked: r.spotChecks.length, matched: r.spotChecks.filter(c => c.verdict === "MATCH").length })),
    },
  };
}
