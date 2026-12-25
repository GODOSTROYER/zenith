/**
 * Per-service health for an environment.
 *
 * Sandbox: the generator, labelled `simulated`. AWS: what ECS and the load
 * balancer answer now, through the credential broker's observe role. Anything
 * else, and any read that did not answer, returns no status and a reason. A
 * generated status is never served for infrastructure somebody is running.
 */
import { q, revisionManifestAsync } from "@/lib/db/store";
import { logsimModule } from "@/lib/server/boot";
import { requireWorkspace, resolveActor, route, scopedEnvironment } from "@/lib/server/context";
import { liveHealth } from "@/lib/observability/live";
import { liveRequest, providerName } from "@/lib/observability/live-scope";
import { runningNodes } from "@/lib/view/project-views-model";
import { signalUnavailable, type SignalCode } from "@/lib/view/project-views-signals";

export const dynamic = "force-dynamic";

export const GET = route<{ envId: string }>(async (req, { envId }) => {
  // Bound to the caller's workspace through the owning project. An environment
  // id from another tenant answers the same 404 as one that never existed.
  const env = scopedEnvironment(envId);
  const workspace = requireWorkspace();

  const found = q.connection(env.connectionId);
  const connection = found?.workspaceId === workspace.id ? found : undefined;
  const displayName = connection ? providerName(connection.provider) : "No provider";
  const logsim = await logsimModule();
  /** who this environment actually deploys through, so nothing is misattributed */
  const base = { environmentId: env.id, provider: { id: connection?.provider ?? "none", displayName } };

  if (logsim.simulatesEnvironment(env.id)) return {
    ...base,
    simulated: true,
    generatedBy: "Zenith's log simulator, from the deployed revision",
    unavailable: null,
    services: logsim.environmentHealth?.(env.id) ?? {},
  };

  const real = { ...base, simulated: false, generatedBy: null };
  const none = (code: SignalCode) => ({ ...real, unavailable: signalUnavailable("health", code, displayName), services: {} });
  if (!connection) return none("connection_missing");
  const revision = env.deployedRevisionId ? q.revision(env.deployedRevisionId) : undefined;
  if (!revision || revision.projectId !== env.projectId) return none("not_deployed");
  if (connection.provider !== "aws") return none("provider_unsupported");
  const manifest = await revisionManifestAsync(revision.id);
  if (!manifest) return none("not_recorded");

  const services = runningNodes(manifest).filter((n) => n.nodeType === "service" && n.kind !== "static" && n.ownership === "managed").map((n) => n.id);
  if (!services.length) return { ...real, unavailable: null, services: {} };
  const answer = await liveHealth(liveRequest({ workspaceId: workspace.id, actor: await resolveActor(req), environment: env, revisionId: revision.id, manifest }), services);
  if (!answer.ok) return { ...real, observedAt: answer.readAt, unavailable: answer.reason, services: {} };
  return {
    ...real,
    revisionId: revision.id,
    observedAt: answer.readAt,
    unavailable: null,
    services: answer.value.services,
    /** deployed services with no answer: their status is unknown, not healthy */
    unknown: answer.value.unknown,
  };
});
