/** What an import records and what a confirmation covers. Mocked GitHub HTTP, synthetic archives, PGlite. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openPlatformDb, type PlatformDbHandle } from "@/lib/controlplane/db";
import { Manifest } from "@/lib/domain/types";
import { acknowledgeImport, importSourceDigest, listImportReviews, recordImportReview } from "@/lib/sources/github/import-review";
import { createGithubSourceInspector, type SourceInspection } from "@/lib/sources/github/inspect";
import type { GitSource } from "@/lib/view/github-build-draft";
import type { ImportFindings } from "@/lib/view/setup-import-review";
import { FIXTURE_COMMIT, githubRepository } from "./github-fixture-repos";

let db: PlatformDbHandle;
beforeAll(async () => { db = await openPlatformDb({ kind: "pglite", migrate: true }); }, 60_000);
afterAll(async () => { await db?.close(); });

const source: GitSource = { type: "git", repo: "https://github.com/acme/app", ref: FIXTURE_COMMIT, dockerfile: "apps/web/Dockerfile", contextDir: "apps/web", contextDigest: "a".repeat(64) };
const draft = (id: string, env: string[] = []) => ({ id, workspaceId: "ws", workingManifest: Manifest.parse({ version: 1, services: [
  { id: "web", name: "web", kind: "web", port: 8080, healthPath: "/healthz", source, env: env.map((key) => ({ key, value: "x" })) }] }) });
const inspection = (importFindings: ImportFindings, over: Partial<SourceInspection> = {}) => async (): Promise<SourceInspection> => ({
  owner: "acme", repo: "app", repositoryId: 99, commitSha: FIXTURE_COMMIT, viaBinding: true, bindingId: "b", bindingVersion: 1, candidates: [], monorepo: true, truncated: false, unknowns: [],
  buildSource: { repo: "acme/app", ref: FIXTURE_COMMIT, dockerfile: "apps/web/Dockerfile", contextDir: "apps/web", contextDigest: "a".repeat(64) }, importFindings, execution: "static_only", plan: {} as never, ...over });
const findings = (names: string[]): ImportFindings => ({ format: "zenith.github-import.v1", port: { value: 8080, evidence: [] }, healthPath: { value: "/healthz", evidence: [] },
  envVars: names.map((name) => ({ name, classification: "config", evidence: [] })), datastores: [], migrations: [], context: { basis: "copy_sources", evidence: [] }, risks: [], unknowns: [], truncated: false });

describe("an app folder named by the browser", () => {
  const inspect = (extra: object) => createGithubSourceInspector({ db: async () => db, fetchImpl: githubRepository("monorepo", { private: false }).impl as typeof fetch, env: {}, retry: { sleep: async () => undefined } as never })(
    { workspaceId: "ws", owner: "acme", repo: "app", ref: FIXTURE_COMMIT, detail: true, dockerfile: "apps/web/Dockerfile", contextDir: "apps/web", ...extra });
  it("control: the real folder reports the variable and the database the code uses", async () => {
    const out = await inspect({ root: "apps/web" });
    expect(out.importFindings!.envVars.map((v) => v.name)).toContain("DATABASE_URL");
    expect(out.importFindings!.datastores.map((d) => d.kind)).toContain("postgres");
  });
  it("refuses a folder that does not exist instead of reporting an app with no variables or data stores", async () => {
    await expect(inspect({ root: "apps/nowhere" })).rejects.toMatchObject({ name: "GithubSourceError" });
  });
});

describe("a confirmation", () => {
  const names = Array.from({ length: 14 }, (_, i) => `VAR_${String.fromCharCode(65 + i)}`);
  const reviewOf = async (project: ReturnType<typeof draft>) => (await listImportReviews(db, project)).services[0];
  it("does not cover a variable that lost its value after the confirmation", async () => {
    // The code reads 15 variables and the draft supplies VAR_M, so 14 have no value; the question names the first 12.
    const before = draft("p1", ["VAR_M"]), all = [...names, "VAR_O"];
    await recordImportReview(db, { project: before, serviceId: "web", branch: "main", root: "apps/web", actorId: "admin" }, inspection(findings(all)));
    await acknowledgeImport(db, { project: before, serviceId: "web", digest: (await reviewOf(before)).acknowledgementDigest, actorId: "admin" });
    expect((await reviewOf(before)).acknowledged).toBeDefined();
    // The draft now supplies VAR_N instead, so VAR_M has no value any more and nobody was asked about it.
    expect((await reviewOf(draft("p1", ["VAR_N"]))).acknowledged).toBeUndefined();
  });
  it("control: a new commit needs a new confirmation", () => {
    expect(importSourceDigest({ ...source, ref: "b".repeat(40) })).not.toBe(importSourceDigest(source));
    expect(importSourceDigest({ ...source, dockerfile: "apps/web/Dockerfile.dev" })).not.toBe(importSourceDigest(source));
  });
});
