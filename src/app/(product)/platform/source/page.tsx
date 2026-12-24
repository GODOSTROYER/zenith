/** Workspace repository grants and the shared source-inspection entry point, with the
 * deploy plan and Apply-to-project targets (this workspace's projects, names and slugs only). */
import { db } from "@/lib/db/store";
import { loadPage } from "../_lib/loaders";
import { publicData } from "../_lib/read-models";
import { PageState } from "../_components/page-state";
import { PlatformPage } from "../_components/platform-page";
import { SourcePanel } from "./source-panel";
export const dynamic = "force-dynamic";
export default async function SourcePage({ searchParams }: { searchParams?: Promise<{ discovery?: string }> }) {
  const query = searchParams ? await searchParams : {};
  const result = await loadPage(async (context) => db().projects.filter((p) => p.workspaceId === context.workspaceId)
    .map((p) => ({ id: p.id, name: publicData(p.name), slug: p.slug })));
  const header = { title: "Repository connections", meta: "Choose which code Zenith can read, inspect it, and manage access as your projects change." };
  if ("error" in result) return <PlatformPage {...header}><PageState {...result} /></PlatformPage>;
  const discovery = typeof query.discovery === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(query.discovery) ? query.discovery : undefined;
  return <PlatformPage {...header}>
    <SourcePanel workspaceId={result.context.workspaceId} viewerRole={result.context.role} discoverySession={discovery} projects={result.data} />
  </PlatformPage>;
}
