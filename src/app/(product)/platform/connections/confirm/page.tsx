import { listConnections } from "@/lib/connections/service";
import { loadPage } from "../../_lib/loaders";
import { PageState } from "../../_components/page-state";
import { PlatformPage } from "../../_components/platform-page";
import { ConnectionConfirmation } from "./confirmation";
export const dynamic = "force-dynamic";

export default async function ConfirmConnectionPage() {
  const result = await loadPage(async (context) => listConnections({ workspaceId: context.workspaceId, actor: { type: "user", id: context.principal.id, name: context.principal.name } }));
  const header = { back: { href: "/platform/connections", label: "Cloud connections" }, title: "Review connection change" };
  if ("error" in result) return <PlatformPage {...header}><PageState {...result} /></PlatformPage>;
  return <PlatformPage {...header}>
    <ConnectionConfirmation workspaceId={result.context.workspaceId} viewerRole={result.context.role} connections={result.data} />
  </PlatformPage>;
}
