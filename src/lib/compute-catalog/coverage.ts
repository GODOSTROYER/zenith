import type { ComputeCatalog, ComputeOffer, ComputeProvider, NormalizeComputeOptions, SourceEvidence } from "./types";

export interface RegionCoverage {
  provider: ComputeProvider;
  region: string;
  offers: number;
  priced: number;
  offered: number;
  offeredAndPriced: number;
  oldestPriceAt: string | null;
  newestPriceAt: string | null;
}
export type CatalogHeader = Omit<ComputeCatalog, "offers">;
export interface RefreshCoverage {
  version: string;
  generatedAt: string;
  regions: RegionCoverage[];
}

/** A hardware row counts once across its public per-VM rates, regardless of image or tenancy. */
export function hasNativeListPrice(offer: ComputeOffer): boolean {
  return offer.price !== null || Boolean(offer.platformRates?.length);
}

function emptyRegion(provider: ComputeProvider, region: string): RegionCoverage {
  return { provider, region, offers: 0, priced: 0, offered: 0, offeredAndPriced: 0, oldestPriceAt: null, newestPriceAt: null };
}

/** Metadata only. Rows may be discarded as soon as a native region is written. */
export class CoverageAccumulator {
  private readonly regions = new Map<string, RegionCoverage>();
  private readonly scopeWarnings = new Map<ComputeProvider, Set<string>>();
  private readonly warnings = new Set<string>();
  private readonly sources = new Map<string, number>();
  readonly evidence: SourceEvidence[] = [];
  constructor(private readonly options: NormalizeComputeOptions) {}

  sourceId(source: SourceEvidence): number {
    const key = JSON.stringify([source.kind, source.url, source.retrievedAt, source.sha256 ?? null]);
    const existing = this.sources.get(key);
    if (existing !== undefined) return existing;
    const next = this.evidence.length;
    if (next >= 100_000) throw new Error("Indexed catalog exceeds the source count limit.");
    this.evidence.push(source);
    this.sources.set(key, next);
    return next;
  }

  add(catalog: ComputeCatalog): void {
    for (const source of catalog.sources) this.sourceId(source);
    for (const warning of catalog.warnings) this.warnings.add(warning);
    for (const scope of catalog.coverage) {
      const warnings = this.scopeWarnings.get(scope.provider) ?? new Set<string>();
      for (const warning of scope.warnings) warnings.add(warning);
      this.scopeWarnings.set(scope.provider, warnings);
      for (const region of scope.regions) {
        const key = scope.provider + "/" + region;
        if (!this.regions.has(key)) this.regions.set(key, emptyRegion(scope.provider, region));
      }
    }
    for (const offer of catalog.offers) {
      const count = this.regions.get(offer.provider + "/" + offer.region);
      if (!count) throw new Error("A native offer has no matching regional coverage.");
      count.offers++;
      if (offer.offeringState === "offered") count.offered++;
      if (hasNativeListPrice(offer)) {
        count.priced++;
        if (offer.offeringState === "offered") count.offeredAndPriced++;
        const prices = (offer.platformRates ?? []).map(rate => rate.price);
        if (offer.price) prices.push(offer.price);
        for (const price of prices) {
          const at = new Date(price.source.retrievedAt).toISOString();
          if (!count.oldestPriceAt || at < count.oldestPriceAt) count.oldestPriceAt = at;
          if (!count.newestPriceAt || at > count.newestPriceAt) count.newestPriceAt = at;
        }
      }
    }
  }

  report(): RefreshCoverage {
    const regions = [...this.regions.values()].sort((a, b) => a.provider.localeCompare(b.provider) || a.region.localeCompare(b.region));
    return { version: this.options.version, generatedAt: this.options.generatedAt, regions };
  }

  header(): CatalogHeader {
    const { regions } = this.report();
    return {
      schemaVersion: 1, version: this.options.version, generatedAt: this.options.generatedAt,
      sources: this.evidence, warnings: [...this.warnings].sort(),
      coverage: [...this.scopeWarnings.keys()].sort().map(provider => {
        const entries = regions.filter(row => row.provider === provider);
        return { provider, regions: entries.map(row => row.region),
          offerCount: entries.reduce((n, row) => n + row.offers, 0), pricedOfferCount: entries.reduce((n, row) => n + row.priced, 0),
          scope: "imported_snapshots", warnings: [...this.scopeWarnings.get(provider)!].sort() };
      }),
    };
  }
}

export function catalogCoverage(catalog: ComputeCatalog): RefreshCoverage {
  const counts = new CoverageAccumulator(catalog);
  counts.add(catalog);
  return counts.report();
}
