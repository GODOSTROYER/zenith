import { planningEnvironment } from "@/lib/planning/scoped-environment";
import { ApiError, notFound, route } from "@/lib/server/context";
import { q, revisionManifestAsync } from "@/lib/db/store";
import { contentHash, ServiceSize } from "@/lib/domain/types";
import { estimateForEnvironment } from "@/lib/cost/environment";
import { appendCatalogShape, resizeInDraft } from "@/lib/planning/catalog-graph";
import { catalogItems } from "@/lib/view/service-flows-catalog";

export const dynamic = "force-dynamic";

export const GET = route<{ id: string }>(async (req, { id }) => {
  const { environment: env, project, workspace } = planningEnvironment(id);
  const connection = q.connection(env.connectionId);
  if (!connection || connection.workspaceId !== workspace.id)
    throw new ApiError("This environment has no usable workspace connection.", 409);
  const params = new URL(req.url).searchParams;
  const kind = params.get("kind");
  if (kind === "revision") {
    const revisionId = params.get("revision");
    const revision = revisionId ? q.revision(revisionId) : undefined;
    if (!revision || revision.projectId !== project.id)
      throw notFound("Revision for this project", "Pick a revision from this project's history.");
    const manifest = await revisionManifestAsync(revision.id);
    if (!manifest) throw notFound("Revision manifest", "Pick another revision.");
    return { revisionId: revision.id, environmentId: env.id, ...estimateForEnvironment(env, manifest) };
  }
  if (kind !== "sizes" && kind !== "catalog") throw new ApiError("Unknown planning estimate.", 400);
  const manifest = project.workingManifest;
  const manifestHash = contentHash(manifest);
  if (params.get("expectedHash") !== manifestHash)
    throw new ApiError("The draft changed while you opened the estimate.", 409, { fix: "Refresh the project to price the latest draft." });

  if (kind === "sizes") {
    const nodeId = params.get("node") ?? "";
    const prices = ServiceSize.options.flatMap(size => {
      const next = resizeInDraft(manifest, nodeId, size);
      if (!next) return [];
      const quote = estimateForEnvironment(env, next);
      return [{ size, monthlyUsd: quote.perNode[nodeId], totalMonthlyUsd: quote.totalUsd,
        basis: quote.flatNodes.includes(nodeId) ? "flat_fallback" : quote.basis, label: quote.label, simulated: quote.simulated }];
    });
    if (!prices.length) throw notFound("Resizable managed node", "Choose a managed service or resource.");
    return { prices, manifestHash };
  }

  const before = estimateForEnvironment(env, manifest);
  const items = catalogItems.flatMap(item => {
    if (item.id === "external-database") return [{ itemId: item.id, monthlyUsd: null as number|null, billedSeparately: true, basis: before.basis, simulated: before.simulated, label: "Existing external database; billed by its owner." }];
    const next = appendCatalogShape(manifest, item.id, "placeholder.invalid/catalog-estimate");
    if (!next) return []; // Unknown/preview-only kinds have no estimate.
    const after = estimateForEnvironment(env, next);
    const newIds = [...next.services.slice(manifest.services.length), ...next.resources.slice(manifest.resources.length)].map(node => node.id);
    return [{ itemId: item.id, monthlyUsd: Math.round((after.totalUsd - before.totalUsd) * 100) / 100,
      billedSeparately: false, basis: after.basis === "flat_fallback" || newIds.some(id => after.flatNodes.includes(id)) ? "flat_fallback" as const : after.basis,
      simulated: after.simulated, label: after.label }];
  });
  return { items, manifestHash };
});
