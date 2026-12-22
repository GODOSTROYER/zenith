/**
 * D3: the management mode is stored by `env.setManagementMode` and at
 * `env.create`, and the managed-platform refusal says what is actually needed
 * (a signed-in workspace admin, and which ZENITH_MANAGED_* settings) instead of
 * a bare "admin required". The check itself is unchanged: demo is still refused.
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { ActionContext } from "@/lib/actions/core";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-envmode-", { fast: true });
const { runAction } = await import("@/lib/actions/core");
const { db, resetDb, q } = await import("@/lib/db/store");
await import("@/lib/actions/defs");
const { HUMAN_REQUIRED_MESSAGE } = await import("@/lib/connections/service");
const { humanRequirementGap, managedPlatformBlockers, DEMO_HUMAN_REQUIRED_MESSAGE } = await import("@/lib/actions/defs/connection-lifecycle");

/** Demo mode's single local user: admin by `roleOf`, but no `members` row. */
const demo: ActionContext = { workspaceId: "ws-test", actor: { type: "user", id: "local", name: "You" } };

async function exec(actionId: string, input: unknown, ctx: ActionContext = demo) {
  const { result } = await runAction(actionId, ctx, input, { mode: "execute" });
  return result!;
}
async function plan(actionId: string, input: unknown, ctx: ActionContext = demo) {
  const { plan } = await runAction(actionId, ctx, input, { mode: "plan" });
  return plan!;
}

let projectId = "";
let envId = "";

beforeEach(async () => {
  resetDb({ workspaces: [{ id: "ws-test", name: "Test", slug: "test", createdAt: new Date().toISOString() }] });
  const created = await exec("project.create", { name: "Atlas" });
  ({ projectId, environmentId: envId } = created.data as { projectId: string; environmentId: string });
});

describe("env.setManagementMode", () => {
  it("plans in plain language and stores the mode", async () => {
    const p = await plan("env.setManagementMode", { environmentId: envId, mode: "manual" });
    expect(p.blocked).toBeUndefined();
    expect(p.summary).toMatch(/as Manual/);
    expect(p.details.join(" ")).toMatch(/OpenTofu/);
    expect(p.details.join(" ")).toMatch(/Rehearse|rehearsal/i);

    const r = await exec("env.setManagementMode", { environmentId: envId, mode: "zenith_managed" });
    expect(r.ok).toBe(true);
    expect(q.environment(envId)?.managementMode).toBe("zenith_managed");

    const again = await plan("env.setManagementMode", { environmentId: envId, mode: "zenith_managed" });
    expect(again.blocked).toMatch(/already uses this mode/);
  });

  it("rejects an unknown mode", async () => {
    const r = await exec("env.setManagementMode", { environmentId: envId, mode: "yolo" });
    expect(r.ok).toBe(false);
    expect(q.environment(envId)?.managementMode).toBeUndefined();
  });
});

describe("env.create managementMode", () => {
  it("stores the chosen mode and says so in the plan", async () => {
    const p = await plan("env.create", { projectId, name: "prod-like", class: "staging", managementMode: "fully_managed" });
    expect(p.details.join(" ")).toMatch(/Saved deployment preference: Fully Zenith-managed/);
    const r = await exec("env.create", { projectId, name: "prod-like", class: "staging", managementMode: "fully_managed" });
    expect(r.ok).toBe(true);
    const id = (r.data as { environmentId: string }).environmentId;
    expect(q.environment(id)?.managementMode).toBe("fully_managed");
  });

  it("leaves the mode unset when none is chosen, and the plan says it is not chosen", async () => {
    const p = await plan("env.create", { projectId, name: "later", class: "staging" });
    expect(p.details.join(" ")).toMatch(/not chosen yet/);
    const r = await exec("env.create", { projectId, name: "later", class: "staging" });
    expect(q.environment((r.data as { environmentId: string }).environmentId)?.managementMode).toBeUndefined();
  });
});

describe("managed platform refusal explains what is needed", () => {
  it("demo mode: names the missing person and the missing ZENITH_MANAGED_* settings, in plan and execute", async () => {
    const p = await plan("connection.createZenith", {});
    expect(p.blocked).toContain("Demo mode has no signed-in person");
    expect(p.blocked).toMatch(/NEXT_PUBLIC_SUPABASE_URL/);
    expect(p.blocked).toMatch(/ZENITH_MANAGED_/);

    const r = await exec("connection.createZenith", {});
    expect(r.ok).toBe(false);
    expect(r.error).toContain(DEMO_HUMAN_REQUIRED_MESSAGE);
    expect(r.error).toMatch(/ZENITH_MANAGED_/);
    // The check is not weakened: nothing was created.
    expect(db().connections.some((c) => c.provider === "zenith")).toBe(false);

    const blockers = await managedPlatformBlockers(demo);
    expect(blockers).toHaveLength(2);
  });

  it("a member who is not an admin is told their role; execute keeps the stable refusals", async () => {
    db().members.push({ id: "u-ed", workspaceId: "ws-test", name: "Ed", email: "ed@example.com", role: "editor" });
    const editor: ActionContext = { workspaceId: "ws-test", actor: { type: "user", id: "u-ed", name: "Ed" } };
    expect(await humanRequirementGap(editor, "admin")).toMatch(/needs a workspace admin and you are editor/);
    // Execute still refuses with the sentences platform REST maps to role_insufficient.
    const r = await exec("connection.createZenith", {}, editor);
    expect(r.ok).toBe(false);
    expect(r.error?.startsWith("role_denied") || r.error === HUMAN_REQUIRED_MESSAGE).toBe(true);
  });

  it("a recorded admin passes the person check; only the operator settings remain", async () => {
    db().members.push({ id: "u-ad", workspaceId: "ws-test", name: "Ada", email: "ada@example.com", role: "admin" });
    const admin: ActionContext = { workspaceId: "ws-test", actor: { type: "user", id: "u-ad", name: "Ada" } };
    expect(await humanRequirementGap(admin, "admin")).toBeUndefined();
    const blockers = await managedPlatformBlockers(admin);
    expect(blockers).toHaveLength(1);
    expect(blockers[0]).toMatch(/ZENITH_MANAGED_/);
  });

  it("agents are told a person must do it", async () => {
    const nav: ActionContext = { workspaceId: "ws-test", actor: { type: "navigator", id: "navigator", name: "Navigator" } };
    expect(await humanRequirementGap(nav, "admin")).toMatch(/A person who is a workspace admin/);
  });
});
