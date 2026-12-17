import { platformBroker } from "@/lib/capabilities/platform";
import { assertManagedProvider, requireManagedEnvironment } from "@/lib/managed-serving/access";
import { parseGatewayAllowlist } from "@/lib/managed-serving/public-probe";
import { deployedPrivateAddress, readManagedTlsStatus } from "@/lib/managed-serving/view-status";
import { networkStatus } from "@/lib/managed-serving/network-view";
import { callerOf } from "../../../../_lib/principal";
import { platformRoute } from "../../../../_lib/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = platformRoute<{ id: string }>(async (req, { id }) => {
  const caller = await callerOf(req);
  const scope = { workspaceId: caller.workspaceId, environmentId: id };
  assertManagedProvider(await requireManagedEnvironment((await platformBroker()).deps, caller.principal, scope, "member"));
  const service = req.nextUrl.searchParams.get("service");
  const [objects, address] = await Promise.all([
    readManagedTlsStatus(scope),
    deployedPrivateAddress(scope, service && /^[A-Za-z0-9_-]{1,200}$/.test(service) ? service : undefined),
  ]);
  return { body: networkStatus(scope, objects, address, parseGatewayAllowlist(process.env.ZENITH_MANAGED_PUBLIC_PROBE_IPS).length > 0) };
});
