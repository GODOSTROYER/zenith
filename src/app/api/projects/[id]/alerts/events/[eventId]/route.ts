/** Read one historical alert without evaluating rules or paging through other alerts. */
import { eventForScope } from "@/lib/alerts";
import { q } from "@/lib/db/store";
import { ApiError, route, scopedProject } from "@/lib/server/context";

export const dynamic = "force-dynamic";

export const GET = route<{ id: string; eventId: string }>(async (req, { id, eventId }) => {
  const project = scopedProject(id);
  const environmentId = req.nextUrl.searchParams.get("env")?.trim();
  // Wrong workspace, project, environment and unrecorded ids are all unavailable to this view.
  if (!environmentId || q.environment(environmentId)?.projectId !== project.id)
    throw new ApiError("This alert was not found in the selected environment.", 404);
  const event = eventForScope(project.id, environmentId, eventId);
  if (!event) throw new ApiError("This alert was not found in the selected environment.", 404);
  return { event };
});
