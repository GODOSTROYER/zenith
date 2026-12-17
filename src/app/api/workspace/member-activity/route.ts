import { db, readAuditPageAsync } from "@/lib/db/store";
import { ApiError, requireWorkspace, route } from "@/lib/server/context";
import type { WorkspaceMemberActivity } from "@/lib/view/team-access-members";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 250;
const MAX_READS = 4;
const WINDOW_DAYS = 30;

export const GET = route({ workspaceRole: "viewer" }, async (req): Promise<WorkspaceMemberActivity> => {
  const workspace = requireWorkspace();
  const expected = req.nextUrl.searchParams.get("workspaceId");
  if (expected && expected !== workspace.id) throw new ApiError("Your active workspace changed in another tab.", 409);
  const current = new Map<string, string | null>(
    db().members.filter((member) => member.workspaceId === workspace.id).map((member) => [member.id, null])
  );
  const now = new Date();
  const from = new Date(now.getTime() - WINDOW_DAYS * 86_400_000).toISOString();
  let remaining = current.size;
  let cursor: string | undefined;
  for (let i = 0; remaining && i < MAX_READS; i++) {
    const page = await readAuditPageAsync({ workspaceId: workspace.id, from, to: now.toISOString(), actorType: "user", limit: PAGE_SIZE, cursor }, { signal: req.signal });
    for (const event of page.events) {
      if (event.workspaceId !== workspace.id || event.actor.type !== "user" || current.get(event.actor.id) !== null) continue;
      if (!Number.isFinite(Date.parse(event.ts))) continue;
      current.set(event.actor.id, event.ts);
      remaining--;
    }
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  return {
    workspaceId: workspace.id,
    latest: Object.fromEntries(current),
    checkedAt: now.toISOString(),
    days: WINDOW_DAYS,
    partial: !!cursor && remaining > 0,
  };
});
