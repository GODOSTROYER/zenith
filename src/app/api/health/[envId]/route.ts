/** Per-service health, not a provider probe. Only an explicit local Sandbox can simulate it. */
import { q } from "@/lib/db/store";
import { environmentHealth } from "@/lib/logsim";
import { sandboxReadback } from "@/lib/observability/sandbox-readback";
import { getProvider, providerRegistry } from "@/lib/providers/types";
import { ApiError, requireWorkspace, route, scopedEnvironment } from "@/lib/server/context";

export const dynamic = "force-dynamic";

export const GET = route<{ envId: string }>({ workspaceRole: "viewer" }, async (req, { envId }) => {
  const env = scopedEnvironment(envId);
  const workspace = requireWorkspace();
  const expected = req.nextUrl.searchParams.getAll("rev");
  if (expected.length > 1) throw new ApiError("Specify only one revision.", 400);
  if (expected.length && expected[0] !== env.deployedRevisionId)
    throw new ApiError("The selected revision is no longer deployed.", 409);

  const connection = q.connection(env.connectionId);
  const scopedConnection = connection?.workspaceId === workspace.id ? connection : undefined;
  const providerId = scopedConnection?.provider;
  const base = {
    environmentId: env.id,
    revisionId: env.deployedRevisionId ?? null,
    provider: { id: providerId ?? "unknown", displayName: providerId && providerRegistry().has(providerId) ? getProvider(providerId).displayName : providerId ?? "Unknown provider" },
  };
  const read = env.deployedRevisionId && scopedConnection && (scopedConnection.revokedAt || scopedConnection.status!=="healthy")
    ? {state:"unavailable" as const,message:"No current local simulator record is available."} : sandboxReadback(workspace.id, env);
  if (read.state !== "simulated") return {
    ...base, state: read.state, source: null, simulated: false, generatedBy: null, services: {},
    message: read.state === "not_deployed" ? read.message : read.message + " Runtime health is unknown.",
  };

  return {
    ...base, state: "simulated", source: "local_sandbox", simulated: true,
    generatedBy: "Local Sandbox simulator", generatedAt: new Date().toISOString(),
    sampleScope:{workspaceId:workspace.id,projectId:env.projectId,connectionId:env.connectionId},
    message: "Local Sandbox simulation. No running service was measured.",
    services: environmentHealth(env.id),
  };
});
