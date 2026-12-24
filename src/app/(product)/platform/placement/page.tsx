/** Workspace-scoped project/environment choices. Planning is requested on
 * demand; this page never changes provider connections on load. */
import type { Metadata } from "next";
import { db, runInStoreScope } from "@/lib/db/store";
import { currentWorkspace } from "@/lib/server/context";
import { v1View } from "@/lib/resources/upgrade";
import { isSimulatedProvider } from "@/components/cost/cost-provenance";
import { computeMinimumFor } from "@/components/placement/compute-request";
import { Callout } from "@/components/ui/callout";
import { PlatformPage } from "../_components/platform-page";
import { PlacementPlanner, type PlacementProject } from "./placement-planner";

const HEADER = { title: "Placement", meta: <span className="block max-w-[70ch]">Where should this run? Compare your working manifest across clouds, then choose one for an environment. Every step shows its plan and cost before anything is saved.</span> };

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Placement" };

export default async function PlacementPage() {
  return runInStoreScope(async () => {
    const workspace = await currentWorkspace();
    if (!workspace) return <PlatformPage {...HEADER}><Callout tone="info" title="No workspace yet">Choose a workspace before planning placement.</Callout></PlatformPage>;
    const data = db();
    const projects: PlacementProject[] = data.projects.filter((p) => p.workspaceId === workspace.id).map((p) => {
      let services: { name: string; size: string; replicas: number }[] = [];
      try {
        services = v1View(p.workingManifest).services.filter((s) => (s.ownership ?? "managed") === "managed").map((s) => ({ name: s.name, size: s.size, replicas: s.replicas }));
      } catch { /* an invalid working copy still compares the smallest VM */ }
      return {
        id: p.id, name: p.name, slug: p.slug,
        minimum: computeMinimumFor(services),
        environments: data.environments.filter((e) => e.projectId === p.id).map((e) => {
          const connection = data.connections.find((c) => c.id === e.connectionId && c.workspaceId === workspace.id);
          return {
            id: e.id, name: e.name, class: e.class,
            simulated: isSimulatedProvider(connection?.provider ?? "sandbox"),
            ...(e.managementMode ? { managementMode: e.managementMode } : {}),
            ...(e.target ? { target: { provider: e.target.provider, region: e.target.region } } : {}),
          };
        }),
      };
    });
    return <PlatformPage {...HEADER}><PlacementPlanner workspaceId={workspace.id} projects={projects} /></PlatformPage>;
  });
}
