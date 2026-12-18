import { describe, expect, it, vi } from "vitest";
import { contentHash, Manifest, type Project } from "@/lib/domain/types";
import { createGithubBuildDraftReview } from "@/lib/sources/github/build-draft";
import type { SourceInspection, SourceInspectionRequest } from "@/lib/sources/github/inspect";
import type { ProjectRepositorySource } from "@/lib/sources/github/project-source";

const oldSha = "1".repeat(40), newSha = "2".repeat(40), newDigest = "d".repeat(64);
const scope = { workspaceId: "team-a", projectId: "demo-project", serviceId: "web-service" };
const manifest = Manifest.parse({
  version: 1,
  services: [{
    id: scope.serviceId, name: "web", kind: "web", port: 8080,
    source: { type: "git", repo: "https://github.com/acme/site", ref: oldSha, dockerfile: "apps/web/Dockerfile",
      contextDir: "apps/web", contextDigest: "a".repeat(64) },
    env: [{ key: "PORT", value: "8080" }],
  }, {
    id: "service-2", name: "redis", kind: "worker", source: { type: "image", image: "redis:8" },
  }],
});
const attached = {
  projectId: scope.projectId, bindingId: "github-1", repositoryId: 101, repository: "acme/site",
  ref: "production", root: "apps/web", contextDir: "apps/web", version: 7, revoked: false,
} satisfies ProjectRepositorySource;
const candidate = { root: "apps/web", strategy: "dockerfile", dockerfile: "apps/web/Dockerfile", needsDockerfile: false, confidence: "high", note: "" } as const;
function inspection(commit = newSha, proofDigest = newDigest): SourceInspection {
  return {
    owner: "acme", repo: "site", repositoryId: 101, bindingId: "github-1", bindingVersion: 3, viaBinding: true,
    commitSha: commit, candidates: [candidate], selected: candidate, monorepo: true, truncated: false, unknowns: [],
    buildSource: { repo: "acme/site", ref: commit, dockerfile: "apps/web/Dockerfile", contextDir: "apps/web", contextDigest: proofDigest },
    execution: "static_only", plan: {} as SourceInspection["plan"],
  };
}
function setup() {
  const project: Project = { id: scope.projectId, workspaceId: scope.workspaceId, name: "Site", slug: "site",
    workingManifest: structuredClone(manifest), createdAt: "2026-01-01T00:00:00Z", origin: { type: "blank" } };
  const read = vi.fn(async (): Promise<{ source: ProjectRepositorySource; bindingVersion: number } | null> => ({ source: attached, bindingVersion: 3 }));
  const inspect = vi.fn(async (_input: SourceInspectionRequest) => inspection());
  const repo = createGithubBuildDraftReview({
    readProject: (ws, id) => ws === project.workspaceId && id === project.id ? project : undefined,
    readAttachment: read, inspect,
  });
  const approve = vi.fn(async () => {});
  const write = vi.fn(async () => "recorded");
  const check = async () => {
    const plan = await repo.preview(scope);
    if (plan.kind !== "review") throw Error("fixture must produce a review");
    return plan;
  };
  return { project, read, inspect, approve, write, check, repo };
}

describe("reviewed GitHub build draft source", () => {
  it("reviews installed source, then stages only the pinned commit/context on the selected service through the named draft write", async () => {
    const f = setup();
    const review = await f.check();
    expect(review).toMatchObject({ before: { ref: oldSha }, pinned: { ref: newSha, contextDigest: newDigest }, trackedRef: "production" });
    expect(f.inspect).toHaveBeenCalledWith(expect.objectContaining({
      owner: "acme", repo: "site", workspaceId: "team-a", ref: "production", accessKind: "installed", root: "apps/web", contextDir: "apps/web",
    }));
    expect(f.write).not.toHaveBeenCalled();
    expect(await f.repo.stage(scope, review, f.approve, f.write)).toBe("recorded");
    const edited = { ...manifest, services: [{ ...manifest.services[0], source: {
      ...manifest.services[0].source, ref: newSha, contextDigest: newDigest,
    } }, manifest.services[1]] };
    expect(f.approve).toHaveBeenCalledOnce();
    expect(f.inspect).toHaveBeenCalledTimes(2);
    expect(f.write).toHaveBeenCalledExactlyOnceWith({ projectId: scope.projectId, manifest: edited, expectedHash: contentHash(manifest) });
    expect(f.project.workingManifest).toEqual(manifest);
  });

  it.each(["advanced commit", "different proof"] as const)("does not save when the reviewed ref returns a %s", async (reason) => {
    const f = setup(); const plan = await f.check();
    f.inspect.mockResolvedValueOnce(reason === "advanced commit" ? inspection("3".repeat(40)) : inspection(newSha, "c".repeat(64)));
    await expect(f.repo.stage(scope, plan, f.approve, f.write)).rejects.toMatchObject({ code: "conflict" });
    expect(f.approve).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
  });

  it("doesn't inspect a foreign project or a service that isn't a matching GitHub draft web service", async () => {
    const f = setup();
    await expect(f.repo.preview({ ...scope, workspaceId: "team-b" })).rejects.toMatchObject({ code: "refused" });
    expect((await f.repo.preview({ ...scope, serviceId: "service-2" })).kind).toBe("blocked");
    expect(f.inspect).not.toHaveBeenCalled();
    expect(f.write).not.toHaveBeenCalled();
  });

  it("does not overwrite a concurrent draft edit, even while authority is being refreshed", async () => {
    const f = setup(); const plan = await f.check();
    f.approve.mockImplementationOnce(async () => { f.project.workingManifest.services[0].port = 9090; });
    await expect(f.repo.stage(scope, plan, f.approve, f.write)).rejects.toMatchObject({ code: "conflict" });
    expect(f.write).not.toHaveBeenCalled();
  });

  it("fails closed if the source is detached after review or revoked after rechecking", async () => {
    const f = setup(); const plan = await f.check();
    f.read.mockResolvedValueOnce(null);
    await expect(f.repo.stage(scope, plan, f.approve, f.write)).rejects.toMatchObject({ code: "conflict" });
    f.read.mockResolvedValueOnce({ source: attached, bindingVersion: 3 })
      .mockResolvedValueOnce({ source: attached, bindingVersion: 3 })
      .mockResolvedValueOnce({ source: { ...attached, revoked: true }, bindingVersion: 4 });
    await expect(f.repo.stage(scope, plan, f.approve, f.write)).rejects.toMatchObject({ code: "conflict" });
    expect(f.write).not.toHaveBeenCalled();
  });

  it("won't stage a draft after fresh authority is refused", async () => {
    const f = setup(); const plan = await f.check();
    f.approve.mockRejectedValueOnce(new Error("current role insufficient"));
    await expect(f.repo.stage(scope, plan, f.approve, f.write)).rejects.toThrow("current role insufficient");
    expect(f.write).not.toHaveBeenCalled();
  });

  it("blocks a missing Dockerfile rather than staging a guessed source or presenting it as built", async () => {
    const f = setup();
    f.inspect.mockResolvedValueOnce({ ...inspection(), buildSource: undefined, selected: undefined, candidates: [] });
    expect(await f.repo.preview(scope)).toMatchObject({ kind: "blocked", reason: expect.stringMatching("No supported Dockerfile") });
    expect(f.write).not.toHaveBeenCalled();
  });

  it("reports an already current draft without calling the draft writer again", async () => {
    const f = setup();
    const s = f.project.workingManifest.services[0];
    if (s.source.type !== "git") throw Error("fixture");
    s.source.ref = newSha; s.source.contextDigest = newDigest;
    const status = await f.repo.preview(scope);
    expect(status.kind).toBe("current");
    if (status.kind !== "current") throw Error("fixture");
    await expect(f.repo.stage(scope, status, f.approve, f.write)).rejects.toMatchObject({ code: "conflict" });
    expect(f.write).not.toHaveBeenCalled();
  });
});
