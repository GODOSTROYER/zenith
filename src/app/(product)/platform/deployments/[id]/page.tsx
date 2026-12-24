/** A legacy product deployment through the same journey projection as a platform operation. */
import Link from "next/link";
import { JourneyLive } from "../../_components/journey-live";
import { PageState } from "../../_components/page-state";
import { PlatformPage, TEXT_LINK } from "../../_components/platform-page";
import { loadDeployment } from "../../_lib/loaders";
import { projectLegacyDeployment, type LegacyDeploymentLike } from "@/lib/platform/operator-journey";
import { LegacyCancel } from "./legacy-cancel";
export const dynamic = "force-dynamic";
export default async function DeploymentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const result = await loadDeployment(id);
  const back = { href: "/platform", label: "Operations" };
  if ("error" in result) return <PlatformPage back={back} title="Deployment"><PageState {...result} /></PlatformPage>;
  const { data, context } = result;
  const dep = data.deployment as unknown as LegacyDeploymentLike & { changeSummary?: string; createdAt: string };
  const view = projectLegacyDeployment(dep, data.linked);
  return <PlatformPage back={back} title="Deployment" meta={dep.changeSummary} evidence className="space-y-6">
    <JourneyLive workspaceId={context.workspaceId} target={{ kind: "legacy_deployment", deploymentId: dep.id, operationId: dep.operationId }} initial={view} />
    {dep.executor !== "workflow" && view.cancel.available && <LegacyCancel deploymentId={dep.id} canCancel={context.role === "editor" || context.role === "admin"} />}
    {dep.operationId && <p className="text-[14px] text-ink-mute">The control plane records this deployment as an operation. <Link className={`font-medium ${TEXT_LINK}`} href={`/platform/operations/${encodeURIComponent(dep.operationId)}`}>Review its plan, approvals and timeline</Link>.</p>}
  </PlatformPage>;
}
