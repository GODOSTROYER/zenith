/**
 * The bundled public list-price snapshot (see README.md in this directory)
 * and how it combines with an operator's live catalog.
 */
import aws from "./2026-12-09/aws.json";
import azure from "./2026-12-09/azure.json";
import digitalocean from "./2026-12-09/digitalocean.json";
import fly from "./2026-12-09/fly.json";
import gcp from "./2026-12-09/gcp.json";
import hetzner from "./2026-12-09/hetzner.json";
import { parseComputeCatalog } from "../store";
import type { ComputeCatalog, ComputeProvider } from "../types";
import { buildSnapshotCatalog, type PriceSnapshotInfo, type SnapshotRegion } from "./build";

export const BUNDLED_SNAPSHOT_DATE = "2026-12-09";

let bundled: ReturnType<typeof buildSnapshotCatalog> | undefined;
/** Validated once per process; the files are immutable build inputs. */
export function bundledPriceSnapshot(): ReturnType<typeof buildSnapshotCatalog> {
  bundled ??= buildSnapshotCatalog([aws, azure, digitalocean, fly, gcp, hetzner]);
  return bundled;
}

export type CatalogSource = "live_catalog" | "public_price_snapshot" | "live_catalog_with_snapshot_providers";
export interface ResolvedCatalog {
  catalog: ComputeCatalog;
  source: CatalogSource;
  snapshot?: PriceSnapshotInfo;
  /** Providers whose offers come from the snapshot. */
  snapshotProviders: ComputeProvider[];
  regions: SnapshotRegion[];
}

/**
 * Live catalog present: keep it authoritative for the providers it covers and
 * add snapshot offers only for providers it does not cover (the live collector
 * has no DigitalOcean/Hetzner/Fly adapter). No live catalog: the snapshot alone.
 */
export function withSnapshot(live: ComputeCatalog | undefined): ResolvedCatalog {
  const snap = bundledPriceSnapshot();
  if (!live) {
    return { catalog: snap.catalog, source: "public_price_snapshot", snapshot: snap.info, snapshotProviders: snap.info.providers, regions: snap.regions };
  }
  const covered = new Set<string>(live.coverage.map(c => c.provider));
  const extra = snap.info.providers.filter(p => !covered.has(p));
  if (extra.length === 0) return { catalog: live, source: "live_catalog", snapshotProviders: [], regions: snap.regions };
  const keep = new Set<string>(extra);
  const offers = snap.catalog.offers.filter(o => keep.has(o.provider));
  const kinds = new Set(extra.map(p => `${p}_price_snapshot`));
  const catalog = parseComputeCatalog(JSON.parse(JSON.stringify({
    ...live,
    version: `${live.version}+${snap.catalog.version}`,
    generatedAt: new Date(Math.max(Date.parse(live.generatedAt), Date.parse(snap.catalog.generatedAt))).toISOString(),
    sources: [...live.sources, ...snap.catalog.sources.filter(s => kinds.has(s.kind))],
    coverage: [...live.coverage, ...snap.catalog.coverage.filter(c => keep.has(c.provider))],
    offers: [...live.offers, ...offers],
    warnings: [...live.warnings, ...snap.catalog.warnings],
  })));
  return { catalog, source: "live_catalog_with_snapshot_providers", snapshot: snap.info, snapshotProviders: extra, regions: snap.regions };
}

const EU_COUNTRIES = new Set(["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE"]);
const EEA_EXTRA = new Set(["IS", "LI", "NO"]);

/** Residency tokens for a snapshot region, matching placement/latency.ts conventions. */
export function snapshotResidencyTags(region: Pick<SnapshotRegion, "country" | "continent">): string[] {
  const country = region.country.toUpperCase();
  const tags = [country.toLowerCase(), region.continent.replace("_", " ")];
  if (EU_COUNTRIES.has(country)) tags.push("eu", "eea", "european union", "european economic area");
  else if (EEA_EXTRA.has(country)) tags.push("eea", "european economic area");
  if (country === "US") tags.push("usa", "united states", "united states of america");
  if (country === "GB") tags.push("uk", "united kingdom");
  if (country === "IN") tags.push("india");
  if (country === "SG") tags.push("singapore");
  return tags;
}
