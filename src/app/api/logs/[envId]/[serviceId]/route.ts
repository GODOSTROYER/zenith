/**
 * SSE tail of one service's logs. Resume with `?after=<seq>`.
 *
 * Sandbox: generated lines, and every frame says so. AWS: the service's own
 * CloudWatch lines, read through the credential broker's observe role. When
 * there is nothing real to send, one `unavailable` frame carries the reason:
 * this stream never invents a line for something that is really running.
 */
import { db, q, revisionManifestAsync } from "@/lib/db/store";
import { logsimModule } from "@/lib/server/boot";
import { ApiError, intParam, membershipCheck, requireWorkspace, resolveActor, route, scopedEnvironment } from "@/lib/server/context";
import { sseResponse, type SseEvent } from "@/lib/server/sse";
import { createLiveTail } from "@/lib/observability/live-tail";
import { liveRequest, providerName } from "@/lib/observability/live-scope";
import { revisionAt, revisionStart } from "@/lib/observability/log-attribution";
import { runningNodes } from "@/lib/view/project-views-model";
import { signalUnavailable, type SignalCode, type SignalUnavailable } from "@/lib/view/project-views-signals";

export const dynamic = "force-dynamic";

export const GET = route<{ envId: string; serviceId: string }>(async (req, { envId, serviceId }) => {
  // Bound to the caller's workspace through the owning project; `serviceId` is
  // only ever read under this environment, so binding the environment binds it.
  const env = scopedEnvironment(envId);
  const workspace = requireWorkspace();

  const found = q.connection(env.connectionId);
  const connection = found?.workspaceId === workspace.id ? found : undefined;
  const displayName = connection ? providerName(connection.provider) : "No provider";
  const provider = { id: connection?.provider ?? "none", displayName };
  const logsim = await logsimModule();

  // Re-checked every poll: a log tail outlives the request that opened it, so
  // losing membership has to stop the lines, not just the next connect.
  const guard = membershipCheck();

  if (logsim.simulatesEnvironment(env.id)) {
    let cursor = intParam(req, "after", -1, { min: -1, max: Number.MAX_SAFE_INTEGER });
    return sseResponse(req.signal, guard, () => {
      const lines = logsim.getServiceLogs?.(env.id, serviceId, cursor) ?? [];
      for (const l of lines) cursor = Math.max(cursor, l.seq);
      return lines.map((l): SseEvent => ({ event: "log", id: l.seq, data: { ...l, simulated: true, provider } }));
    });
  }

  const frame = (reason: SignalUnavailable): SseEvent => ({ event: "unavailable", data: { ...reason, simulated: false, provider } });
  const only = (code: SignalCode) => {
    let told = false;
    return sseResponse(req.signal, guard, () => told ? null : (told = true, [frame(signalUnavailable("logs", code, displayName))]));
  };
  if (!connection) return only("connection_missing");
  const revision = env.deployedRevisionId ? q.revision(env.deployedRevisionId) : undefined;
  if (!revision || revision.projectId !== env.projectId) return only("not_deployed");
  if (connection.provider !== "aws") return only("provider_unsupported");
  const manifest = await revisionManifestAsync(revision.id);
  if (!manifest) return only("not_recorded");
  if (!runningNodes(manifest).some((n) => n.nodeType === "service" && n.id === serviceId)) throw new ApiError("Service is not in the deployed revision.", 404);

  const deployments = db().deployments.filter((d) => d.environmentId === env.id);
  const tail = createLiveTail(liveRequest({ workspaceId: workspace.id, actor: await resolveActor(req), environment: env, revisionId: revision.id, manifest }), serviceId, {
    after: intParam(req, "after", -1, { min: -1, max: Number.MAX_SAFE_INTEGER }),
    notBefore: revisionStart(deployments, env.id, revision.id),
    attribute: (at) => revisionAt(deployments, env.id, at),
  });
  return sseResponse(req.signal, guard, async () => {
    const step = await tail();
    if (step.unavailable) return [frame(step.unavailable)];
    return step.lines.map((l): SseEvent => ({ event: "log", id: l.seq, data: { ...l, simulated: false, provider } }));
  });
});
