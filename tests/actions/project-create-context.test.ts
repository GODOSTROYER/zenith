import { beforeEach, describe, expect, it } from "vitest";
import type { ActionContext } from "@/lib/actions/core";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-import-context-", { fast: true });
const { db, resetDb } = await import("@/lib/db/store");
const { runAction } = await import("@/lib/actions/core");
await import("@/lib/actions/defs");

const context: ActionContext = { workspaceId: "w1", actor: { type: "user", id: "u1", name: "Owner" } };
beforeEach(() => { resetDb({
  workspaces: ["w1", "w2"].map((id) => ({ id, name: id, slug: id, createdAt: "2026-01-01" })),
  members: ["w1", "w2"].map((workspaceId) => ({ id: "u1", workspaceId, name: "Owner", email: "owner@example.test", role: "admin" })),
}); });

describe("project.create keeps the workspace reviewed before source import", () => {
  it("cannot use an expected workspace to pick a different tenant, even for its admin", async () => {
    const input = { name: "Portfolio", expectedWorkspaceId: "w2" };
    const plan = await runAction("project.create", context, input, { mode: "plan" });
    expect(plan.plan?.blocked).toContain("active workspace changed");
    const executed = await runAction("project.create", context, input, { mode: "execute" });
    expect(executed.result?.ok).toBe(false);
    expect(executed.result?.error).toContain("active workspace changed");
    expect(db().projects).toEqual([]);
    expect(db().environments).toEqual([]);
  });
  it.each([{ expectedWorkspaceId: "w1" }, {}])("accepts the current workspace and preserves unspecialized project creation", async (guard) => {
    const result = await runAction("project.create", context, { name: "Portfolio", withEnvironment: false, ...guard }, { mode: "execute" });
    expect(result.result?.ok).toBe(true);
    expect(db().projects).toMatchObject([{ workspaceId: "w1", slug: "portfolio" }]);
  });
});
