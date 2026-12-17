/**
 * Pending production approvals across the active workspace (43 Production
 * approvals): every deployment parked `awaiting_approval`, newest first.
 *
 * Read-only, and composed only from rows the store already holds — the same
 * `q.environmentsOf` / `q.deploymentsOf` reads `GET /api/environments/[id]/deployments`
 * makes per environment, for each project of the caller's workspace. On
 * Postgres `route()` has already loaded this workspace's slice into the
 * request snapshot, so the reads are in memory on both stores.
 *
 *   ?workspaceId=<id>    optional: refuse (409) when the active workspace changed in another tab
 *
 * Approving is not here: it stays `deploy.approve` on the deployment detail.
 */
import { db, q } from "@/lib/db/store";
import { ApiError, requireWorkspace, route } from "@/lib/server/context";
import { pendingApprovals, type WorkspaceApprovalsPayload } from "@/lib/view/team-access-approvals";

export const dynamic = "force-dynamic";

export const GET = route({ workspaceRole: "viewer" }, async (req): Promise<WorkspaceApprovalsPayload> => {
  const workspace = requireWorkspace();
  const expected = req.nextUrl.searchParams.get("workspaceId");
  if (expected && expected !== workspace.id)
    throw new ApiError("Your active workspace changed in another tab.", 409, {
      fix: "Refresh this page to see approvals for the workspace you're in.",
    });

  const projects = db().projects.filter((p) => p.workspaceId === workspace.id);
  const environments = projects.flatMap((p) => q.environmentsOf(p.id));
  const deployments = environments.flatMap((e) => q.deploymentsOf(e.id).filter((d) => d.status === "awaiting_approval"));
  const revisions = [...new Set(deployments.flatMap((d) => [d.revisionId, d.previousRevisionId ?? ""]).filter(Boolean))]
    .map((id) => q.revision(id))
    .filter((r): r is NonNullable<typeof r> => !!r);

  const requests = pendingApprovals(workspace.id, { projects, environments, deployments, revisions });
  return { workspaceId: workspace.id, requests, total: requests.length };
});
