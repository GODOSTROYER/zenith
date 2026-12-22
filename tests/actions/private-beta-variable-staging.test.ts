import { describe, expect, it } from "vitest";
import type { ActionContext } from "@/lib/actions/core";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-beta-variable-staging-", { fast: true });
const { runAction } = await import("@/lib/actions/core");
const { db, q, resetDb, save } = await import("@/lib/db/store");
await import("@/lib/actions/defs");

describe("private beta variable staging", () => {
  it("stages a reviewed plain variable without changing the active revision or creating a deployment", async () => {
    const ctx: ActionContext = {
      workspaceId: "ws-stage",
      actor: { type: "user", id: "staging-user", name: "Staging operator" },
    };
    resetDb({ workspaces: [{ id: ctx.workspaceId, name: "Staging operator", slug: "stage", createdAt: "2026-12-21" }] });
    const created = await runAction("project.create", ctx, { name: "Atlas" }, { mode: "execute" });
    const { projectId } = created.result!.data as { projectId: string };
    const scope = { ...ctx, projectId };
    await runAction("system.addService", scope, { name: "api", kind: "web", image: "ghcr.io/fixture/example:1", port: 8080 }, { mode: "execute" });

    const project = q.project(projectId)!;
    const env = q.environmentsOf(projectId)[0]!;
    const serviceId = project.workingManifest.services[0]!.id;
    const active = structuredClone(project.workingManifest);
    db().revisions.push({ id: "rev-staged-test", projectId, number: 1, manifest: active,
      author: ctx.actor, createdAt: "2026-12-21", message: "Current serving revision" });
    env.deployedRevisionId = "rev-staged-test";
    save();
    const before = JSON.stringify(q.revisionsOf(projectId));
    const input = { serviceId, key: "DISPLAY_MODE", value: "compact" };
    expect((await runAction("system.setEnvVar", scope, input, { mode: "plan" })).plan?.blocked).toBeUndefined();
    expect(q.project(projectId)!.workingManifest.services[0]!.env).toEqual([]);
    expect((await runAction("system.setEnvVar", scope, input, { mode: "execute" })).result?.ok).toBe(true);
    expect(q.project(projectId)!.workingManifest.services[0]!.env).toEqual([{ key: "DISPLAY_MODE", value: "compact" }]);
    expect(q.environment(env.id)?.deployedRevisionId).toBe("rev-staged-test");
    expect(JSON.stringify(q.revisionsOf(projectId))).toBe(before);
    expect(q.deploymentsOf(env.id)).toHaveLength(0);
  });
});
