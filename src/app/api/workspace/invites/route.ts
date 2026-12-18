import { z } from "zod";
import { PROJECT_ACCESS_DEFERRED, isWorkspaceMutationQuery } from "@/lib/domain/workspace-access-scope";
import { ApiError, json, route } from "@/lib/server/context";
import { invitationUrl, mutateSharing, sharingActor, sharingDetails, sharingWorkspace } from "@/lib/server/workspace-sharing";

export const dynamic = "force-dynamic";
const Body = z.object({ email: z.string().trim().toLowerCase().email().max(320), role: z.enum(["admin", "editor", "viewer"]), workspaceId: z.string().min(1).optional() }).strict();

export const GET = route({ workspaceRole: "admin" }, async (req) => {
  const workspace = sharingWorkspace(req.nextUrl.searchParams.get("workspaceId") ?? undefined);
  return { invites: sharingDetails(workspace, sharingActor().actorId).invites };
});

export const POST = route({ workspaceRole: "admin" }, async (req) => {
  const query = req.nextUrl.searchParams;
  if (!isWorkspaceMutationQuery(query)) throw new ApiError(PROJECT_ACCESS_DEFERRED, 400);
  const parsed = Body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    if (parsed.error.issues.some((issue) => issue.code === "unrecognized_keys")) throw new ApiError(PROJECT_ACCESS_DEFERRED, 400);
    throw new ApiError("Enter a valid email and choose admin, editor, or viewer.", 400);
  }
  const queryWorkspace = query.get("workspaceId") ?? undefined;
  if (queryWorkspace && parsed.data.workspaceId && queryWorkspace !== parsed.data.workspaceId)
    throw new ApiError("Choose a single workspace. No changes were made.", 400);
  const workspace = sharingWorkspace(parsed.data.workspaceId ?? queryWorkspace);
  const { invite } = await mutateSharing({ operation: "invite", ...sharingActor(), workspaceId: workspace.id, email: parsed.data.email, role: parsed.data.role });
  if (!invite) throw new ApiError("The invitation could not be created.", 500);
  return json({ invite, inviteUrl: invitationUrl(invite) }, 201);
});
