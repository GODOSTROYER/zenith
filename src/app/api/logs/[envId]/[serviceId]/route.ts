/** Revision-scoped, explicitly local Sandbox application logs. Never a cloud log reader. */
import { q } from "@/lib/db/store";
import { getServiceLogs } from "@/lib/logsim";
import { sandboxReadback } from "@/lib/observability/sandbox-readback";
import { ApiError, intParam, membershipCheck, requireWorkspace, route, scopedEnvironment } from "@/lib/server/context";
import { sseResponse, type SseEvent } from "@/lib/server/sse";

export const dynamic = "force-dynamic";

/** A finite stream tells EventSource clients why there are no lines and ends retries. */
function unavailable(message: string): Response {
  return new Response("event: unavailable\ndata: " + JSON.stringify({ state: "unavailable", simulated: false, source: null, message }) +
    "\n\nevent: done\ndata: {}\n\n", { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" } });
}

export const GET = route<{ envId: string; serviceId: string }>({ workspaceRole: "viewer" }, async (req, { envId, serviceId }) => {
  const env = scopedEnvironment(envId);
  const workspaceId = requireWorkspace().id;
  const expected = req.nextUrl.searchParams.getAll("rev");
  if (expected.length > 1) throw new ApiError("Specify only one revision.", 400);
  if (expected.length && expected[0] !== env.deployedRevisionId) return unavailable("The selected revision is no longer deployed.");
  const read = sandboxReadback(workspaceId, env);
  if (read.state !== "simulated") return unavailable(read.message + " No application logs were read.");
  const revisionId = read.revision.id;
  const service = read.revision.manifest.services.find(s => s.id === serviceId && s.ownership === "managed");
  if (!service || service.kind === "static")
    return unavailable("This service has no process log stream in the deployed revision.");

  const membership = membershipCheck();
  const guard = async () => {
    const denied = await membership();
    if (denied) return denied;
    const current = q.environment(envId);
    if (current?.deployedRevisionId !== revisionId || sandboxReadback(workspaceId, current).state !== "simulated")
      return { message: "The log source or deployed revision changed.", fix: "Reopen logs for the current deployment." };
  };
  const source = { source: "local_sandbox", simulated: true, environmentId: env.id, revisionId, serviceId,
    provider: { id: "sandbox", displayName: "Zenith Sandbox" } };
  let cursor = intParam(req, "after", -1);
  return sseResponse(req.signal, guard, () => {
    const lines = getServiceLogs(env.id, serviceId, cursor);
    for (const line of lines) cursor = Math.max(cursor, line.seq);
    return lines.map((line): SseEvent => ({ event: "log", id: line.seq, data: { ...line, ...source } }));
  });
});
