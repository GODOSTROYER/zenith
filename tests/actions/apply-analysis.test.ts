import { beforeEach, describe, expect, it } from "vitest";
import type { ActionContext } from "@/lib/actions/core";
import { tempDataDir } from "../_support/data-dir";
import { analyzeFiles } from "../analysis/helpers";
import { nextjsPrismaRedis } from "../analysis/fixtures/nextjs-prisma-redis";

tempDataDir("zenith-apply-analysis-", { fast: true });
const { runAction } = await import("@/lib/actions/core");
const { db, q, readAudit, resetDb } = await import("@/lib/db/store");
const { summarizeForSource } = await import("@/lib/analysis/summary");
await import("@/lib/actions/defs");

const WS = "ws-apply";
const ctx = (id = "u-editor", scope: Partial<ActionContext> = {}): ActionContext => ({ workspaceId: WS, actor: { type: "user", id, name: id }, ...scope });
const SHA = "b".repeat(40);
const source = { owner: "acme", repo: "shop", commitSha: SHA, root: "" };
const proposed = () => {
  const { req } = analyzeFiles(nextjsPrismaRedis, { kind: "github", repo: "https://github.com/acme/shop", commit: SHA });
  return summarizeForSource(req, {}).proposal!.manifest;
};
const plan = async (input: unknown, scope: Partial<ActionContext> = {}, actor?: string) => (await runAction("project.applyAnalysis", ctx(actor, scope), input, { mode: "plan" })).plan!;
const exec = async (input: unknown, scope: Partial<ActionContext> = {}, actor?: string) => (await runAction("project.applyAnalysis", ctx(actor, scope), input, { mode: "execute" })).result!;

beforeEach(() => {
  resetDb({
    workspaces: [{ id: WS, name: "Apply", slug: "apply", createdAt: "2026-01-01" }],
    members: [
      { id: "u-editor", workspaceId: WS, name: "Eli", email: "eli@x.dev", role: "editor" },
      { id: "u-viewer", workspaceId: WS, name: "Vic", email: "vic@x.dev", role: "viewer" },
    ],
  });
});

describe("project.applyAnalysis", () => {
  it("plans a diff and creates a new project with a sandbox environment and a github-analysis origin", async () => {
    const preview = await plan({ name: "Shop", manifest: proposed(), source });
    expect(preview.blocked).toBeUndefined();
    expect(preview.summary).toMatch(/Create a project from acme\/shop/);
    expect(preview.details.join("\n")).toMatch(/Adds|add/i);
    expect(db().projects).toHaveLength(0); // planning writes nothing

    const result = await exec({ name: "Shop", manifest: proposed(), source });
    expect(result.ok).toBe(true);
    const { projectId, slug, environmentId } = result.data as { projectId: string; slug: string; environmentId: string };
    const project = q.project(projectId)!;
    expect(slug).toBe("shop");
    expect(project.origin).toEqual({ type: "import", source: "github-analysis", repository: "acme/shop", commitSha: SHA, root: "" });
    expect(project.workingManifest.services.length).toBeGreaterThan(0);
    expect(q.environment(environmentId)?.class).toBe("sandbox");
    // Bare vault refs are scoped to this project and service.
    const refs = project.workingManifest.services.flatMap((s) => s.env.map((e) => e.secretRef)).filter(Boolean);
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect(ref).toMatch(new RegExp(`^vault:${projectId}/`));
  });

  it("warns before replacing an existing working copy and keeps existing secret references", async () => {
    const made = await exec({ name: "Shop", manifest: proposed(), source });
    const projectId = (made.data as { projectId: string }).projectId;
    const project = q.project(projectId)!;
    const svc = project.workingManifest.services.find((s) => s.env.some((e) => e.secretRef))!;
    const entry = svc.env.find((e) => e.secretRef)!;
    entry.secretRef = "vault:LEGACY";

    const preview = await plan({ projectId, manifest: proposed(), source }, { projectId });
    expect(preview.warnings.join("\n")).toMatch(/replaces the working copy of Shop/);
    const result = await exec({ projectId, manifest: proposed(), source: { ...source, commitSha: "c".repeat(40) } }, { projectId });
    expect(result.ok).toBe(true);
    const after = q.project(projectId)!;
    expect(after.workingManifest.services.find((s) => s.name === svc.name)!.env.find((e) => e.key === entry.key)!.secretRef).toBe("vault:LEGACY");
    expect(after.origin).toMatchObject({ source: "github-analysis", commitSha: "c".repeat(40) });
    expect(db().projects).toHaveLength(1);
  });

  it("refuses a literal value on a secret-named key, an inline credential and unknown members, before auditing them", async () => {
    const withValue = proposed();
    withValue.services[0].env.push({ key: "API_TOKEN", value: "plain-canary-token" });
    const refused = await exec({ name: "X", manifest: withValue, source });
    expect(refused.ok).toBe(false);
    expect(refused.summary + (refused.error ?? "")).toMatch(/secretRef|secret reference/);

    const credential = proposed();
    credential.services[0].env.push({ key: "NOTE", value: "sk_live_4eC39HqLyjWDarjtT1zdp7dc" });
    expect((await exec({ name: "X", manifest: credential, source })).ok).toBe(false);

    const unknown = { ...proposed(), extra: true };
    expect((await exec({ name: "X", manifest: unknown, source })).ok).toBe(false);
    expect((await exec({ name: "X", manifest: proposed(), source, surprise: 1 })).ok).toBe(false);
    expect((await exec({ name: "X", manifest: proposed(), source: { ...source, commitSha: "HEAD" } })).ok).toBe(false);
    expect((await exec({ name: "X", manifest: { ...proposed(), version: 2 }, source })).ok).toBe(false);

    expect(db().projects).toHaveLength(0);
    const audit = JSON.stringify(readAudit({}));
    expect(audit).not.toContain("plain-canary-token");
    expect(audit).not.toContain("sk_live_4eC39");
  });

  it("requires the editor role and refuses another workspace's project", async () => {
    const denied = await exec({ name: "X", manifest: proposed(), source }, {}, "u-viewer");
    expect(denied.ok).toBe(false);
    expect(denied.summary).toMatch(/needs the editor role/);

    db().projects.push({ id: "prj-foreign", workspaceId: "ws-other", name: "Theirs", slug: "theirs", workingManifest: { version: 1, services: [], resources: [], routes: [], bindings: [] }, createdAt: "2026-01-01", origin: { type: "blank" } });
    const foreign = await exec({ projectId: "prj-foreign", manifest: proposed(), source });
    expect(foreign.ok).toBe(false);
    expect(q.project("prj-foreign")!.workingManifest.services).toHaveLength(0);
  });
});
