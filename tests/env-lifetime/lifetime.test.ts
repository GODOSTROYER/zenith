import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionContext } from "@/lib/actions/core";
import type { CloudConnection, Deployment, Environment, Project } from "@/lib/domain/types";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-env-lifetime-", { fast: true });
process.env.ZENITH_STORE = "file";
const { runAction } = await import("@/lib/actions/core");
const { db, q, resetDb } = await import("@/lib/db/store");
const { readAuditPage } = await import("@/lib/db/store");
const { environmentLifetime, environmentLifetimeBlock, lifetimeEnd } = await import("@/lib/env-lifetime/lifetime");
await import("@/lib/actions/defs");

const START = "2026-12-20T08:00:00.000Z";
const now = Date.parse(START);
const conn = (id: string, provider: CloudConnection["provider"]): CloudConnection => ({
  id, workspaceId: "ws", provider, label: id, region: provider === "aws" ? "ap-south-1" : "local", status: "healthy", grantedPermissions: [], createdAt: START,
});
const env = (over: Partial<Environment> = {}): Environment => ({
  id: "e1", projectId: "p", name: "beta", class: "staging", connectionId: "aws", region: "ap-south-1", baseDomain: "beta.example.test",
  policies: { approvalRequired: true, allowStatefulDeletion: false }, createdAt: START, expiresAt: lifetimeEnd(168, now), ...over,
});
const project: Project = { id: "p", workspaceId: "ws", name: "Project", slug: "project", origin: { type: "blank" },
  workingManifest: { version: 1, services: [], routes: [], bindings: [], resources: [] }, createdAt: START };
const as = (id: string): ActionContext => ({ workspaceId: "ws", projectId: "p", actor: { type: "user", id, name: id } });
const run = async (id: string, input: unknown, ctx = as("admin")) => (await runAction(id, ctx, input, { mode: "execute" })).result!;

beforeEach(() => {
  vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
  vi.spyOn(Date, "now").mockReturnValue(now);
  resetDb({
    workspaces: [{ id: "ws", name: "Workspace", slug: "workspace", createdAt: START }],
    members: [
      { id: "admin", workspaceId: "ws", name: "Admin", email: "admin@example.test", role: "admin" },
      { id: "editor", workspaceId: "ws", name: "Editor", email: "editor@example.test", role: "editor" },
    ],
    projects: [structuredClone(project)], connections: [conn("aws", "aws"), conn("aws2", "aws"), conn("sandbox", "sandbox")],
    environments: [env(), env({ id: "e2", name: "local", connectionId: "sandbox", expiresAt: undefined })],
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("environment lifetime rules", () => {
  it.each([
    [{ expiresAt: undefined }, "none"],
    [{ expiresAt: lifetimeEnd(49, now) }, "active"],
    [{ expiresAt: lifetimeEnd(48, now) }, "expiring"],
    [{ expiresAt: START }, "expired"],
    [{ expiresAt: "2026-12-31" }, "invalid"],
    [{ expiresAt: "never" }, "invalid"],
  ])("reads %o as %s", (over, state) => expect(environmentLifetime(env(over), now).state).toBe(state));

  it("refuses new deploys when the expiry passed, is missing or is unreadable, and only for AWS in the beta", () => {
    const aws = { provider: "aws" as const };
    expect(environmentLifetimeBlock(env(), aws, now, true)).toBeUndefined();
    expect(environmentLifetimeBlock(env({ expiresAt: START }), aws, now, true)).toContain("has expired");
    expect(environmentLifetimeBlock(env({ expiresAt: "junk" }), aws, now, true)).toContain("has expired");
    expect(environmentLifetimeBlock(env({ expiresAt: undefined }), aws, now, true)).toContain("no expiry date");
    expect(environmentLifetimeBlock(env({ expiresAt: START }), aws, now, false)).toBeUndefined();
    expect(environmentLifetimeBlock(env({ expiresAt: START }), { provider: "sandbox" }, now, true)).toBeUndefined();
  });
});

describe("creating environments", () => {
  it("gives AWS environments the default lifetime and says so before creation; sandboxes stay persistent", async () => {
    const plan = await runAction("env.create", as("editor"), { name: "qa", class: "staging", connectionId: "aws" }, { mode: "plan" });
    expect(plan.plan?.details.join(" ")).toContain("Expires 2026-12-27 08:00 UTC");
    expect((await run("env.create", { name: "qa", class: "staging", connectionId: "aws" }, as("editor"))).ok).toBe(true);
    expect((await run("env.create", { name: "sim", class: "staging", connectionId: "sandbox" })).ok).toBe(true);
    const named = (name: string) => db().environments.find((e) => e.name === name)!;
    expect(named("qa").expiresAt).toBe(lifetimeEnd(168, now));
    expect(named("sim")).not.toHaveProperty("expiresAt");
  });

  it("accepts a shorter lifetime and refuses a longer one", async () => {
    expect((await run("env.create", { name: "short", connectionId: "aws", lifetimeHours: 24 })).ok).toBe(true);
    expect(db().environments.find((e) => e.name === "short")!.expiresAt).toBe(lifetimeEnd(24, now));
    expect((await run("env.create", { name: "long", connectionId: "aws", lifetimeHours: 169 })).ok).toBe(false);
  });

  it("starts a fresh lifetime for a clone and for an environment moved to AWS, but never extends one by moving", async () => {
    vi.stubEnv("ZENITH_PLATFORM_BROKER_MEMORY", "1");
    await run("env.clone", { environmentId: "e1", name: "copy" });
    expect(db().environments.find((e) => e.name === "copy")!.expiresAt).toBe(lifetimeEnd(168, now));
    expect(await run("env.setConnection", { environmentId: "e2", connectionId: "aws" })).toMatchObject({ ok: true });
    expect(q.environment("e2")!.expiresAt).toBe(lifetimeEnd(168, now));
    q.environment("e1")!.expiresAt = lifetimeEnd(1, now);
    expect(await run("env.setConnection", { environmentId: "e1", connectionId: "aws2" })).toMatchObject({ ok: true });
    expect(q.environment("e1")!.expiresAt).toBe(lifetimeEnd(1, now));
  });

  it("adds nothing when the beta profile is off", async () => {
    vi.stubEnv("ZENITH_BETA_PROFILE", "off");
    await run("env.create", { name: "plain", connectionId: "aws" });
    expect(db().environments.find((e) => e.name === "plain")).not.toHaveProperty("expiresAt");
  });
});

describe("extending an environment", () => {
  const input = (over = {}) => ({ environmentId: "e1", expectedExpiresAt: lifetimeEnd(168, now), expiresInHours: 336, ...over });

  it("lets an admin set a new expiry and records the old and new value", async () => {
    q.environment("e1")!.expiresAt = START;
    const result = await run("env.setExpiry", input({ expectedExpiresAt: START }));
    expect(result).toMatchObject({ ok: true, data: { expiresAt: lifetimeEnd(336, now) } });
    const audit = readAuditPage({ workspaceId: "ws" }).events.find((e) => e.actionId === "env.setExpiry");
    expect(audit).toMatchObject({ result: "ok", actor: { id: "admin" } });
    expect(audit!.summary).toContain("2026-12-20 08:00 UTC to 2027-01-03 08:00 UTC");
  });

  it("refuses editors, agents, a stale form, too long an extension and environments that do not expire", async () => {
    expect((await run("env.setExpiry", input(), as("editor"))).error).toContain("role_denied");
    const agent: ActionContext = { ...as("admin"), actor: { type: "navigator", id: "nav", name: "Navigator" }, autonomy: "approve" };
    expect((await run("env.setExpiry", input(), agent)).error).toContain("workspace admin");
    expect((await run("env.setExpiry", input({ expectedExpiresAt: START }))).error).toContain("changed");
    expect((await run("env.setExpiry", input({ expiresInHours: 337 }))).ok).toBe(false);
    expect((await run("env.setExpiry", input({ environmentId: "e2", expectedExpiresAt: null }))).error).toContain("Only AWS");
    expect(q.environment("e1")!.expiresAt).toBe(lifetimeEnd(168, now));
  });
});

describe("deleting an environment record", () => {
  const recorded = async (statuses: string[]) => {
    const platform = await import("@/lib/controlplane/db");
    vi.spyOn(platform, "platformDb").mockResolvedValue({ query: async () => statuses.map((status) => ({ status, ownership: "managed" })) } as never);
  };
  it("refuses while AWS resources remain, have no records or cannot be checked", async () => {
    vi.stubEnv("ZENITH_PLATFORM_BROKER_MEMORY", "1");
    q.environment("e1")!.deployedRevisionId = "r1";
    const platform = await import("@/lib/controlplane/db");
    vi.spyOn(platform, "platformDb").mockRejectedValue(new Error("down"));
    expect((await run("env.delete", { environmentId: "e1" })).error).toContain("cannot check");
    await recorded(["deleted", "active"]);
    expect((await run("env.delete", { environmentId: "e1" })).error).toContain("(1 recorded). Tear it down first");
    await recorded([]);
    expect((await run("env.delete", { environmentId: "e1" })).error).toContain("Tear it down first");
    await recorded(["deleted"]);
    expect(await run("env.delete", { environmentId: "e1" })).toMatchObject({ ok: true });
  });
  it("allows one that was never deployed, once the records say so", async () => {
    vi.stubEnv("ZENITH_PLATFORM_BROKER_MEMORY", "1");
    vi.spyOn(await import("@/lib/controlplane/db"), "platformDb").mockRejectedValue(new Error("down"));
    expect((await run("env.delete", { environmentId: "e1" })).error).toContain("cannot check");
    await recorded([]);
    expect(await run("env.delete", { environmentId: "e1" })).toMatchObject({ ok: true });
  });
  it("allows one whose deployments never started, and refuses once the ledger shows one that ran", async () => {
    vi.stubEnv("ZENITH_PLATFORM_BROKER_MEMORY", "1");
    const platform = await import("@/lib/controlplane/db");
    let ran: string | null = "r1";
    vi.spyOn(platform, "platformDb").mockResolvedValue({ query: async (text: string) => /platform\.operations/.test(text) ? [{ revision_id: ran }] : [] } as never);
    const deployment = { id: "d1", projectId: "p", environmentId: "e1", revisionId: "r1", executor: "workflow", status: "cancelled", steps: [], outputs: [], actor: as("admin").actor, changeSummary: "", estCostDeltaUsd: 0, createdAt: START } as Deployment;
    db().deployments.push(deployment);
    expect((await run("env.delete", { environmentId: "e1" })).error).toContain("Tear it down first");
    ran = null; deployment.executor = "engine";
    expect((await run("env.delete", { environmentId: "e1" })).error).toContain("Tear it down first");
    deployment.executor = "workflow";
    expect(await run("env.delete", { environmentId: "e1" })).toMatchObject({ ok: true });
  });
  it("still finds resources after the environment moved to another connection, or lost its deployment records", async () => {
    vi.stubEnv("ZENITH_PLATFORM_BROKER_MEMORY", "1");
    await recorded(["unknown"]);
    expect((await run("env.delete", { environmentId: "e2" })).error).toContain("(1 recorded). Tear it down first");
    expect((await run("env.delete", { environmentId: "e1" })).error).toContain("(1 recorded). Tear it down first");
  });
});

describe("deleting a project", () => {
  const recorded = async (byEnvironment: Record<string, string[]>) => {
    const platform = await import("@/lib/controlplane/db");
    vi.spyOn(platform, "platformDb").mockResolvedValue({ query: async (_: string, params: unknown[]) => (byEnvironment[String(params[1])] ?? []).map((status) => ({ status, ownership: "managed" })) } as never);
  };
  const remove = async (mode: "plan" | "execute") => runAction("project.delete", as("admin"), { projectId: "p" }, { mode });
  beforeEach(() => vi.stubEnv("ZENITH_PLATFORM_BROKER_MEMORY", "1"));

  it("refuses, in the plan and in execute, while any environment still has resources, and removes nothing", async () => {
    await recorded({ e2: ["active", "deleted"] });
    const { plan } = await remove("plan"), { result } = await remove("execute");
    expect(plan!.blocked).toBe("local may still have cloud resources that cost money (1 recorded). Tear it down first, then delete the project.");
    expect(result).toMatchObject({ ok: false, error: plan!.blocked });
    expect(q.project("p")).toBeDefined();
    expect(q.environmentsOf("p")).toHaveLength(2);
  });
  it("names every environment that is in the way", async () => {
    await recorded({ e1: ["active"], e2: ["failed"] });
    expect((await remove("execute")).result!.error).toMatch(/^beta may still.*\. local may still/);
  });
  it("refuses when the records cannot be read, or a deployed environment has none", async () => {
    const platform = await import("@/lib/controlplane/db");
    vi.spyOn(platform, "platformDb").mockRejectedValue(new Error("down"));
    expect((await remove("execute")).result!.error).toContain("cannot check whether beta");
    q.environment("e1")!.deployedRevisionId = "r1";
    await recorded({});
    expect((await remove("execute")).result!.error).toContain("beta may still have");
    expect(q.project("p")).toBeDefined();
  });
  it("deletes once teardown is recorded for all of them", async () => {
    q.environment("e1")!.deployedRevisionId = "r1";
    await recorded({ e1: ["deleted"] });
    expect((await remove("execute")).result).toMatchObject({ ok: true });
    expect(q.project("p")).toBeUndefined();
    expect(q.environmentsOf("p")).toHaveLength(0);
  });
  it("is unchanged outside the beta", async () => {
    vi.stubEnv("ZENITH_BETA_PROFILE", "off");
    await recorded({ e1: ["active"] });
    expect((await remove("execute")).result).toMatchObject({ ok: true });
  });
});
