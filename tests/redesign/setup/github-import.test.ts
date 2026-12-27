import { buildCheck, continueBlockedReason, defaultImportTarget, NEW_SERVICE, setupGithubModel, updatableServices } from "@/lib/view/setup-github";
import { importQuestions, importReviewBlock, type ImportFindings, type ImportReviewService } from "@/lib/view/setup-import-review";
import { emptyManifest, type Service } from "@/lib/domain/types";
import type { GitSource } from "@/lib/view/github-build-draft";
import { describe, expect, it, vi } from "vitest";
import { ensureImportSource, forgetGithubProject, rememberGithubProject, resumeGithubProject } from "@/lib/view/github-import";

const target = { projectId: "project", bindingId: "binding", ref: "release", contextDir: "", root: "apps/web" };
const empty = { version: 0, source: null };
const saved = { version: 1, source: target };

describe("recoverable repository import", () => {
  it("reconciles a committed attach after a lost response, and a new client may resume without another attach", async () => {
    let row: {version: number; source: typeof target | null} = empty;
    const read = async () => row;
    const attach = vi.fn(async () => { row = saved; throw new Error("no response"); });
    expect(await ensureImportSource(target, 0, read, attach)).toEqual(saved);
    expect(await ensureImportSource(target, 0, read, attach)).toEqual(saved);
    expect(attach).toHaveBeenCalledTimes(1);
  });
  it("will not replace a new selection that wasn't presented for review", async () => {
    const other = { version: 2, source: { ...target, ref: "review" } };
    const attach = vi.fn();
    await expect(ensureImportSource(target, 0, async () => other, attach)).rejects.toThrow("source changed");
    expect(attach).not.toHaveBeenCalled();
  });
  it("never treats detached or revoked access as successful", async () => {
    const attach = vi.fn().mockRejectedValue(new Error("refused"));
    await expect(ensureImportSource(target, 1, async () => ({ version: 1, source: { ...target, revoked: true } }), attach)).rejects.toThrow("refused");
    expect(attach).toHaveBeenCalledOnce();
  });
  it("keeps only a short-lived tab hint for an accessible project in this workspace", () => {
    const map = new Map<string,string>();
    const storage = { getItem: (k:string) => map.get(k) ?? null, setItem: (k:string,v:string) => { map.set(k,v); }, removeItem: (k:string) => { map.delete(k); } };
    const projects = [{ id: "p1", name: "Portfolio", slug: "portfolio" }];
    rememberGithubProject(storage, "ws1", "p1", 1);
    expect(resumeGithubProject(storage,"ws1",projects,10)).toEqual({ name: "Portfolio", href: "/p/portfolio/setup/github?step=choose" });
    expect(resumeGithubProject(storage,"ws2",projects,10)).toBeUndefined();
    expect(resumeGithubProject(storage,"ws1",[],10)).toBeUndefined();
    expect(resumeGithubProject(storage,"ws1",projects,31*60*1000)).toBeUndefined();
    rememberGithubProject(storage,"ws1","p1",100,"sandbox-7");
    expect(resumeGithubProject(storage,"ws1",projects,101)?.href).toBe("/p/portfolio/setup/github?step=choose&env=sandbox-7");
    forgetGithubProject(storage,"ws1");
    expect(resumeGithubProject(storage,"ws1",projects,10)).toBeUndefined();
  });
});


it("does not import a child service as the selected root or parent app", () => {
  for (const root of ["", "apps/site"]) {
    const child = { root: root ? root + "/example" : "example", strategy: "dockerfile", dockerfile: "example/Dockerfile", note: "" };
    const result = buildCheck({ owner: "acme", repo: "app", commitSha: "a".repeat(40), plan: { needsAppChoice: false, root }, candidates: [child] });
    expect(result.ready).toBe(false);
    expect(result.candidate).toBeUndefined();
    expect(result.title).toBe("No build found in this app");
  }
});

describe("what can be imported", () => {
  const commitSha = "a".repeat(40), plain = { root: "", strategy: "buildpack", language: "node", needsDockerfile: false, note: "" };
  it("never offers an app without a Dockerfile, and says what to do next", () => {
    const check = buildCheck({ owner: "acme", repo: "app", commitSha, candidates: [plain], selected: plain, dockerfiles: [] });
    expect(check).toMatchObject({ ready: false, title: "Needs a Dockerfile", next: "Add a Dockerfile to the branch, then check again." });
    expect(continueBlockedReason({ bindingId: "b", branch: "main", check, checking: false })).toBe(check.next);
    const other = buildCheck({ owner: "acme", repo: "app", commitSha, candidates: [plain], selected: plain, dockerfiles: ["deploy/web.Dockerfile"] });
    expect(other).toMatchObject({ ready: false, next: expect.stringContaining("Choose a Dockerfile") });
  });
  it("updates the service built from the same Dockerfile, and starts a new one for another app or repository", () => {
    const services = [{ id: "web", name: "shop", kind: "web", source: { type: "git", repo: "https://github.com/Acme/App.git", dockerfile: "apps/web/Dockerfile" } }, { id: "img", name: "img", kind: "web", source: { type: "image" } }];
    expect(updatableServices(services, "acme/app").map(s => s.id)).toEqual(["web"]);
    expect(defaultImportTarget(services, "acme/app", { name: "web", dockerfile: "apps/web/Dockerfile" })).toBe("web");
    expect(defaultImportTarget(services, "acme/app", { name: "api", dockerfile: "apps/api/Dockerfile" })).toBe(NEW_SERVICE);
    expect(defaultImportTarget(services, "acme/blog", { name: "shop", dockerfile: "apps/web/Dockerfile" })).toBe(NEW_SERVICE);
  });
  it("carries a pending organization approval without claiming access", () => {
    const model = setupGithubModel({ role: "admin", authConfigured: true, binding: { status: "ready", appConfigured: true, bindings: [], pendingApproval: { requestedAt: "2026-12-25T00:00:00.000Z" } } });
    expect(model).toMatchObject({ state: "no-repositories", canChoose: false, pendingApproval: { requestedAt: "2026-12-25T00:00:00.000Z" } });
  });
});

describe("open questions before a deployment", () => {
  const service = { id: "s", name: "web", kind: "web", size: "small", replicas: 1, env: [], ownership: "managed", port: 3000, source: { type: "git", repo: "acme/app", ref: "a".repeat(40), dockerfile: "Dockerfile" } } as Service & { source: GitSource };
  const none: ImportFindings = { format: "zenith.github-import.v1", envVars: [], datastores: [], migrations: [], context: { basis: "copy_sources", evidence: [] }, risks: [], unknowns: [], truncated: false };
  const ids = (s: typeof service, f?: ImportFindings) => importQuestions({ ...emptyManifest(), services: [s] }, s, f).map(q => q.id);
  it("labels a default port and a guessed build folder as assumptions, and asks nothing the code answers", () => {
    expect(ids(service, none)).toEqual(["port", "health"]);
    expect(importQuestions({ ...emptyManifest(), services: [service] }, service, none)[0].text).toContain("3000 is a default");
    expect(ids(service, { ...none, port: { value: 3000, evidence: [] }, healthPath: { value: "/health", evidence: [] } })).toEqual(["health"]);
    expect(ids({ ...service, healthPath: "/health" }, { ...none, port: { value: 3000, evidence: [] }, healthPath: { value: "/health", evidence: [] } })).toEqual([]);
    expect(ids(service, { ...none, context: { basis: "convention", evidence: [] } })).toContain("context");
    expect(ids({ ...service, source: { ...service.source, ref: "main" } }, none)).toContain("ref");
    expect(ids(service)).toEqual(["not-inspected"]);
  });
  it("drops a variable once the draft supplies it", () => {
    const f = { ...none, envVars: [{ name: "API_KEY", classification: "secret" as const, evidence: [{ path: "a.js", line: 3 }] }] };
    expect(ids(service, f)).toContain("env");
    expect(ids({ ...service, env: [{ key: "API_KEY", value: "x" }] as Service["env"] }, f)).not.toContain("env");
  });
  it("blocks on lost access first, then on anything not accepted", () => {
    const row = { name: "web", repository: "acme/app", questions: [{ id: "x", kind: "unknown", text: "x", evidence: [] }], access: { state: "connected" } } as unknown as ImportReviewService;
    expect(importReviewBlock([row])).toContain("web");
    expect(importReviewBlock([{ ...row, acknowledged: { actorId: "a", at: "t" } }])).toBeUndefined();
    expect(importReviewBlock([{ ...row, acknowledged: { actorId: "a", at: "t" }, access: { state: "revoked", revokedReason: "installation_deleted" } }])).toContain("uninstalled");
  });
});
