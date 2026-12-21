/** Placement is explicit: recommendation is a read, application delegates to
 * project.updateManifest's reviewed edit path. Neither changes connections.
 * V2 placement is saved through that same editor and concurrency check. */
import { z } from "zod";
import { defineAction, getAction, type ActionContext, type ActionPlan } from "@/lib/actions/core";
import { platformBroker } from "@/lib/capabilities/platform";
import { BrokerError } from "@/lib/capabilities/errors";
import { contentHash } from "@/lib/domain/types";
import { parseManifest, ManifestV2, ConcreteProvider } from "@/lib/resources/manifest-v2";
import { upgradeManifest } from "@/lib/resources/upgrade";
import { RecommendOptions, recommendPlacement, type PlacementRecommendation, type RecommendedCandidate } from "@/lib/placement/recommend";
import { costTargetFor, estimateManifestCost, providerName, type ManifestCostEstimate } from "@/lib/cost/estimate";
import { environmentCostTarget } from "@/lib/cost/environment";
import { q } from "@/lib/db/store";
import { fmtUsd } from "@/lib/format";
import { requireProject } from "./_shared";
import "./project-manifest";

const Input = RecommendOptions.extend({ projectId: z.string().min(1).optional(), environmentId: z.string().min(1).optional() }).strict();
type Input = z.infer<typeof Input>;
/** `targetEnvironmentId`: the environment the staged manifest is priced for
 * (defaults to `environmentId`). It does not change the recommendation inputs. */
const Apply = Input.extend({ candidateId: z.string().min(1).max(500), expectedHash: z.string().min(1), expectedSeed: z.string().min(1),
  targetEnvironmentId: z.string().min(1).max(100).optional() }).strict();
type Apply = z.infer<typeof Apply>;

async function recommend(ctx: ActionContext, input: Input): Promise<PlacementRecommendation> {
  const project = requireProject(ctx, input.projectId);
  const environmentId = input.environmentId ?? ctx.environmentId;
  const principal = ctx.integration
    ? { kind: "integration" as const, id: ctx.integration.clientId, name: ctx.actor.name, integrationId: ctx.integration.clientId, onBehalfOf: ctx.actor.id }
    : { kind: ctx.actor.type === "navigator" ? "navigator" as const : "user" as const, id: ctx.actor.id, name: ctx.actor.name };
  const authorization = await (await platformBroker()).authorizeRead({ capability: "placement.solve", scope: {
    workspaceId: ctx.workspaceId, projectId: project.id, ...(environmentId ? { environmentId } : {}),
  } }, principal);
  if (authorization.decision.outcome !== "allow" || !authorization.claims) throw new BrokerError("policy_denied", "Current policy does not authorize placement planning.", "Ask a workspace administrator to review placement policy.");
  return recommendPlacement({ ...input, workspaceId: ctx.workspaceId, projectId: project.id, environmentId });
}

defineAction<Input>({
  id: "placement.recommend", title: "Recommend placement", category: "project", risk: "low", requiredRole: "viewer", mutates: false, input: Input,
  async plan(ctx, input) {
    const recommendation = await recommend(ctx, input);
    return { summary: recommendation.result.chosen ? "Placement recommendation ready for review." : "No connected placement meets the constraints.",
      details: [recommendation.explanation], costDeltaUsd: 0, risk: "low", warnings: [], requiresApproval: false };
  },
  async execute(ctx, input) {
    const recommendation = await recommend(ctx, input);
    return { ok: true, summary: "Placement planning completed; costs and latency are estimates.", data: recommendation };
  },
});

/** Single-region application can be reproduced by expansion. Multi-region
 * solver topologies are planning models: expansion currently ignores secondary
 * regions, so they must not be saved as if the priced topology will deploy. */
export function manifestForPlacement(raw: unknown, candidate: RecommendedCandidate): ManifestV2 {
  if (candidate.requiresConnection) throw new Error(`Connect and verify ${candidate.missingProviders.join(", ")} in Settings → Connections before applying.`);
  if (candidate.topology === "multi_region") throw new Error("This topology requires multi-region deployment wiring. Choose a single-region or cross-cloud manifest placement.");
  const places = [...new Map(Object.values(candidate.assignments).map((a) => [`${a.provider}/${a.region}`, a])).values()];
  const parsed = parseManifest(raw);
  if (!parsed.ok) throw new Error("Fix the working manifest before applying placement.");
  const manifest = parsed.manifest.version === 2 ? structuredClone(parsed.manifest) : upgradeManifest(parsed.manifest, { provider: "auto" });
  const compute = Object.entries(candidate.assignments).find(([address]) => /^(container_service|scheduled_job|static_site)\//.test(address));
  const site = compute?.[1] ?? places[0];
  if (!site) throw new Error("This candidate has no component assignments.");
  // Expansion gives the environment's existing connection precedence over
  // global placement. Explicit primary-node pins preserve the user's choice
  // without switching that connection. Derived nodes follow these primaries.
  const nodePlacement = { ...manifest.nodePlacement };
  for (const node of [...manifest.services, ...manifest.resources]) {
    const entry = Object.entries(candidate.assignments).find(([address]) => address.endsWith(`/${node.name}`) && /^(container_service|scheduled_job|static_site|postgres|redis|object_store|queue)\//.test(address));
    if (entry && node.ownership === "managed") nodePlacement[node.id] = { provider: ConcreteProvider.parse(entry[1].provider), region: entry[1].region };
  }
  for (const [address, overrides] of Object.entries(candidate.specOverrides ?? {})) {
    const name = address.slice(address.lastIndexOf("/") + 1);
    const service = manifest.services.find((s) => s.name === name);
    if (service && typeof overrides.replicas === "number") service.replicas = overrides.replicas;
  }
  const haDatabase = Object.entries(candidate.specOverrides ?? {}).some(([addr, spec]) => /^(postgres|mysql|redis)\//.test(addr) && (spec.ha === true || spec.multiAz === true));
  if (haDatabase) manifest.constraints = { ...manifest.constraints, availabilityTarget: Math.max(manifest.constraints?.availabilityTarget ?? 0, 99.9) };
  return ManifestV2.parse({ ...manifest, nodePlacement, placement: { ...manifest.placement, provider: site.provider, regions: [site.region], zones: candidate.availabilityZones } });
}

/** Where a candidate runs: its primary compute site (what env.setTarget records). */
export function candidateSite(candidate: Pick<RecommendedCandidate, "assignments">): { provider: string; region: string } | undefined {
  const entries = Object.entries(candidate.assignments).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const compute = entries.find(([address]) => /^(container_service|scheduled_job|static_site)\//.test(address));
  const site = compute?.[1] ?? entries[0]?.[1];
  return site ? { provider: site.provider, region: site.region } : undefined;
}

const asOf = (e: ManifestCostEstimate): string =>
  e.basis === "catalog" ? ` (catalog ${e.catalogVersion}, prices as of ${e.priceDate})` : " (flat-rate fallback)";

/**
 * Price the working manifest before and the staged manifest after with the
 * engine the deploy plan uses, so the review dialog, env.setTarget and
 * deploy.plan show one figure. Before = the environment's current target;
 * after = the candidate's site, on the environment's current connection.
 */
function stagedCost(input: Apply, projectId: string, before: unknown, after: ManifestV2, site: { provider: string; region: string }) {
  const envId = input.targetEnvironmentId ?? input.environmentId;
  const found = envId ? q.environment(envId) : undefined;
  if (envId && (!found || found.projectId !== projectId)) throw new Error("Choose an environment of this project to price the placement for.");
  const env = found ?? undefined;
  const connection = env ? q.connection(env.connectionId) : undefined;
  const options = env ? { envName: env.name, envClass: env.class } : {};
  const afterTarget = costTargetFor({ region: site.region, target: { provider: site.provider, region: site.region, selectedAt: "" } }, connection?.provider ?? site.provider, connection?.region);
  const beforeTarget = env ? environmentCostTarget(env) : afterTarget;
  const was = estimateManifestCost(before as ManifestV2, beforeTarget, options);
  const now = estimateManifestCost(after, afterTarget, options);
  return { env, was, now };
}

async function application(ctx: ActionContext, input: Apply) {
  if (ctx.actor.type !== "user" || ctx.integration) throw new Error("A person must review and apply placement in the browser.");
  const project = requireProject(ctx, input.projectId);
  if (contentHash(project.workingManifest) !== input.expectedHash) throw new Error("The working copy changed. Request placement again before applying.");
  const recommendation = await recommend(ctx, Input.parse({ projectId: input.projectId, environmentId: input.environmentId, constraints: input.constraints, includeUnconnected: input.includeUnconnected }));
  const candidates = [...(recommendation.result.chosen ? [recommendation.result.chosen] : []), ...recommendation.result.alternatives, ...recommendation.unconnectedCandidates];
  const candidate = candidates.find((c) => c.id === input.candidateId);
  if (!candidate) throw new Error("This placement is no longer eligible. Connect and verify the chosen provider in Settings → Connections, then request placement again.");
  if (candidate.requiresConnection) throw new Error(`Connect and verify ${candidate.missingProviders.join(", ")} in Settings → Connections before applying.`);
  if (recommendation.result.deterministicSeed !== input.expectedSeed) throw new Error("The placement inputs or verified connections changed. Request placement again before applying.");
  const manifest = manifestForPlacement(project.workingManifest, candidate);
  const edit = getAction("project.updateManifest");
  const editInput = { projectId: project.id, manifest, expectedHash: input.expectedHash };
  const editPlan = await edit.plan(ctx, editInput);
  const site = candidateSite(candidate) ?? { provider: manifest.placement!.provider, region: manifest.placement!.regions[0]! };
  const { env, was, now } = stagedCost(input, project.id, project.workingManifest, manifest, site);
  const where = `${providerName(now.pricedProvider)} ${now.pricedRegion}`;
  const differs = Math.abs(now.totalUsd - candidate.cost.monthlyUsd) >= 0.01;
  // The editor owns validation, concurrency and saving for both versions. Its
  // flat V1 cost delta is replaced by the environment-target pricing above.
  const plan: ActionPlan = { ...editPlan, summary: `Stage ${candidate.id} in the working manifest.`,
    costDeltaUsd: Math.round((now.totalUsd - was.totalUsd) * 100) / 100,
    details: [
      `Estimated ${fmtUsd(now.totalUsd)}/month on ${where}${asOf(now)}${now.simulated ? "; simulated: not billed" : ""}.`,
      env
        ? `${env.name} is priced at ${fmtUsd(was.totalUsd)}/month today on ${providerName(was.pricedProvider)} ${was.pricedRegion}${was.simulated ? " (simulated: not billed)" : ""}.`
        : "No environment was chosen, so only the staged manifest is priced.",
      ...(differs ? [`The comparison showed ${fmtUsd(candidate.cost.monthlyUsd)}/month for this option; the figure above prices the whole staged manifest on ${where}.${now.approximation ? ` ${now.approximation}` : ""}`] : []),
      `Provider ${manifest.placement?.provider}; regions ${manifest.placement?.regions.join(", ")}; ${candidate.availabilityZones ?? 1} zones.`,
      env
        ? `${env.name} keeps its current connection until you choose this cloud for it (the next step), which re-prices its deploy plan for ${where}.`
        : "No environment's connection changes. Choose this cloud for an environment before deploying.",
      // The editor's flat-rate monthly total would contradict the figure above.
      ...editPlan.details.filter((d) => !/^Projected monthly total/i.test(d))],
    warnings: [...editPlan.warnings, ...(now.basis === "flat_fallback" ? [now.label] : [])] };
  return { plan, edit, editInput };
}

defineAction<Apply>({
  id: "placement.apply", title: "Apply placement to working manifest", category: "system", risk: "medium", requiredRole: "editor", mutates: true, input: Apply,
  async plan(ctx, input) { return (await application(ctx, input)).plan; },
  async execute(ctx, input) {
    const { plan, edit, editInput } = await application(ctx, input);
    if (plan.blocked) return { ok: false, summary: "Placement was not applied.", error: plan.blocked };
    return edit.execute(ctx, editInput);
  },
});
