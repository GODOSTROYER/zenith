/** GitHub source binding: the workspace's one bound repository, why access stopped, bind/unbind and static inspection. */
import { platformDb } from "@/lib/controlplane/db/open";
import { createGithubSourceStore } from "@/lib/sources/github/store";
import { db } from "@/lib/db/store";
import { loadPage } from "../_lib/loaders";
import { publicData } from "../_lib/read-models";
import { PageState } from "../_components/page-state";
import { SourcePanel, type SourceBindingView } from "./source-panel";
export const dynamic = "force-dynamic";
export default async function SourcePage() {
  const result = await loadPage(async (context) => {
    const state = await createGithubSourceStore(await platformDb()).getState(context.workspaceId);
    const view: SourceBindingView | null = state ? {
      owner: state.binding.owner, repo: state.binding.repo, version: state.binding.version,
      state: state.revoked ? "revoked" : "connected", revokedReason: state.revokedReason,
    } : null;
    // Apply targets: this workspace's projects, names and slugs only.
    const projects = db().projects.filter((p) => p.workspaceId === context.workspaceId)
      .map((p) => ({ id: p.id, name: publicData(p.name), slug: p.slug }));
    return { view, projects };
  });
  if ("error" in result) return <PageState {...result} />;
  return <div className="space-y-5"><h1 className="app-page-title">GitHub source</h1>
    <SourcePanel workspaceId={result.context.workspaceId} viewerRole={result.context.role} initial={result.data.view} projects={result.data.projects} />
  </div>;
}
