/**
 * SSE tail of one service's logs. Resume with `?after=<seq>`.
 *
 * Generated lines exist only for Sandbox environments and every frame says so.
 * Any other provider gets one `unavailable` frame with the reason, then `done`:
 * this stream never invents a line for something that is really running.
 */
import { q } from "@/lib/db/store";
import { getProvider, providerRegistry } from "@/lib/providers/types";
import { logsimModule } from "@/lib/server/boot";
import { intParam, membershipCheck, route, scopedEnvironment } from "@/lib/server/context";
import { sseResponse, type SseEvent } from "@/lib/server/sse";
import { signalUnavailable } from "@/lib/view/project-views-signals";

export const dynamic = "force-dynamic";

export const GET = route<{ envId: string; serviceId: string }>(async (req, { envId, serviceId }) => {
  // Bound to the caller's workspace through the owning project; `serviceId` is
  // only ever read under this environment, so binding the environment binds it.
  const env = scopedEnvironment(envId);

  const providerId = q.connection(env.connectionId)?.provider;
  const displayName = providerId && providerRegistry().has(providerId) ? getProvider(providerId).displayName : providerId ?? "No provider";
  const provider = { id: providerId ?? "none", displayName };
  const logsim = await logsimModule();

  if (!logsim.simulatesEnvironment(env.id)) {
    const reason = signalUnavailable("logs",
      !providerId ? "connection_missing" : !env.deployedRevisionId ? "not_deployed" : "provider_unsupported", displayName);
    let told = false;
    return sseResponse(req.signal, membershipCheck(), () => {
      if (told) return null;
      told = true;
      return [{ event: "unavailable", data: { ...reason, simulated: false, provider } }];
    });
  }

  let cursor = intParam(req, "after", -1);

  // Re-checked every poll: a log tail outlives the request that opened it, so
  // losing membership has to stop the lines, not just the next connect.
  return sseResponse(req.signal, membershipCheck(), () => {
    const lines = logsim.getServiceLogs?.(env.id, serviceId, cursor) ?? [];
    for (const l of lines) cursor = Math.max(cursor, l.seq);
    return lines.map((l): SseEvent => ({ event: "log", id: l.seq, data: { ...l, simulated: true, provider } }));
  });
});
