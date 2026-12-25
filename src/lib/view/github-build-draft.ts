/** Browser-safe GitHub build draft projection. It deliberately contains no build or deploy entry point. */
import type { AnyManifest, Service, ServiceSource } from "@/lib/domain/types";

export type GitSource = Extract<ServiceSource, { type: "git" }>;
export interface CheckedBuildSource {
  ref: string;
  dockerfile: string;
  contextDir: string;
  contextDigest: string;
}
export type GithubBuildPreview =
  | { kind: "blocked"; reason: string }
  | {
    kind: "review" | "current";
    serviceId: string;
    repository: string;
    trackedRef: string;
    appRoot: string;
    before: Pick<GitSource, "ref" | "dockerfile" | "contextDir">;
    pinned: CheckedBuildSource;
    draftDigest: string;
    reviewDigest: string;
  };

/** Same coordinate forms as the existing source bundler, with no URL credentials or extras. */
export function githubBuildRepository(value: string): string | undefined {
  const match = /^(?:(?:https:\/\/)?github\.com\/)?([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})\/?$/.exec(value);
  if (!match) return undefined;
  const repo = match[2].replace(/\.git$/, "");
  if (!repo || repo === "." || repo === "..") return undefined;
  return `${match[1].toLowerCase()}/${repo.toLowerCase()}`;
}

export function githubBuildServices(manifest: Pick<AnyManifest, "services">, repository: string): (Service & { source: GitSource })[] {
  const repo = githubBuildRepository(repository);
  return manifest.services.filter((s): s is Service & { source: GitSource } =>
    !!repo && s.ownership === "managed" && s.kind === "web" && s.source.type === "git" && githubBuildRepository(s.source.repo) === repo
  );
}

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
