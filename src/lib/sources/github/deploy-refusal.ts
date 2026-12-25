/**
 * The import rules a deployment has to pass, as one sentence a plan renders in `blocked` and execute refuses with.
 * Deploy planning and the workflow proposal call it with the manifest they are about to build.
 */
import type { Sql } from "@/lib/controlplane/types";
import type { Changeset, Project } from "@/lib/domain/types";
import { singleRepositoryViolation } from "@/lib/view/setup-repository-rule";
import { importDeployBlock } from "./import-review";

export const SOURCE_CHECK_UNAVAILABLE = "Zenith couldn't check the repository these services build from, so nothing was deployed. Try again in a minute.";

export interface SourceDeployInput {
  project: Pick<Project, "id" | "workspaceId">;
  /** What will be built: the draft for a deploy, the recorded revision for a retry. */
  manifest: Project["workingManifest"];
  /** Only services this change creates or updates are built, so only their open points hold it. */
  items: readonly Pick<Changeset["items"][number], "nodeId" | "op">[];
}

/** Why this deployment may not build from its sources, or undefined. An unreadable record refuses. */
export async function sourceDeployRefusal(openDb: () => Promise<Sql>, { project, manifest, items }: SourceDeployInput): Promise<string | undefined> {
  const changed = new Set(items.filter(i => i.op !== "delete").map(i => i.nodeId));
  const building = manifest.services.filter(s => s.ownership === "managed" && s.source.type === "git" && changed.has(s.id)).map(s => s.id);
  if (!building.length) return undefined;
  const mixed = singleRepositoryViolation(manifest);
  if (mixed) return mixed;
  try {
    return await importDeployBlock(await openDb(), { id: project.id, workspaceId: project.workspaceId, workingManifest: manifest }, building);
  } catch { return SOURCE_CHECK_UNAVAILABLE; }
}
