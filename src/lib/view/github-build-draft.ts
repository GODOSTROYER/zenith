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
