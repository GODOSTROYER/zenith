import { buildCheck } from "@/lib/view/setup-github";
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
