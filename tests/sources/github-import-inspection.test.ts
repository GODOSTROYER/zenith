/** What an import inspection returns for real repository shapes. Mocked GitHub HTTP and synthetic archives only. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openPlatformDb, type PlatformDbHandle } from "@/lib/controlplane/db";
import { snapshotFromFiles } from "@/lib/analysis";
import { suggestContext, textsFor } from "@/lib/sources/github/findings";
import { createGithubContextVerifier, createGithubSourceInspector } from "@/lib/sources/github/inspect";
import { FIXTURE_COMMIT, githubRepository, type FixtureKind } from "./github-fixture-repos";

let db: PlatformDbHandle;
beforeAll(async () => { db = await openPlatformDb({ kind: "pglite", migrate: true }); }, 60_000);
afterAll(async () => { await db?.close(); });
const using = (kind: FixtureKind) => {
  const github = githubRepository(kind, { private: false });
  const deps = { db: async () => db, fetchImpl: github.impl as typeof fetch, env: {}, retry: { sleep: async () => undefined } as never };
  return { inspect: (extra: object = {}) => createGithubSourceInspector(deps)({ workspaceId: "ws", owner: "acme", repo: "app", ref: "main", detail: true, ...extra }), verify: createGithubContextVerifier(deps) };
};

describe("import inspection", () => {
  it("offers both Dockerfiles of a monorepo and asks which app when none is chosen", async () => {
    const out = await using("monorepo").inspect();
    expect(out.dockerfiles).toEqual(["apps/api/Dockerfile", "apps/api/Dockerfile.dev", "apps/web/Dockerfile"]);
    expect(out.candidates.map(c => [c.root, c.dockerfile])).toEqual([["apps/api", "apps/api/Dockerfile"], ["apps/web", "apps/web/Dockerfile"]]);
    expect(out.selected).toBeUndefined();
    expect(out.buildSource).toBeUndefined();
    expect(out.importFindings).toBeUndefined();
  });

  it("carries each app's folder, port, health path and variables with the file and line they came from", async () => {
    const { inspect, verify } = using("monorepo");
    const web = await inspect({ root: "apps/web" });
    expect(web.buildSource).toMatchObject({ repo: "acme/app", ref: FIXTURE_COMMIT, dockerfile: "apps/web/Dockerfile", contextDir: "apps/web" });
    expect(web.suggestedContext).toEqual({ dir: "apps/web", basis: "copy_sources", evidence: [{ path: "apps/web/Dockerfile", line: 3 }] });
    expect(web.importFindings).toMatchObject({ port: { value: 8080 }, healthPath: { value: "/healthz" }, datastores: [{ kind: "postgres", supported: true }] });
    expect(web.importFindings!.port!.evidence).toContainEqual({ path: "apps/web/Dockerfile", line: 4 });
    expect(web.importFindings!.healthPath!.evidence).toContainEqual({ path: "apps/web/server.js", line: 5 });
    expect(web.importFindings!.envVars).toEqual([{ name: "DATABASE_URL", classification: "secret", evidence: [{ path: "apps/web/server.js", line: 4 }] }]);
    expect(JSON.stringify(web.importFindings)).not.toContain("apps/api");

    // This Dockerfile copies from the repository root, so its own folder would not build.
    const api = await inspect({ root: "apps/api" });
    expect(api.buildSource).toMatchObject({ dockerfile: "apps/api/Dockerfile", contextDir: "" });
    expect(api.suggestedContext?.basis).toBe("copy_sources");
    expect(api.importFindings).toMatchObject({ port: { value: 9000 }, envVars: [{ name: "STRIPE_SECRET_KEY" }] });
    // Build admission re-derives the same digest from the same commit, folder and Dockerfile.
    for (const source of [web.buildSource!, api.buildSource!])
      expect(await verify({ workspaceId: "ws", repository: source.repo, commitSha: source.ref, contextDir: source.contextDir, dockerfile: source.dockerfile, contextDigest: source.contextDigest })).toBe(true);
    expect(await verify({ workspaceId: "ws", repository: "acme/app", commitSha: FIXTURE_COMMIT, contextDir: "", dockerfile: "apps/web/Dockerfile", contextDigest: web.buildSource!.contextDigest })).toBe(false);
  });

  it("uses the Dockerfile and build folder a person chose, and reads the port from that file", async () => {
    const { inspect } = using("monorepo");
    const out = await inspect({ root: "apps/api", dockerfile: "apps/api/Dockerfile.dev", contextDir: "apps/api" });
    expect(out.selected).toMatchObject({ root: "apps/api", strategy: "dockerfile", dockerfile: "apps/api/Dockerfile.dev" });
    expect(out.buildSource).toMatchObject({ dockerfile: "apps/api/Dockerfile.dev", contextDir: "apps/api" });
    expect(out.importFindings).toMatchObject({ port: { value: 9100, evidence: [{ path: "apps/api/Dockerfile.dev", line: 2 }] }, context: { basis: "chosen" } });
    await expect(inspect({ root: "apps/api", dockerfile: "apps/api/index.js" })).rejects.toMatchObject({ name: "GithubSourceError" });
    await expect(inspect({ root: "apps/api", dockerfile: "../Dockerfile" })).rejects.toMatchObject({ code: "invalid" });
  });

  it("keeps the exact folder older callers asked for when they don't ask for import detail", async () => {
    const out = await using("monorepo").inspect({ detail: undefined, root: "apps/web" });
    expect(out.buildSource).toMatchObject({ contextDir: "" });
    expect(out).not.toHaveProperty("importFindings");
    expect(out).not.toHaveProperty("dockerfiles");
  });

  it("returns nothing to build for a repository without a Dockerfile, and names an empty one", async () => {
    const plain = await using("no-dockerfile").inspect();
    expect(plain).toMatchObject({ dockerfiles: [], selected: { strategy: "buildpack" } });
    expect(plain.buildSource).toBeUndefined(); expect(plain.importFindings).toBeUndefined();
    await expect(using("empty").inspect()).rejects.toMatchObject({ detail: expect.stringContaining("no commits in acme/app"), failure: { reason: "empty" } });
  });
});

describe("build folder suggestion", () => {
  const at = (files: Record<string, string>) => snapshotFromFiles(Object.entries(files).map(([path, content]) => ({ path, content })));
  it("calls a guess a guess when the Dockerfile doesn't settle it", () => {
    const copyAll = at({ "apps/web/Dockerfile": "FROM node\nCOPY . .\n", "apps/web/package.json": "{}", "package.json": "{}" });
    expect(suggestContext(copyAll, "apps/web", "apps/web/Dockerfile")).toMatchObject({ dir: "apps/web", basis: "convention" });
    const both = at({ "apps/web/Dockerfile": "FROM node\nCOPY package.json .\n", "apps/web/package.json": "{}", "package.json": "{}" });
    expect(suggestContext(both, "apps/web", "apps/web/Dockerfile")).toMatchObject({ dir: "apps/web", basis: "convention" });
  });
  it("ignores stage copies and leaves nothing to guess in a single-app repository", () => {
    const one = at({ Dockerfile: "FROM node AS a\nCOPY --from=a /x /y\nCOPY . .\n", "package.json": "{}" });
    expect(suggestContext(one, "", "Dockerfile")).toMatchObject({ dir: "", basis: "copy_sources" });
  });
  it("keeps only the sentences about this app", () => {
    expect(textsFor(["No Dockerfile at apps/api: x", "The port of web (apps/web) is unknown.", "The archive is large."], "apps/web", ["apps/web", "apps/api"]))
      .toEqual(["The port of web (apps/web) is unknown.", "The archive is large."]);
  });
});
