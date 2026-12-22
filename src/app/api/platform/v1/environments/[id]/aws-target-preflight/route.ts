/** Current signed-in workspace admin only. No provider I/O, credential read/issuance, or mutation. */
import { readAwsTargetPreflight } from "@/lib/beta/aws-target-preflight";
import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import { BrokerError, notFound } from "@/lib/capabilities/errors";
import { currentProductRoleResolver } from "@/lib/capabilities/current-product-roles";
import { platformDb, platformDbConfigFromEnv } from "@/lib/controlplane/db/open";
import { db } from "@/lib/db/store";
import { requireWorkspace } from "@/lib/server/workspace";
import { assertBrowserSession } from "../../../_lib/browser";
import { platformRoute } from "../../../_lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = platformRoute<{ id: string }>(async (req, { id }) => {
  const caller = await assertBrowserSession(req, { mutation: false });
  if (!awsPrivateBetaEnabled() || requireWorkspace().id !== caller.workspaceId || !/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw notFound();
  const access = await currentProductRoleResolver().resolve(caller.principal, caller.workspaceId);
  if (access.role === "none") throw notFound();
  if (access.role !== "admin") throw new BrokerError("role_insufficient", "Only a workspace admin can inspect AWS ownership readiness.");
  const data = db();
  const env = data.environments.find(e => e.id === id && data.projects.some(p => p.id === e.projectId && p.workspaceId === caller.workspaceId));
  if (!env) throw notFound(); // foreign and absent have the same response
  const conn = data.connections.find(c => c.id === env.connectionId && c.workspaceId === caller.workspaceId);
  const report = await readAwsTargetPreflight({
    scope: { workspaceId: caller.workspaceId, projectId: env.projectId, environmentId: env.id },
    managementMode: env.managementMode, target: env.target, region: env.region,
    connection: conn && { id: conn.id, platformId: conn.platformConnectionId, provider: conn.provider,
      region: conn.region, revoked: !!conn.revokedAt || conn.status !== "healthy" },
  }, async () => platformDbConfigFromEnv().kind === "postgres" ? platformDb() : null);
  return { body: report };
});
