/**
 * Native VM recommendations are computed from operator-published evidence.
 * After authorization, callers can also request custom machine lookups for
 * the scheduled inventory worker through the local demand queue.
 */
import { demoModeFlag } from "@/lib/supabase/env";
import { BrokerError, notFound } from "@/lib/capabilities/errors";
import { platformBroker } from "@/lib/capabilities/platform";
import { loadAdmittedCatalog, productionComputeEvidenceRequired } from "@/lib/compute-catalog/admitted-catalog";
import { customQueuePath, queueCustomShapes } from "@/lib/compute-catalog/custom-queue";
import { resolveComputeAccounts } from "@/lib/compute-catalog/account-identity";
import { readProductionAccountPricing } from "@/lib/compute-catalog/account-prices";
import { readPriceBook } from "@/lib/compute-catalog/price-book";
import { readAudienceObservations } from "@/lib/compute-catalog/latency";
import { latencyEstimator } from "@/lib/compute-catalog/latency-estimate";
import { readProbeRegistration } from "@/lib/compute-catalog/probe-registration";
import { snapshotResidencyTags, withSnapshot, type ResolvedCatalog } from "@/lib/compute-catalog/snapshot";
import { deriveRequirementsFromManifest, type DerivedRequirements } from "@/lib/compute-catalog/workload";
import { ComputeRecommendationInputSchema, ComputeRecommendationRequestSchema, recommendCompute } from "@/lib/compute-catalog/recommend";
import { ComputeCatalogUnavailableError, ComputeCatalogValidationError, computeCatalogPath, loadComputeCatalog } from "@/lib/compute-catalog/store";
import { COMPUTE_PROVIDERS, type ComputeCatalog, type ComputeProvider } from "@/lib/compute-catalog/types";
import { db } from "@/lib/db/store";
import { normalizeResidencyToken, regionInfo, regionSatisfiesResidency } from "@/lib/placement/latency";
import { placementReads } from "@/lib/placement/recommend";
import { parseManifest } from "@/lib/resources/manifest-v2";
import { parseWith, platformRoute, readJson } from "../../../_lib/http";
import { callerOf } from "../../../_lib/principal";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const isComputeProvider = (provider: string): provider is ComputeProvider =>
  (COMPUTE_PROVIDERS as readonly string[]).includes(provider);

/**
 * Without a usable live catalog, the bundled dated public price snapshot is
 * used and labelled (`catalog.source`). Production evidence mode stays fail
 * closed unless the operator opts in with ZENITH_COMPUTE_SNAPSHOT_FALLBACK=1
 * (or runs the explicit demo, ZENITH_DEMO_MODE=1). ZENITH_COMPUTE_SNAPSHOT_FALLBACK=0
 * disables the fallback everywhere.
 */
function snapshotFallbackEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  const flag = env.ZENITH_COMPUTE_SNAPSHOT_FALLBACK;
  if (flag === "0") return false;
  if (flag === "1") return true;
  return !productionComputeEvidenceRequired(env) || demoModeFlag(env) === "on";
}
type LiveCatalogState = "loaded" | "missing" | "invalid";

async function trustedCatalog(targets: Partial<Record<ComputeProvider, string>>): Promise<ResolvedCatalog & { liveCatalog: LiveCatalogState }> {
  try {
    const live: ComputeCatalog = productionComputeEvidenceRequired()
      ? await loadAdmittedCatalog(computeCatalogPath(), process.env.ZENITH_COMPUTE_RECONCILIATION_DIR, targets, Date.now())
      : await loadComputeCatalog();
    const liveOnly = { catalog: live, source: "live_catalog" as const, snapshotProviders: [], regions: [] };
    if (!snapshotFallbackEnabled()) return { ...liveOnly, liveCatalog: "loaded" };
    // A merge problem must never demote a valid live catalog: serve it alone.
    try { return { ...withSnapshot(live), liveCatalog: "loaded" }; }
    catch { return { ...liveOnly, liveCatalog: "loaded" }; }
  } catch (error) {
    if (error instanceof ComputeCatalogUnavailableError || error instanceof ComputeCatalogValidationError) {
      if (snapshotFallbackEnabled()) return { ...withSnapshot(undefined), liveCatalog: error instanceof ComputeCatalogUnavailableError ? "missing" : "invalid" };
      throw new BrokerError(
        "platform_store_unavailable",
        "A validated compute catalog is not available.",
        "Ask an operator to refresh with compute:catalog and publish the matching compute:reconcile receipt, then retry.",
        { reason: error instanceof ComputeCatalogUnavailableError ? "compute_catalog_unavailable" : "compute_catalog_invalid" },
      );
    }
    throw error;
  }
}

export const POST = platformRoute<{ id: string }>(async (req, { id }) => {
  const caller = await callerOf(req);
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw notFound();
  const data = db();
  const env = data.environments.find((e) => e.id === id && data.projects.some((p) => p.id === e.projectId && p.workspaceId === caller.workspaceId));
  if (!env) throw notFound();
  const project = data.projects.find((p) => p.id === env.projectId && p.workspaceId === caller.workspaceId);
  if (!project) throw notFound();
  const authorization = await (await platformBroker()).authorizeRead({ capability: "placement.solve", scope: {
    workspaceId: caller.workspaceId, projectId: project.id, environmentId: env.id,
  } }, caller.principal);
  if (authorization.decision.outcome !== "allow" || !authorization.claims) {
    throw new BrokerError("policy_denied", "Current policy does not authorize compute recommendations.", "Use a credential with the plan scope or ask a workspace administrator to review policy.");
  }
  // Resolve scope access before request-shape errors can reveal whether an
  // environment outside the caller's permitted projects or workspace exists.
  const input = parseWith(ComputeRecommendationInputSchema, await readJson(req));

  const parsed = parseManifest(project.workingManifest);
  if (!parsed.ok) throw new BrokerError("invalid_request", "The working manifest is invalid.", "Fix the working manifest before requesting compute recommendations.");
  const manifest = parsed.manifest.version === 2 ? parsed.manifest : undefined;
  // Hardware comes from the request when given; otherwise from the working
  // manifest the repo analysis produced; otherwise a 1 vCPU / 1 GiB default.
  const requirements: DerivedRequirements = input.hardware || input.minimumVcpus !== undefined || input.minimumMemoryMiB !== undefined
    ? { minimumVcpus: input.minimumVcpus ?? null, minimumMemoryMiB: input.minimumMemoryMiB ?? null, source: "request", basis: ["Hardware requirements were supplied in the request."] }
    : deriveRequirementsFromManifest(parsed.manifest);
  const placement = manifest?.placement;
  // A request may tighten these limits, but cannot relax the current project or
  // environment policy. This remains a compute-only estimate, not a total bill.
  const budgets = [manifest?.constraints?.budgetUsdMonthly, env.policies.budgetUsdMonthly, input.budgetUsdMonthly]
    .filter((value): value is number => value !== undefined);
  const budgetUsdMonthly = budgets.length ? Math.min(...budgets) : undefined;
  const constraints = manifest?.constraints;
  if ((placement?.zones ?? 1) > 1 || constraints?.availabilityTarget !== undefined || constraints?.tolerateSingleFailure) {
    throw new BrokerError("invalid_request", "A single VM offer cannot satisfy the manifest's availability or multi-zone objective.",
      "Use the environment placement solver to compare topologies for this manifest.");
  }
  const limits = [input.maxRttP95Ms, constraints?.latencyTargetMs].filter((value): value is number => value !== undefined);
  const maxRttP95Ms = limits.length ? Math.min(...limits) : undefined;
  const audience = [...input.audience];
  if (input.latencyWeight > 0 || maxRttP95Ms !== undefined) {
    const included = new Set(audience.map((group) => group.id));
    for (const id of new Set(constraints?.userRegions)) if (!included.has(id)) audience.push({ id, weight: 1 });
  }
  const boundedInput = parseWith(ComputeRecommendationRequestSchema, {
    ...input, budgetUsdMonthly, maxRttP95Ms, audience, latencyMetric: input.latencyMetric ?? "tcp_connect_p95_ms",
    ...(requirements.source === "request" ? {} : { minimumVcpus: requirements.minimumVcpus, minimumMemoryMiB: requirements.minimumMemoryMiB }),
  });
  const requiresVerifiedEvidence = productionComputeEvidenceRequired();
  const offlineCatalog = requiresVerifiedEvidence ? undefined : await trustedCatalog({});
  const workspaceConnections = await placementReads.connections(caller.workspaceId);
  const environmentConnection = data.connections.find(c => c.workspaceId === caller.workspaceId && c.id === env.connectionId) ?? { id: env.connectionId };
  const accountTargets = resolveComputeAccounts(caller.workspaceId, environmentConnection, workspaceConnections);
  const resolved = offlineCatalog ?? await trustedCatalog(accountTargets);
  const catalog = resolved.catalog;
  const snapshotRegions = new Map(resolved.regions.map(r => [`${r.provider}:${r.id}`, r]));
  const policyRejections: Record<string, string[]> = Object.create(null);
  for (const offer of catalog.offers) {
    const reasons: string[] = [];
    if (placement?.provider && placement.provider !== "auto" && placement.provider !== offer.provider) {
      reasons.push("provider: the offer does not match the manifest's explicit placement provider");
    }
    if (placement?.regions.length && !placement.regions.includes(offer.region)) {
      reasons.push("region: the offer is outside the manifest's permitted placement regions");
    }
    if (placement?.residency?.length) {
      // Only geography is reused here. Approximate latency from the old planner
      // is not evidence for this endpoint's measured latency requirements.
      const geography = regionInfo(offer.provider, offer.region);
      const snapshotRegion = snapshotRegions.get(`${offer.provider}:${offer.region}`);
      if (geography) {
        if (!regionSatisfiesResidency(geography, placement.residency)) reasons.push("residency: the offer does not satisfy the manifest's residency requirement");
      } else if (snapshotRegion) {
        const tags = new Set(snapshotResidencyTags(snapshotRegion));
        if (!placement.residency.some(token => tags.has(normalizeResidencyToken(token)))) reasons.push("residency: the offer does not satisfy the manifest's residency requirement");
      } else reasons.push("residency: the offer's geography is unverified for the manifest's residency requirement");
    }
    if (reasons.length) policyRejections[offer.id] = reasons;
  }
  const connectedProviders = [...new Set(workspaceConnections
    .filter((connection) => connection.workspaceId === caller.workspaceId && connection.verified)
    .map((connection) => connection.provider).filter(isComputeProvider))].sort();
  let latencyObservations;
  let registeredProbeCount = 0;
  try {
    latencyObservations = (await Promise.all(boundedInput.audience.map(({ id: audienceId }) =>
      readAudienceObservations({ workspaceId: caller.workspaceId, environmentId: env.id, audienceId })))).flat();
    const registrations = await Promise.all(boundedInput.audience.map(({ id: audienceId }) =>
      readProbeRegistration({ workspaceId: caller.workspaceId, environmentId: env.id, audienceId })));
    registeredProbeCount = registrations.reduce((n, r) => n + (r?.targets.length ?? 0), 0);
  } catch {
    throw new BrokerError("platform_store_unavailable", "Regional latency evidence could not be validated.",
      "Ask an operator to check the scoped compute:latency output and retry.", { reason: "compute_latency_invalid" });
  }
  const accountPricing = requiresVerifiedEvidence ? await readProductionAccountPricing(caller.workspaceId, env.id, accountTargets) : undefined;
  let priceBook;
  if (!accountPricing && process.env.ZENITH_COMPUTE_PRICE_BOOK_DIR) {
    try { priceBook = await readPriceBook(caller.workspaceId, env.id); }
    catch {
      throw new BrokerError("platform_store_unavailable", "The environment price book could not be validated.",
        "Ask an operator to republish the scoped price book.", { reason: "compute_price_book_invalid" });
    }
  }
  const result = recommendCompute(catalog, boundedInput, {
    now: new Date().toISOString(), connectedProviders, policyRejections, latencyObservations, priceBook, accountPricing,
    registeredProbeCount, estimateLatencyMs: latencyEstimator(new Map([...snapshotRegions].map(([k, r]) => [k, { lat: r.lat, lon: r.lon }]))),
  });
  const discovery = result.customShapeDiscovery;
  if (discovery && boundedInput.customShapes === "queue") {
    const dir = process.env.ZENITH_COMPUTE_CUSTOM_QUEUE_DIR;
    if (!dir) discovery.state = "queue_unconfigured";
    else {
      try {
        const targets = [...discovery.observed, ...discovery.targets];
        discovery.accepted = queueCustomShapes(customQueuePath(dir), caller.workspaceId, env.id, targets, Date.parse(result.asOf));
        discovery.state = discovery.accepted === targets.length ? "queued" : "queue_full";
      } catch { discovery.state = "queue_unavailable"; }
    }
  }
  return { body: {
    workspaceId: caller.workspaceId,
    projectId: project.id,
    environmentId: env.id,
    catalog: {
      source: resolved.source,
      version: catalog.version,
      generatedAt: catalog.generatedAt,
      liveCatalog: resolved.liveCatalog,
      ...(resolved.snapshot ? { snapshot: { ...resolved.snapshot, appliesTo: resolved.snapshotProviders } } : {}),
    },
    requirements,
    policy: {
      ...(budgetUsdMonthly !== undefined ? { budgetUsdMonthly } : {}),
      ...(placement?.provider && placement.provider !== "auto" ? { provider: placement.provider } : {}),
      ...(placement?.regions.length ? { regions: placement.regions } : {}),
      ...(placement?.residency?.length ? { residency: placement.residency } : {}),
      ...(constraints?.latencyTargetMs !== undefined ? { latencyTargetMs: constraints.latencyTargetMs } : {}),
      ...(constraints?.userRegions?.length ? { userRegions: constraints.userRegions } : {}),
      scope: result.costScope,
      note: "These limits screen VM discovery estimates. They do not establish full-environment budget, availability, or deployment eligibility.",
    },
    result,
  } };
});

