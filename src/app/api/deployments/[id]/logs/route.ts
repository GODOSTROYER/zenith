import { ApiError, json, requireWorkspace, route, scopedDeployment } from "@/lib/server/context";
import { readDeploymentLogSnapshot } from "@/lib/server/deployment-log-journal";

export const dynamic = "force-dynamic";

export const GET = route<{ id: string }>(async (req, { id }) => {
  const workspace = requireWorkspace();
  const deployment = scopedDeployment(id);
  const views = req.nextUrl.searchParams.getAll("view");
  const view = views[0] ?? "deployment";
  if (views.length > 1 || (view !== "deployment" && view !== "build"))
    throw new ApiError("Choose the deployment or build journal.", 400);
  try {
    return json(await readDeploymentLogSnapshot(workspace.id, deployment, view, req.signal));
  } catch {
    throw new ApiError("The deployment journal could not be read.", 503, {
      fix: "Retry the journal read. This does not retry the deployment.",
    });
  }
});
