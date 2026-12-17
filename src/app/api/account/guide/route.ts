/** Device-independent, private guide state in the authenticated account's selected workspace. */
import { z } from "zod";
import { requireAccountUser } from "@/lib/server/account";
import { ApiError, currentRequest, requireWorkspace, route } from "@/lib/server/context";
import { guideKey, guideProgress } from "@/lib/guide/progress";
import { readGuidePreferences, saveGuidePreference } from "@/lib/guide/preferences";

import { readWaitlistJson, sameOrigin } from "@/lib/waitlist/http";

export const dynamic = "force-dynamic";
const Patch = z.object({
  workspaceId: z.string().min(1).max(128),
  tour: guideKey,
  progress: guideProgress,
  onlyIfMissing: z.literal(true).optional(),
}).strict();

function scope(expectedWorkspace: string | null) {
  const user = requireAccountUser();
  const workspace = requireWorkspace();
  // This witness prevents a queued click racing a workspace switch from
  // writing the wrong profile. It cannot select a workspace or another user.
  if (expectedWorkspace !== workspace.id || currentRequest()?.member?.id !== user.id)
    throw new ApiError("Your workspace selection changed. Open the guide again in the intended workspace.", 409);
  return { user, workspace };
}

export const GET = route(async (req) => {
  const { user, workspace } = scope(req.nextUrl.searchParams.get("workspaceId"));
  return { progress: readGuidePreferences(user.id, workspace.id) };
});

export const PATCH = route(async (req) => {
  sameOrigin(req);
  const parsed = Patch.safeParse(await readWaitlistJson(req, 16384));
  if (!parsed.success) throw new ApiError("That guide preference is invalid.", 400);
  const { workspaceId, tour, progress, onlyIfMissing } = parsed.data;
  const { user, workspace } = scope(workspaceId);
  return { progress: await saveGuidePreference(user.id, workspace.id, tour, progress, onlyIfMissing) };
});
