import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionContext } from "@/lib/actions/core";
import type { CloudConnection, Environment, Project } from "@/lib/domain/types";
import { tempDataDir } from "../_support/data-dir";

const data = tempDataDir("zenith-preview-review-", { fast: true });
process.env.ZENITH_STORE = "file";
const { runAction } = await import("@/lib/actions/core");
const { db, flush, q, resetDb } = await import("@/lib/db/store");
const { previewLifetime } = await import("@/lib/domain/preview-review");
await import("@/lib/actions/defs");

const START = "2026-12-18T08:00:00.000Z";
const DUE = "2026-12-19T08:00:00.000Z";
const env: Environment = {
  id: "preview", projectId: "p", name: "preview", class: "sandbox",
  connectionId: "sandbox", region: "local", baseDomain: "preview.example.test",
  policies: { approvalRequired: true, allowStatefulDeletion: false },
  deployedRevisionId: "rev1", createdAt: START,
};
const sandbox: CloudConnection = {
  id: "sandbox", workspaceId: "ws", provider: "sandbox", label: "Sandbox",
  region: "local", status: "healthy", grantedPermissions: [], createdAt: START,
};
const project: Project = {
  id: "p", workspaceId: "ws", name: "Project", slug: "project", origin: { type: "blank" },
  workingManifest: {
    version: 1, services: [], routes: [], bindings: [],
    resources: [{ id: "db", name: "database", kind: "postgres", config: {}, size: "small", ownership: "managed" }],
  },
  createdAt: START,
};
const ctx: ActionContext = {
  workspaceId: "ws", projectId: "p", environmentId: "preview",
  actor: { type: "user", id: "admin", name: "Admin" },
};
const input = { environmentId: "preview", reviewInHours: 24, expectedReviewAt: null };

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(Date.parse(START));
  resetDb({
    workspaces: [{ id: "ws", name: "Workspace", slug: "workspace", createdAt: START }],
    members: [
      { id: "admin", workspaceId: "ws", name: "Admin", email: "admin@example.test", role: "admin" },
      { id: "editor", workspaceId: "ws", name: "Editor", email: "editor@example.test", role: "editor" },
    ],
    projects: [structuredClone(project)], connections: [structuredClone(sandbox)], environments: [structuredClone(env)],
  });
});
afterEach(() => vi.restoreAllMocks());

describe("explicit Sandbox preview lifetime", () => {
  it("plans without a write, persists the opt-in, then flags it without deleting or touching runtime state", async () => {
    const stored = q.environment(env.id)!;
    const plan = await runAction("env.setLifetime", ctx, input, { mode: "plan" });
    expect(plan.plan?.blocked).toBeUndefined();
    expect(plan.plan?.details.join(" ")).toContain("Teardown is separate");
    expect(previewLifetime(stored, sandbox, Date.parse(DUE) + 1)).toEqual({ state: "persistent" });
    expect(stored).not.toHaveProperty("previewReviewAt");

    const outcome = await runAction("env.setLifetime", ctx, input, { mode: "execute" });
    expect(outcome.result).toMatchObject({ ok: true, data: { previewReviewAt: DUE } });
    flush();
    expect(JSON.parse(readFileSync(join(data, "state.json"), "utf8")).environments[0].previewReviewAt).toBe(DUE);

    const originalDraft = structuredClone(q.project(project.id)!.workingManifest);
    expect(previewLifetime(stored, sandbox, Date.parse(DUE) - 1)).toEqual({ state: "scheduled", at: DUE });
    expect(previewLifetime(stored, sandbox, Date.parse(DUE))).toEqual({ state: "review_due", at: DUE });
    expect(previewLifetime(stored, sandbox, Date.parse(DUE) + 1)).toEqual({ state: "review_due", at: DUE });
    expect(q.environment(env.id)).toMatchObject({ deployedRevisionId: "rev1", previewReviewAt: DUE, policies: env.policies });
    expect(q.project(project.id)!.workingManifest).toEqual(originalDraft);
    expect(db().deployments).toEqual([]);
  });

  it("rejects stale edits, does not copy the deadline to a clone, and can return to persistent", async () => {
    await runAction("env.setLifetime", ctx, input, { mode: "execute" });
    expect((await runAction("env.setLifetime", ctx, input, { mode: "plan" })).plan?.blocked).toContain("deadline changed");
    expect((await runAction("env.setLifetime", ctx, input, { mode: "execute" })).result?.ok).toBe(false);
    const cloned = await runAction("env.clone", ctx, { environmentId: env.id, name: "new-preview" }, { mode: "execute" });
    expect(cloned.result?.ok).toBe(true);
    expect(db().environments.find(e => e.name === "new-preview")).not.toHaveProperty("previewReviewAt");
    expect((await runAction("env.setLifetime", ctx, { ...input, reviewInHours: null, expectedReviewAt: DUE }, { mode: "execute" })).result?.ok).toBe(true);
    expect(q.environment(env.id)).not.toHaveProperty("previewReviewAt");
  });

  it.each(["staging", "production"] as const)("blocks a %s record even if named preview and given a stale imported deadline", async klass => {
    const stored = q.environment(env.id)!;
    stored.class = klass;
    stored.previewReviewAt = DUE;
    expect(previewLifetime(stored, sandbox, Date.parse(DUE))).toEqual({ state: "persistent" });
    expect((await runAction("env.setLifetime", ctx, input, { mode: "plan" })).plan?.blocked).toContain("isolated Sandbox");
    expect((await runAction("env.setLifetime", ctx, input, { mode: "execute" })).result?.ok).toBe(false);
    expect(stored.previewReviewAt).toBe(DUE);
  });

  it("refuses a non-Sandbox target, foreign workspace, wrong selection and non-admin or integration", async () => {
    const editor: ActionContext = { ...ctx, actor: { ...ctx.actor, id: "editor" } };
    expect((await runAction("env.setLifetime", editor, input, { mode: "execute" })).result?.ok).toBe(false);
    for (const other of [
      { ...ctx, workspaceId: "foreign" },
      { ...ctx, environmentId: "another" },
      { ...ctx, integration: { operationId: "op", clientId: "client", proposalDigest: "digest" } },
    ]) {
      expect((await runAction("env.setLifetime", other, input, { mode: "plan" })).plan?.blocked).toBeTruthy();
      expect((await runAction("env.setLifetime", other, input, { mode: "execute" })).result?.ok).toBe(false);
    }
    const stored = q.environment(env.id)!;
    stored.target = { provider: "aws", region: "fake", selectedAt: START };
    expect((await runAction("env.setLifetime", ctx, input, { mode: "plan" })).plan?.blocked).toContain("isolated Sandbox");
    expect(stored).not.toHaveProperty("previewReviewAt");
  });

  it.each([0, 169, 1.5, "24"])("rejects invalid hours without saving: %s", async reviewInHours => {
    expect((await runAction("env.setLifetime", ctx, { ...input, reviewInHours }, { mode: "plan" })).plan?.blocked).toBeTruthy();
    expect(q.environment(env.id)).not.toHaveProperty("previewReviewAt");
  });
});
