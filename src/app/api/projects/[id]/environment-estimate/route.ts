import { ApiError, requireWorkspace, route, scopedProject, notFound } from "@/lib/server/context";
import { q } from "@/lib/db/store";
import { contentHash } from "@/lib/domain/types";
import { costTargetFor, estimateManifestCost } from "@/lib/cost/estimate";
import { providerRegistry } from "@/lib/providers/types";

export const dynamic = "force-dynamic";

export const GET = route<{ id: string }>(async (req, { id }) => {
  const project = scopedProject(id);
  const workspace = requireWorkspace();
  const query = new URL(req.url).searchParams;
  const connection = q.connection(query.get("connection") ?? "");
  if (!connection || connection.workspaceId !== workspace.id)
    throw notFound("Workspace hosting connection", "Select a connection in your workspace.");
  const region = query.get("region") || connection.region;
  const adapter = providerRegistry().get(connection.provider);
  if (!adapter || (region !== connection.region && !adapter.regions.some(option => option.id === region)))
    throw new ApiError("This hosting connection does not support the requested region.", 400);
  if (contentHash(project.workingManifest) !== query.get("expectedHash"))
    throw new ApiError("The draft changed while you opened the estimate.", 409, { fix: "Refresh the project to price the latest draft." });
  // Environment creation has no immediate bill. This prices a subsequent
  // deployment of the same shared draft in the explicitly selected region.
  const target = costTargetFor({ region, target: undefined }, connection.provider, region);
  const estimate = estimateManifestCost(project.workingManifest, target, { envClass: "staging" });
  return { perNodeMonthlyUsd: estimate.perNode, totalMonthlyUsd: estimate.totalUsd, sharedMonthlyUsd: estimate.sharedUsd,
    basis: estimate.basis, simulated: estimate.simulated, label: estimate.label };
});
