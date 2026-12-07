import { accountProjectionEnd, coversAccountProjection } from "./account-prices";
import { BASE_PLATFORM, samePlatform } from "./platform";
import { isCurrentRate, type PriceBook } from "./price-book";
import { planGcpCustomTargets, recordGcpCustomSeries, type GcpCustomAvailability, type GcpCustomSeries } from "./gcp-custom-shapes";
import type { ComputeRecommendationRequest, ComputeRecommendationContext } from "./recommend";
import type { ComputeCatalog } from "./types";

export interface CustomShapeTarget { project: string; zone: string; instanceType: string }
export interface CustomShapeDiscovery {
  state: "planned" | "queued" | "queue_unconfigured" | "queue_full" | "queue_unavailable";
  strategy: "published_price_book_and_cpu_memory_frontier";
  /** A false truncation flag only means the response fit its target limits. */
  targets: CustomShapeTarget[];
  observed: CustomShapeTarget[];
  truncated: boolean;
  accepted?: number;
}
const MAX_PROPOSALS = 64;

type Area = { available: GcpCustomAvailability; observed: Set<string> };
type CpuMemoryBounds = { vcpus: { min: number; max?: number }; memoryMiB: { min: number; max?: number } };

type BookOption = PriceBook["options"][number];
type ShapeHint = Pick<BookOption, "provider" | "region" | "zone" | "instanceType" | "platform" | "model" | "effectiveAt" | "retrievedAt" | "expiresAt"> & {
  months?: number; components?: { effectiveAt: string; retrievedAt: string; expiresAt: string }[];
  targetProject?: string; existingAccountTerm?: boolean;
};
function* shapeHints(context: ComputeRecommendationContext, horizon: number): Generator<ShapeHint> {
  const gcp = context.accountPricing?.gcp;
  if (gcp && "rates" in gcp) {
    for (const rates of gcp.rates.values()) for (const rate of rates) {
      if (!coversAccountProjection(rate, horizon)) continue;
      const held = rate.kind === "committed_use" || rate.kind === "reservation";
      yield { ...rate, provider: "gcp", model: held ? "commitment" : "private", existingAccountTerm: true, targetProject: gcp.accountId };
    }
  }
  for (const row of context.priceBook?.options ?? []) {
    if (row.provider === "gcp") yield { ...row, targetProject: row.accountEvidence?.accountId };
  }
}

// Negotiated or Spot rates can favor a larger custom size. Start with exact
// names independently present in the trusted book, even off the public-price frontier.
function addBookTargets(
  result: CustomShapeDiscovery, areas: Map<string, Area>, options: Iterable<ShapeHint>,
  request: ComputeRecommendationRequest, workload: CpuMemoryBounds, now: number, seen: Set<string>,
) {
  const pricing = request.pricing;
  const models = pricing?.providerModels?.gcp ?? pricing?.models ?? ["on_demand"];
  const platforms = pricing?.platforms ?? [BASE_PLATFORM];
  const zones = new Map<string, { project: string; zone: string; area: Area }[]>();
  for (const [project, area] of areas) for (const zone of area.available.keys()) {
    const region = zone.slice(0, -2);
    const list = zones.get(region) ?? [];
    list.push({ project, zone, area });
    zones.set(region, list);
  }
  for (const row of options) {
    if (row.provider !== "gcp" || (!models.includes(row.model) && !(row.existingAccountTerm && models.includes("on_demand"))) || !platforms.some(p => samePlatform(p, row.platform ?? BASE_PLATFORM))) continue;
    if (row.months !== undefined && row.months > (pricing?.maxCommitmentMonths ?? 0)) continue;
    if (!isCurrentRate(row, now, request.maxPriceAgeHours) || (row.model === "on_demand" &&
        row.components && !row.components.every(part => isCurrentRate(part, now, request.maxPriceAgeHours)))) continue;
    const match = /^(?:([a-z]\d[a-z]?)-)?custom-([1-9]\d*)-([1-9]\d*)(?:-ext)?$/.exec(row.instanceType);
    if (!match) continue;
    const cpu = Number(match[2]), ram = Number(match[3]);
    if (cpu < workload.vcpus.min || cpu > (workload.vcpus.max ?? Infinity) || ram < workload.memoryMiB.min || ram > (workload.memoryMiB.max ?? Infinity)) continue;
    for (const { project, zone, area } of zones.get(row.region) ?? []) {
      if ((row.targetProject && project !== row.targetProject) || (row.zone && row.zone !== zone)) continue;
      if (!area.available.get(zone)!.has((match[1] ?? "n1") as GcpCustomSeries)) continue;
      const name = zone + "/" + row.instanceType;
      const key = project + "/" + name;
      if (seen.has(key)) continue;
      const list = area.observed.has(name) ? result.observed : result.targets;
      if (list.length >= MAX_PROPOSALS) { result.truncated = true; continue; }
      seen.add(key);
      list.push({ project, zone, instanceType: row.instanceType });
    }
  }
}

function projectOf(url: string): string | undefined {
  try {
    const u = new URL(url);
    if (u.origin !== "https://compute.googleapis.com") return undefined;
    return /^\/compute\/v1\/projects\/([a-z0-9][a-z0-9-]{1,127})\/(?:aggregated|zones\/[^/]+)\/machineTypes(?:\/[^/]+)?\/?$/.exec(u.pathname)?.[1];
  } catch { return undefined; }
}

/** Plans contain lookup targets only. The ranker sees them only after native verification and publication. */
export function planCustomDiscovery(catalog: ComputeCatalog, request: ComputeRecommendationRequest, context: ComputeRecommendationContext): CustomShapeDiscovery {
  const result: CustomShapeDiscovery = { state: "planned", strategy: "published_price_book_and_cpu_memory_frontier", targets: [], observed: [], truncated: false };
  const h = request.hardware;
  if (request.pricing?.providerModels?.gcp?.length === 0 || (request.allowedProviders && !request.allowedProviders.includes("gcp")) ||
      (request.selectionMode === "connected_offerings" && !context.connectedProviders?.includes("gcp")) ||
      (h?.providerCapabilities && !h.providerCapabilities.gcp) || h?.gpuDevice || (h?.gpus?.min ?? 0) > 0 ||
      (h?.cpuModes && !h.cpuModes.includes("sustained"))) return result;
  const cpu = h?.vcpus, ram = h?.memoryMiB;
  if ((!cpu && request.minimumVcpus === undefined) || (!ram && request.minimumMemoryMiB === undefined)) return result;
  // General-purpose custom CPU/memory are integral and these series are charged in 256 MiB units.
  const workload = {
    vcpus: { min: Math.ceil(Math.max(request.minimumVcpus ?? 1, cpu?.min ?? 1)), max: cpu?.max },
    memoryMiB: { min: Math.ceil(Math.max(request.minimumMemoryMiB ?? 1, ram?.min ?? 1)), max: ram?.max },
  };
  const now = Date.parse(context.now);
  const areas = new Map<string, Area>();
  const regions = request.allowedRegions && new Set(request.allowedRegions.filter(r => r.provider === "gcp").map(r => r.region));
  const zones = request.allowedZones && new Set(request.allowedZones.filter(r => r.provider === "gcp").map(r => r.region + "/" + r.zone));
  const projects = new Map<string, string | undefined>();
  for (const offer of catalog.offers) {
    if (offer.provider !== "gcp" || !offer.zone || offer.offeringState !== "offered" || offer.specSource.kind !== "gcp_machine_types" ||
        (regions && !regions.has(offer.region)) || (zones && !zones.has(offer.region + "/" + offer.zone)) ||
        context.policyRejections?.[offer.id]?.length || offer.architecture === "unknown" || !request.allowedArchitectures.includes(offer.architecture)) continue;
    const age = now - Date.parse(offer.specSource.retrievedAt);
    if (!(age >= 0 && age <= request.maxInventoryAgeHours * 3_600_000)) continue;
    const url = offer.specSource.url;
    if (!projects.has(url)) projects.set(url, projectOf(url));
    const project = projects.get(url);
    if (!project) continue;
    const area = areas.get(project) ?? { available: new Map(), observed: new Set<string>() };
    areas.set(project, area);
    recordGcpCustomSeries(area.available, offer.zone, offer.instanceType);
    if (offer.instanceType.includes("custom-")) area.observed.add(offer.zone + "/" + offer.instanceType);
  }
  const seen = new Set<string>();
  if (context.priceBook?.options.length || context.accountPricing?.gcp && "rates" in context.accountPricing.gcp) {
    addBookTargets(result, areas, shapeHints(context, accountProjectionEnd(now, request.hoursPerMonth)), request, workload, now, seen);
  }
  for (const [project, area] of [...areas].sort(([a], [b]) => a.localeCompare(b))) {
    if (area.observed.size) {
      const matches = planGcpCustomTargets(area.available, [workload], { limit: MAX_PROPOSALS, include: area.observed });
      for (const target of matches.targets) {
        if (seen.has(project + "/" + target)) continue;
        if (result.observed.length === MAX_PROPOSALS) { result.truncated = true; break; }
        const [zone, instanceType] = target.split("/");
        result.observed.push({ project, zone: zone!, instanceType: instanceType! });
      }
      result.truncated ||= matches.truncated;
    }
    const plan = planGcpCustomTargets(area.available, [workload], { limit: MAX_PROPOSALS, exclude: area.observed });
    for (const target of plan.targets) {
      if (seen.has(project + "/" + target)) continue;
      if (result.targets.length === MAX_PROPOSALS) { result.truncated = true; return result; }
      const [zone, instanceType] = target.split("/");
      result.targets.push({ project, zone: zone!, instanceType: instanceType! });
    }
    result.truncated ||= plan.truncated;
  }
  return result;
}
