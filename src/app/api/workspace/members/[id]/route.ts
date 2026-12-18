import { z } from "zod";
import { PROJECT_ACCESS_DEFERRED, isWorkspaceMutationQuery } from "@/lib/domain/workspace-access-scope";
import { ApiError, route } from "@/lib/server/context";
import { mutateSharing, sharingActor, sharingWorkspace } from "@/lib/server/workspace-sharing";

export const dynamic = "force-dynamic";
const Body = z.object({ role: z.enum(["admin", "editor", "viewer"]), workspaceId: z.string().min(1).optional() }).strict();

export const PATCH = route<{ id: string }>({ workspaceRole: "admin" }, async (req, { id }) => {
  const query = req.nextUrl.searchParams;
  if (!isWorkspaceMutationQuery(query)) throw new ApiError(PROJECT_ACCESS_DEFERRED, 400);
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.code === "unrecognized_keys")) throw new ApiError(PROJECT_ACCESS_DEFERRED, 400);
    throw new ApiError("Choose admin, editor, or viewer.", 400);
  }
  const queryWorkspace = query.get("workspaceId") ?? undefined;
  if (queryWorkspace && parsed.data.workspaceId && queryWorkspace !== parsed.data.workspaceId)
    throw new ApiError("Choose a single workspace. No changes were made.", 400);
  const workspace = sharingWorkspace(parsed.data.workspaceId ?? queryWorkspace);
  const { member } = await mutateSharing({ operation: "change-role", ...sharingActor(), workspaceId: workspace.id, memberId: id, role: parsed.data.role });
  return { member };
});

export const DELETE = route<{ id: string }>({ workspaceRole: "admin" }, async (req, { id }) => {
  if (req.body || !isWorkspaceMutationQuery(req.nextUrl.searchParams)) throw new ApiError(PROJECT_ACCESS_DEFERRED, 400);
  const workspace = sharingWorkspace(req.nextUrl.searchParams.get("workspaceId") ?? undefined);
  const { removed } = await mutateSharing({ operation: "remove-member", ...sharingActor(), workspaceId: workspace.id, memberId: id });
  return { removed };
});
