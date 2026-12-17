import { z } from "zod";
import { notFound } from "@/lib/capabilities/errors";
import { platformBroker } from "@/lib/capabilities/platform";
import { repos } from "@/lib/controlplane/db";
import { assertManagedProvider, requireManagedEnvironment } from "@/lib/managed-serving/access";
import { parseGatewayAllowlist, probeClaim, publicProbePorts, runLimitedProbe } from "@/lib/managed-serving/public-probe";
import { assertBrowserSession } from "../../../../_lib/browser";
import { parseWith, platformRoute, readJson } from "../../../../_lib/http";
import { domainDeps } from "../../../../_lib/managed";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const Body = z.object({ domainId: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/) }).strict();

export const POST = platformRoute<{ id: string }>(async (req, { id }) => {
  const caller = await assertBrowserSession(req);
  const scope = { workspaceId: caller.workspaceId, environmentId: id };
  assertManagedProvider(await requireManagedEnvironment((await platformBroker()).deps, caller.principal, scope, "admin"));
  const { domainId } = parseWith(Body, await readJson(req));
  const { baseDomain, sql } = await domainDeps();
  // Both workspace and environment must match before any public observation.
  const claim = await repos.managedServing.getDomain(sql, scope.workspaceId, domainId);
  if (!claim || claim.environmentId !== scope.environmentId) throw notFound();
  const now = new Date();
  const gatewayAddresses = parseGatewayAllowlist(process.env.ZENITH_MANAGED_PUBLIC_PROBE_IPS);
  const result = await runLimitedProbe(caller.workspaceId, () => probeClaim({
    claim, workspaceEnvironmentId: id, baseDomain, gatewayAddresses, now,
    signal: AbortSignal.any([req.signal, AbortSignal.timeout(5000)]),
  }, publicProbePorts));
  return { body: result ?? { domainId, environmentId: id, checkedAt: now.toISOString(), state: "busy" } };
});
