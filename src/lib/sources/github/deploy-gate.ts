/**
 * May this manifest be deployed from its GitHub sources? Decided on the server for the plan, for the click and once more
 * right before a start, from the same records the review page shows. Rollback and teardown do not ask.
 *
 * A project with no service built from GitHub is never affected, and opens no store. Anything that can't be read refuses.
 */
import { revisionManifestAsync } from "@/lib/db/store";
import { diffManifests } from "@/lib/domain/graph";
import { emptyManifest, type AnyManifest } from "@/lib/domain/types";
import { log } from "@/lib/log";
import { githubBuildRepository } from "@/lib/view/github-build-draft";
import { singleRepositoryViolation } from "@/lib/view/setup-repository-rule";

export interface GithubDeployment {
  workspaceId: string;
  projectId: string;
  /** exactly what would be deployed: the reviewed draft, or the saved revision of a deployment that waits */
  manifest: AnyManifest;
  /** what the environment runs now; the services that differ from it need their open points confirmed */
  deployedRevisionId?: string;
}

/** Why the deployment must not start, or undefined. */
export async function githubDeployBlock({ workspaceId, projectId, manifest, deployedRevisionId }: GithubDeployment): Promise<string | undefined> {
  // The same coordinates the source bundler accepts: nothing else can be built from GitHub.
  if (!manifest.services.some((s) => s.ownership === "managed" && s.source.type === "git" && githubBuildRepository(s.source.repo))) return undefined;
  const several = singleRepositoryViolation(manifest);
  if (several) return several;
  try {
    const deployed = (deployedRevisionId ? await revisionManifestAsync(deployedRevisionId) : undefined) ?? emptyManifest();
    const changed = diffManifests(deployed, manifest).items.filter((i) => i.nodeType === "service" && i.op !== "delete").map((i) => i.nodeId);
    const [{ platformDb }, { importDeployBlock }] = await Promise.all([import("@/lib/controlplane/db/open"), import("./import-review")]);
    return await importDeployBlock(await platformDb(), { id: projectId, workspaceId, workingManifest: manifest }, changed);
  } catch (error) {
    log.warn("import check unavailable", { scope: "github-import", workspaceId, projectId, cause: error instanceof Error ? error.name : "unknown" });
    return "What this deployment builds from GitHub could not be checked, so nothing was started. Try again shortly.";
  }
}
