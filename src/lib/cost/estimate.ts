/**
 * Environment-aware cost estimates.
 *
 * One function prices a manifest for one provider and region, from the dated
 * placement catalog (`src/lib/placement/catalog/*.json`). Every surface that
 * shows a dollar figure for an environment (the deploy plan, the review
 * dialog, the cost card, the post-deploy running-cost view) calls this, so the
 * numbers agree.
 *
 * The flat table in `./pricing.ts` is used only as a LABELLED fallback: when
 * the provider or region is not in the catalog, when the manifest cannot be
 * expanded, or for a node kind the catalog does not price. The result always
 * says which basis it used and why.
 *
 * Sandbox and LocalStack bill nothing. They are priced as their AWS
 * equivalent and marked `simulated`, so the UI can show the figure next to a
 * "Simulated: not billed" chip instead of an unexplained $0 or an unlabelled
 * AWS number.
 *
 * Pure apart from reading the bundled catalog: no network, no clock.
 */
import type { AnyManifest, Environment, Manifest } from "@/lib/domain/types";
import { v1View } from "@/lib/resources/upgrade";
import { expandManifest } from "@/lib/resources/expand";
import type { ProviderKey, ResourceGraph, ResourceNode } from "@/lib/resources/types";
import { estimateGraphCost, CostInputError, UNPRICED_KINDS, toPriceBook } from "@/lib/placement/cost";
import { catalogSnapshotAt, loadDefaultCatalog, MissingPriceError } from "@/lib/placement/pricebook";
import type { PriceCatalog } from "@/lib/placement/types";
import { nodeMonthlyCostUsd } from "./pricing";

export type CostBasis = "catalog" | "flat_fallback";

/** Where an environment is priced. `simulated` = nothing is billed. */
export interface CostTarget {
  provider: string;
  region: string;
  /** true for sandbox and LocalStack: the figure is what it WOULD cost, not a bill */
  simulated: boolean;
  /** what actually executes deploys, for labels ("Sandbox", "LocalStack", "aws") */
  executesOn?: string;
}

export interface ManifestCostEstimate {
  kind: "estimate";
  /** USD per month, rounded to cents */
  totalUsd: number;
  /** per manifest node id (services, resources, routes), USD per month */
  perNode: Record<string, number>;
  /** costs not attributable to one node: network, NAT, load balancer, egress */
  sharedUsd: number;
  basis: CostBasis;
  /** provider/region that were actually priced (may differ from the target; see `approximation`) */
  pricedProvider: string;
  pricedRegion: string;
  target: CostTarget;
  simulated: boolean;
  catalogVersion?: string;
  /** date the catalog prices were retrieved (YYYY-MM-DD) */
  priceDate?: string;
  /** why the flat table was used, when it was */
  fallbackReason?: string;
  /** node ids priced from the flat table inside a catalog estimate (kinds the catalog does not price) */
  flatNodes: string[];
  /** a plain-language note when the priced region/provider is a stand-in for the target */
  approximation?: string;
  /** one-line label for the UI */
  label: string;
}

const SIMULATED = new Set(["sandbox", "localstack"]);
/** Providers whose deploys are simulated are priced as this provider. */
const SIMULATED_EQUIVALENT = "aws";
const DEFAULT_REGION: Record<string, string> = { aws: "us-east-1", gcp: "us-central1", azure: "eastus", oci: "us-ashburn-1", zenith: "us-east" };

/** Display names, kept local so this module stays usable from any layer. */
const PROVIDER_NAMES: Record<string, string> = {
  aws: "AWS", gcp: "Google Cloud", azure: "Azure", oci: "Oracle Cloud", zenith: "Zenith-hosted",
  sandbox: "Sandbox", localstack: "LocalStack", kubernetes: "Kubernetes",
  digitalocean: "DigitalOcean", hetzner: "Hetzner", fly: "Fly.io",
};
export const providerName = (p: string): string => PROVIDER_NAMES[p] ?? p;

/**
 * The provider/region an environment is priced against: the chosen target
 * when there is one, else its connection. `connectionProvider` decides
 * whether anything is billed.
 */
export function costTargetFor(env: Pick<Environment, "region" | "target">, connectionProvider: string | undefined, connectionRegion?: string): CostTarget {
  const executesOn = connectionProvider ?? "sandbox";
  const simulated = SIMULATED.has(executesOn);
  if (env.target) return { provider: env.target.provider, region: env.target.region, simulated, executesOn };
  return { provider: executesOn, region: connectionRegion ?? env.region, simulated, executesOn };
}

interface Resolved { provider: string; region: string; approximation?: string; unsupported?: string }

function resolve(target: CostTarget, catalog: PriceCatalog): Resolved {
  const book = toPriceBook(catalog);
  let provider = target.provider;
  let note: string | undefined;
  if (SIMULATED.has(provider)) {
    note = `${providerName(provider)} runs nothing billable; shown as the ${providerName(SIMULATED_EQUIVALENT)} equivalent.`;
    provider = SIMULATED_EQUIVALENT;
  }
  if (!book.providers().includes(provider)) return { provider, region: target.region, unsupported: `The price catalog has no ${providerName(provider)} prices.` };
  const regions = book.regions(provider);
  if (regions.includes(target.region)) return { provider, region: target.region, approximation: note };
  const fallback = DEFAULT_REGION[provider] && regions.includes(DEFAULT_REGION[provider]) ? DEFAULT_REGION[provider] : [...regions].sort()[0];
  if (!fallback) return { provider, region: target.region, unsupported: `The price catalog has no ${providerName(provider)} regions.` };
  const where = SIMULATED.has(target.provider) ? "" : ` (${target.region} is not in the catalog)`;
  return { provider, region: fallback, approximation: [note, `Priced at ${providerName(provider)} ${fallback}${where}.`].filter(Boolean).join(" ") };
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

function flatEstimate(m: Manifest, target: CostTarget, reason: string): ManifestCostEstimate {
  const perNode: Record<string, number> = {};
  for (const n of [...m.services, ...m.resources, ...m.routes]) perNode[n.id] = round2(nodeMonthlyCostUsd(m, n.id));
  const totalUsd = round2(Object.values(perNode).reduce((a, b) => a + b, 0));
  return {
    kind: "estimate", totalUsd, perNode, sharedUsd: 0, basis: "flat_fallback",
    pricedProvider: target.provider, pricedRegion: target.region, target, simulated: target.simulated,
    fallbackReason: reason, flatNodes: Object.keys(perNode),
    label: `Rough flat-rate estimate (not provider-specific): ${reason}`,
  };
}

/** Nodes the catalog engine refuses to price; they are carried by the flat table instead. */
function isUnpricedNode(n: ResourceNode): boolean {
  return (n.ownership ?? "managed") === "managed" && n.kind in UNPRICED_KINDS;
}

/**
 * Price `manifest` for `target`. Never throws for a pricing gap: it falls back
 * to the flat table and says so.
 */
export function estimateManifestCost(manifest: AnyManifest, target: CostTarget, options: { catalog?: PriceCatalog; envName?: string; envClass?: "sandbox" | "staging" | "production" } = {}): ManifestCostEstimate {
  const v1 = v1View(manifest);
  const catalog = options.catalog ?? loadDefaultCatalog();
  const where = resolve(target, catalog);
  if (where.unsupported) return flatEstimate(v1, target, where.unsupported);
  if (!v1.services.length && !v1.resources.length && !v1.routes.length) {
    return {
      kind: "estimate", totalUsd: 0, perNode: {}, sharedUsd: 0, basis: "catalog",
      pricedProvider: where.provider, pricedRegion: where.region, target, simulated: target.simulated,
      catalogVersion: catalog.version, priceDate: catalogSnapshotAt(catalog).slice(0, 10), flatNodes: [],
      label: "Nothing to run yet.",
    };
  }

  // The whole environment is priced in one provider/region, so per-node pins
  // and placement regions from an earlier staging must not expand into extra
  // sites (that duplicated networking: $280 instead of $244 for one system).
  const unpinned: AnyManifest = manifest.version === 2
    ? { ...manifest, nodePlacement: {}, ...(manifest.placement ? { placement: { ...manifest.placement, provider: where.provider as never, regions: [where.region] } } : {}) }
    : manifest;
  let graph: ResourceGraph;
  try {
    graph = expandManifest(unpinned, {
      id: "cost-estimate", name: options.envName ?? "estimate", class: options.envClass ?? "staging",
      provider: where.provider as ProviderKey, region: where.region, baseDomain: "estimate.zenith.app",
    });
  } catch {
    return flatEstimate(v1, target, "this manifest could not be expanded for the price catalog.");
  }
  // Price every node in the resolved provider/region: an estimate for one
  // target must not mix in a baseline provider from the manifest.
  const nodes = graph.nodes.map((n) => ({ ...n, provider: where.provider as ProviderKey, region: where.region }));
  const unpriced = nodes.filter(isUnpricedNode);
  const priced = nodes.filter((n) => !isUnpricedNode(n));

  let estimate;
  try {
    estimate = estimateGraphCost({ nodes: priced, edges: [] }, { catalog });
  } catch (error) {
    if (error instanceof MissingPriceError || error instanceof CostInputError) {
      return flatEstimate(v1, target, `the catalog cannot price this manifest on ${providerName(where.provider)} ${where.region}.`);
    }
    throw error;
  }

  const byAddress = new Map(nodes.map((n) => [n.address, n]));
  const v1Ids = new Set([...v1.services, ...v1.resources, ...v1.routes].map((n) => n.id));
  const perNode: Record<string, number> = {};
  for (const id of v1Ids) perNode[id] = 0;
  let shared = 0;
  for (const line of estimate.lines) {
    const node = line.address ? byAddress.get(line.address) : undefined;
    const owners = (node?.origin ?? []).filter((o) => v1Ids.has(o));
    if (owners.length === 1) perNode[owners[0]] += line.monthlyUsd;
    else shared += line.monthlyUsd;
  }
  const flatNodes: string[] = [];
  let flatUsd = 0;
  for (const n of unpriced) {
    for (const o of n.origin.filter((x) => v1Ids.has(x))) {
      if (flatNodes.includes(o)) continue;
      flatNodes.push(o);
      const usd = nodeMonthlyCostUsd(v1, o);
      perNode[o] += usd;
      flatUsd += usd;
    }
  }
  // A managed service or resource the catalog produced no line for (e.g. an
  // email sender) is not free: carry it on the flat table and say so. Routes
  // are covered by shared networking (load balancer, TLS, DNS).
  for (const n of [...v1.services, ...v1.resources]) {
    if (perNode[n.id] !== 0 || flatNodes.includes(n.id)) continue;
    const usd = nodeMonthlyCostUsd(v1, n.id);
    if (usd <= 0) continue;
    flatNodes.push(n.id);
    perNode[n.id] = usd;
    flatUsd += usd;
  }
  for (const k of Object.keys(perNode)) perNode[k] = round2(perNode[k]);
  const sharedUsd = round2(shared);
  // The total is the catalog engine's own total (the figure placement shows
  // for the same graph) plus flat-table items; rows are rounded for display.
  const totalUsd = round2(estimate.monthlyUsd + flatUsd);
  const priceDate = catalogSnapshotAt(catalog).slice(0, 10);
  const label = [
    `${providerName(where.provider)} ${where.region} list prices, catalog ${catalog.version} (prices as of ${priceDate}).`,
    where.approximation,
    flatNodes.length ? `${flatNodes.length} item(s) the catalog does not price use the flat-rate table.` : undefined,
  ].filter(Boolean).join(" ");
  return {
    kind: "estimate", totalUsd, perNode, sharedUsd, basis: "catalog",
    pricedProvider: where.provider, pricedRegion: where.region, target, simulated: target.simulated,
    catalogVersion: catalog.version, priceDate, flatNodes, approximation: where.approximation, label,
  };
}

/** A pricer bound to one target, in the shape `diffManifests` accepts. */
export interface ManifestPricer {
  nodeUsd(m: AnyManifest, nodeId: string): number;
  sharedUsd(m: AnyManifest): number;
  totalUsd(m: AnyManifest): number;
  describe(m: AnyManifest): ManifestCostEstimate;
}

export function pricerFor(target: CostTarget, options: { catalog?: PriceCatalog; envName?: string; envClass?: "sandbox" | "staging" | "production" } = {}): ManifestPricer {
  const cache = new WeakMap<object, ManifestCostEstimate>();
  const describe = (m: AnyManifest): ManifestCostEstimate => {
    let hit = cache.get(m);
    if (!hit) { hit = estimateManifestCost(m, target, options); cache.set(m, hit); }
    return hit;
  };
  return {
    nodeUsd: (m, nodeId) => describe(m).perNode[nodeId] ?? 0,
    sharedUsd: (m) => describe(m).sharedUsd,
    totalUsd: (m) => describe(m).totalUsd,
    describe,
  };
}

/** The `diffManifests` pricer for one target, with provenance for the plan. */
export function changesetPricerFor(target: CostTarget, options: { catalog?: PriceCatalog; envName?: string; envClass?: "sandbox" | "staging" | "production" } = {}) {
  const p = pricerFor(target, options);
  return {
    ...p,
    perNode: (m: AnyManifest) => p.describe(m).perNode,
    provenance: (m: AnyManifest) => {
      const e = p.describe(m);
      return {
        basis: e.basis, provider: e.pricedProvider, region: e.pricedRegion, simulated: e.simulated, label: e.label,
        ...(e.catalogVersion ? { catalogVersion: e.catalogVersion } : {}), ...(e.priceDate ? { priceDate: e.priceDate } : {}),
      };
    },
  };
}
