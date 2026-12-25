/** One source repository per project: the pure rule the draft actions, the attach route and build admission share. */
import type { AnyManifest } from "@/lib/domain/types";
import { githubBuildRepository } from "./github-build-draft";

/** The one form two coordinates of the same repository share: `owner/repo` on GitHub, else the URL without protocol noise. */
export function repositoryIdentity(value: string): string {
  return githubBuildRepository(value) ?? value.trim().toLowerCase().replace(/^[a-z+]+:\/\//, "").replace(/^git@([^:/]+):/, "$1/").replace(/\/+$/, "").replace(/\.git$/, "");
}

export interface RepositoryUse { repository: string; services: { id: string; name: string }[] }

/** Every repository the draft builds from, with the services built from it, in service order. */
export function repositoriesInUse(manifest: Pick<AnyManifest, "services">): RepositoryUse[] {
  const out = new Map<string, RepositoryUse>();
  for (const service of manifest.services) {
    if (service.source.type !== "git") continue;
    const key = repositoryIdentity(service.source.repo);
    const use = out.get(key) ?? { repository: key, services: [] };
    use.services.push({ id: service.id, name: service.name });
    out.set(key, use);
  }
  return [...out.values()];
}

/**
 * Why `repository` cannot join this project, or undefined when it can. A project builds from one source
 * repository; several services may share it. `exceptServiceId` is the service whose own source is being replaced.
 */
export function repositoryConflict(manifest: Pick<AnyManifest, "services">, repository: string, exceptServiceId?: string): string | undefined {
  const wanted = repositoryIdentity(repository);
  const others = repositoriesInUse({ services: manifest.services.filter(s => s.id !== exceptServiceId) }).filter(use => use.repository !== wanted);
  if (!others.length) return undefined;
  const names = others.flatMap(use => use.services.map(s => s.name));
  const listed = names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ");
  return `This project already builds ${listed} from ${others[0].repository}. A project uses one source repository. Remove ${names.length === 1 ? "that service" : "those services"} from the draft first, or create a separate project for ${wanted}.`;
}

/**
 * Build admission's version of the same rule: undefined when every git service in the manifest shares one
 * repository. Admission refuses with this text; it never picks one of the repositories.
 */
export function singleRepositoryViolation(manifest: Pick<AnyManifest, "services">): string | undefined {
  const uses = repositoriesInUse(manifest);
  if (uses.length < 2) return undefined;
  return `This project builds from ${uses.length} repositories (${uses.map(use => `${use.repository}: ${use.services.map(s => s.name).join(", ")}`).join("; ")}). A project uses one source repository, so nothing was built. Remove the services of all but one repository, or move them to a separate project.`;
}
