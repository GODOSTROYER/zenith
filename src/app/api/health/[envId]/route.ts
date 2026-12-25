/**
 * Per-service health for an environment.
 *
 * Only a Sandbox environment is answered by the generator, labelled
 * `simulated`. Any other provider returns no services and an `unavailable`
 * reason until a real source answers: a generated status is never served for
 * infrastructure somebody is actually running.
 */
import { q } from "@/lib/db/store";
import { getProvider, providerRegistry } from "@/lib/providers/types";
import { logsimModule } from "@/lib/server/boot";
import { route, scopedEnvironment } from "@/lib/server/context";
import { signalUnavailable } from "@/lib/view/project-views-signals";

export const dynamic = "force-dynamic";

export const GET = route<{ envId: string }>(async (_req, { envId }) => {
  // Bound to the caller's workspace through the owning project. An environment
  // id from another tenant answers the same 404 as one that never existed.
  const env = scopedEnvironment(envId);

  const providerId = q.connection(env.connectionId)?.provider;
  const displayName = providerId && providerRegistry().has(providerId) ? getProvider(providerId).displayName : providerId ?? "No provider";
  const logsim = await logsimModule();
  const base = { environmentId: env.id, provider: { id: providerId ?? "none", displayName } };

  if (logsim.simulatesEnvironment(env.id)) return {
    ...base,
    simulated: true,
    generatedBy: "Zenith's log simulator, from the deployed revision",
    unavailable: null,
    services: logsim.environmentHealth?.(env.id) ?? {},
  };
  return {
    ...base,
    simulated: false,
    generatedBy: null,
    unavailable: signalUnavailable("health",
      !providerId ? "connection_missing" : !env.deployedRevisionId ? "not_deployed" : "provider_unsupported", displayName),
    services: {},
  };
});
