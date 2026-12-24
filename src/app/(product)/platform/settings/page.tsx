/** Workspace policy comes from the broker; only admins get an editable draft. */
import { loadPolicy } from "../_lib/loaders";
import { PageState } from "../_components/page-state";
import { PlatformPage } from "../_components/platform-page";
import { WorkspacePolicyEditor } from "./policy-editor";
import { MfaControls } from "./mfa-controls";
export const dynamic = "force-dynamic";
export default async function PolicyPage() {
  const result = await loadPolicy();
  const header = { title: "Workspace policy", meta: "Limits and rules that apply to every project in this workspace." };
  if ("error" in result) return <PlatformPage {...header}><PageState {...result} /></PlatformPage>;
  return <PlatformPage {...header}>
    <MfaControls key={result.context.workspaceId} workspaceId={result.context.workspaceId} viewerRole={result.context.role} />
    <WorkspacePolicyEditor key={result.data.version} initial={result.data} viewerRole={result.context.role} />
  </PlatformPage>;
}
