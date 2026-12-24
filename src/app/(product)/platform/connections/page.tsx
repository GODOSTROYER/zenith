/** Connection administration: create, verify, rotate and revoke for every supported provider. */
import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import { loadPage } from "../_lib/loaders";
import { Cloud } from "lucide-react";
import { PageState } from "../_components/page-state";
import { PlatformLinkButton, PlatformPage } from "../_components/platform-page";
import { listConnections } from "@/lib/connections/service";
import { ConnectionAdmin } from "./connection-admin";
export const dynamic = "force-dynamic";
export default async function ConnectionsPage() {
  const result = await loadPage(async (context) =>
    listConnections({ workspaceId: context.workspaceId, actor: { type: "user", id: context.principal.id, name: context.principal.name } }));
  // "Connect AWS" has no Settings entry of its own; the header action keeps it one step away.
  const header = { title: "Cloud connections", meta: "Provider connections Zenith uses to plan and change your infrastructure.", actions: <PlatformLinkButton href="/platform/connections/aws" icon={<Cloud />}>Connect AWS</PlatformLinkButton> };
  if ("error" in result) return <PlatformPage {...header}><PageState {...result} /></PlatformPage>;
  return <PlatformPage {...header} evidence>
    <ConnectionAdmin awsOnly={awsPrivateBetaEnabled()} workspaceId={result.context.workspaceId} viewerRole={result.context.role} initial={result.data} />
  </PlatformPage>;
}
