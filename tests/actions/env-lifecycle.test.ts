/**
 * The environment and project lifecycle actions added for Settings: rename,
 * clone, re-point at another connection, delete, and delete the whole project.
 *
 * The property worth protecting is that a refusal is the same sentence in the
 * plan and in execute — the plan is what disables the confirm button, so if
 * they drift the button becomes a dead control again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionContext } from "@/lib/actions/core";
import { emptyManifest, type CloudConnection, type Deployment } from "@/lib/domain/types";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-envlife-", { fast: true });
// Route boot registers this adapter; this fixture calls runAction directly. Without
// a registered valid target the activity gate is never exercised by the first tests.
const { registerProvider }=await import("@/lib/providers/types");
const { sandboxProvider }=await import("@/lib/providers/sandbox");
registerProvider(sandboxProvider);
const { runAction } = await import("@/lib/actions/core");
const { db, resetDb, q, save } = await import("@/lib/db/store");
await import("@/lib/actions/defs");

const ctx: ActionContext = {
  workspaceId: "ws-test",
  actor: { type: "user", id: "you", name: "you" },
};

async function exec(actionId: string, input: unknown, scope: Partial<ActionContext> = {}) {
  const { result } = await runAction(actionId, { ...ctx, ...scope }, input, { mode: "execute" });
  return result!;
}

async function plan(actionId: string, input: unknown, scope: Partial<ActionContext> = {}) {
  const { plan } = await runAction(actionId, { ...ctx, ...scope }, input, { mode: "plan" });
  return plan!;
}

let projectId = "";
/** the project's first environment (sandbox class, sandbox connection) */
let envId = "";
/** a second environment, so deleting the first one is allowed */
let otherId = "";

beforeEach(async () => {
  resetDb({
    workspaces: [{ id: "ws-test", name: "Test", slug: "test", createdAt: new Date().toISOString() }],
  });
  const created = await exec("project.create", { name: "Atlas" });
  const data = created.data as { projectId: string; environmentId: string };
  projectId = data.projectId;
  envId = data.environmentId;
  const second = await exec("env.create", { projectId, name: "staging", class: "staging" });
  otherId = (second.data as { environmentId: string }).environmentId;
});

/** A deployment record in whatever state the test needs, without the engine. */
function fakeDeployment(environmentId: string, status: Deployment["status"], revisionId = "rev-x") {
  const dep: Deployment = {
    id: `dep-${status}-${environmentId}`,
    projectId,
    environmentId,
    revisionId,
    status,
    steps: [],
    outputs: [],
    changeSummary: "1 change",
    estCostDeltaUsd: 0,
    actor: ctx.actor,
    createdAt: new Date().toISOString(),
  };
  db().deployments.push(dep);
  save();
  return dep;
}

afterEach(() => vi.restoreAllMocks());

describe("environment mutation authority", () => {
  async function authority(active: boolean, unreadable = false) {
    vi.spyOn(await import("@/lib/capabilities/platform"), "isMemoryStoreEnabled").mockReturnValue(false);
    const platform = await import("@/lib/controlplane/db");
    vi.spyOn(platform, "platformDb").mockImplementation(async () => {
      if (unreadable) throw new Error("authority unavailable fixture");
      return {} as Awaited<ReturnType<typeof platform.platformDb>>;
    });
    const activity = await import("@/lib/controlplane/authority");
    vi.spyOn(activity, "environmentActivity").mockResolvedValue(active
      ? [{ status: "running" }] as Awaited<ReturnType<typeof activity.environmentActivity>> : []);
  }

  it.each(["absent", "terminal"])("unreadable authority with %s projection refuses every mutation", async projection => {
    if (projection === "terminal") fakeDeployment(envId, "succeeded");
    await authority(false, true);
    const connection = { ...q.connection(q.environment(envId)!.connectionId)!, id: "authority-next", label: "Next" };
    db().connections.push(connection); save();
    const before = JSON.stringify(db());
    for (const [id, input] of [
      ["env.update", { environmentId: envId, name: "changed" }],
      ["env.setConnection", { environmentId: envId, connectionId: connection.id }],
      ["env.delete", { environmentId: envId }],
      ["project.delete", { projectId }],
      ["env.reviewTeardown", { environmentId: envId, idempotencyKey: "owned-review-01" }],
    ] as const) {
      const preview = await plan(id, input), result = await exec(id, input);
      expect(preview.blocked).toContain("cannot check current deployment activity");
      expect(result).toMatchObject({ ok: false, error: preview.blocked });
      expect(JSON.stringify(db())).toBe(before);
    }
    const teardown = await exec("env.teardown", { environmentId: envId });
    expect(teardown).toMatchObject({ ok: false, error: expect.stringContaining("cannot check current deployment activity") });
    expect(JSON.stringify(db())).toBe(before);
  });

  it.each([
    ["unsettled earlier deliveries", { unknownHistory: 0, grants: 1, handoffs: 0, reservations: 0 }, "Earlier deploy activity has not settled yet."],
    ["untracked history", { unknownHistory: 1, grants: 0, handoffs: 0, reservations: 0 }, "from before Zenith tracked deploy writers"],
    ["an unreadable inventory", undefined, "cannot check current deployment activity"],
  ] as const)("teardown and its review with %s are refused before approval with the same sentence in plan and execute", async (_case, inventory, sentence) => {
    await authority(false);
    const repos = await import("@/lib/controlplane/db/repos");
    const preview = vi.spyOn(repos.cleanupWriterBarriers, "preview");
    if (inventory) preview.mockResolvedValue(inventory); else preview.mockRejectedValue(new Error("inventory unavailable fixture"));
    const before = JSON.stringify(db());
    for (const [id, input] of [["env.teardown", { environmentId: envId }], ["env.reviewTeardown", { environmentId: envId, idempotencyKey: "settling-review-01" }]] as const) {
      const proposed = await plan(id, input), result = await exec(id, input);
      expect(proposed.blocked).toContain(sentence);
      expect(result).toMatchObject({ ok: false, error: proposed.blocked });
    }
    expect(preview).toHaveBeenCalledWith(expect.anything(), ctx.workspaceId, projectId, envId);
    expect(JSON.stringify(db())).toBe(before);
  });

  it("a drained inventory adds no teardown refusal", async () => {
    await authority(false);
    const repos = await import("@/lib/controlplane/db/repos");
    vi.spyOn(repos.cleanupWriterBarriers, "preview").mockResolvedValue({ unknownHistory: 0, grants: 0, handoffs: 0, reservations: 0 });
    const { teardownSettling } = await import("@/lib/actions/defs/env");
    await expect(teardownSettling(ctx, { id: envId, projectId })).resolves.toBeUndefined();
  });

  it("active authoritative work blocks mutation without a deployment projection", async () => {
    await authority(true);
    const before = q.environment(envId)!.name;
    expect((await exec("env.update", { environmentId: envId, name: "changed" })).ok).toBe(false);
    expect(q.environment(envId)!.name).toBe(before);
  });

  it("readable idle authority still respects active simulator work", async () => {
    await authority(false); fakeDeployment(envId, "applying");
    expect((await exec("env.update", { environmentId: envId, name: "changed" })).ok).toBe(false);
  });

  it("explicit memory mode uses its product projection", async () => {
    vi.spyOn(await import("@/lib/capabilities/platform"), "isMemoryStoreEnabled").mockReturnValue(true);
    expect((await exec("env.update", { environmentId: envId, name: "memory-idle" })).ok).toBe(true);
    fakeDeployment(envId, "applying");
    expect((await exec("env.update", { environmentId: envId, name: "memory-busy" })).ok).toBe(false);
  });
});

describe("env.update", () => {
  it("renames the environment and moves its managed hostnames", async () => {
    const result = await exec("env.update", { environmentId: envId, name: "sandbox-2" });
    expect(result.ok).toBe(true);
    const env = q.environment(envId)!;
    expect(env.name).toBe("sandbox-2");
    expect(env.baseDomain.startsWith("sandbox-2.")).toBe(true);
  });

  it("refuses a name another environment already has — same sentence in plan and execute", async () => {
    const preview = await plan("env.update", { environmentId: otherId, name: "sandbox" });
    expect(preview.blocked).toContain("already has an environment");
    const result = await exec("env.update", { environmentId: otherId, name: "sandbox" });
    expect(result.ok).toBe(false);
    expect(result.error).toBe(preview.blocked);
    expect(q.environment(otherId)!.name).toBe("staging");
  });

  it("refuses a region the provider does not have, and accepts one it does", async () => {
    // Regions come from the provider registry, which the engine populates.
    (await import("@/lib/engine/engine")).ensureEngine();

    expect((await plan("env.update", { environmentId: envId, region: "mars-1" })).blocked).toContain(
      "mars-1"
    );
    const result = await exec("env.update", { environmentId: envId, region: "sim-b" });
    expect(result.ok).toBe(true);
    expect(q.environment(envId)!.region).toBe("sim-b");
  });
});

describe("environment safeguard previews", () => {
  it("removing one production approval is not a promise of automatic release", async () => {
    const env = q.environment(otherId)!;
    env.class = "production";
    env.policies.approvalRequired = true;
    const p = await plan("env.updatePolicies", { environmentId: otherId, approvalRequired: false });
    expect(p.details.join(" ")).toMatch(/other release checks still apply/i);
    expect(p.warnings.join(" ")).toMatch(/production.*separate human approval/i);
    expect([...p.details, ...p.warnings].join(" ")).not.toMatch(/straight away|immediate/i);
    expect(env.policies.approvalRequired).toBe(true);
  });

  it("compares estimated cost, not bills; equality is not an exceedance", async () => {
    q.project(projectId)!.workingManifest = { ...emptyManifest(), services: [{
      id: "web", name: "web", kind: "web", ownership: "managed", source: { type: "image", image: "unit:fixture" },
      size: "small", replicas: 1, port: 3000, env: [],
    }] };
    const over = await plan("env.setBudget", { environmentId: otherId, budgetUsdMonthly: 5 });
    expect(over.details.join(" ")).toMatch(/plan estimate: \$7.00.*does not cap actual spend/i);
    expect(over.warnings.join(" ")).toMatch(/plan estimate.*exceeds this alert/i);
    const equal = await plan("env.setBudget", { environmentId: otherId, budgetUsdMonthly: 7 });
    expect(equal.warnings).toEqual([]);
    expect(equal.details.join(" ")).not.toMatch(/under that|over that|already costs/i);
    const removed = await plan("env.setBudget", { environmentId: otherId, budgetUsdMonthly: null });
    expect(removed.details.join(" ")).toMatch(/removes the plan spend alert.*other release checks are unchanged/i);
    expect(q.environment(otherId)!.policies.budgetUsdMonthly).toBeUndefined();
  });
});

describe("env.clone", () => {
  it("copies class, connection, region, budget and policy, and starts empty", async () => {
    await exec("env.setBudget", { environmentId: otherId, budgetUsdMonthly: 250 });
    await exec("env.updatePolicies", { environmentId: otherId, allowStatefulDeletion: true });

    const result = await exec("env.clone", { environmentId: otherId, name: "staging-copy" });
    expect(result.ok).toBe(true);
    const src = q.environment(otherId)!;
    const clone = q.environment((result.data as { environmentId: string }).environmentId)!;
    expect(clone.class).toBe(src.class);
    expect(clone.connectionId).toBe(src.connectionId);
    expect(clone.region).toBe(src.region);
    expect(clone.policies).toEqual(src.policies);
    expect(clone.deployedRevisionId).toBeUndefined();
    expect(clone.baseDomain).toContain("staging-copy");
  });

  it("refuses a name that is taken instead of silently picking another", async () => {
    const preview = await plan("env.clone", { environmentId: otherId, name: "sandbox" });
    expect(preview.blocked).toContain("already has an environment");
    const result = await exec("env.clone", { environmentId: otherId, name: "sandbox" });
    expect(result.ok).toBe(false);
    expect(result.error).toBe(preview.blocked);
    expect(q.environmentsOf(projectId)).toHaveLength(2);
  });
});

describe("env.setConnection", () => {
  function secondConnection(status: CloudConnection["status"] = "healthy"): CloudConnection {
    const conn: CloudConnection = {
      id: `conn-2-${status}`,
      workspaceId: "ws-test",
      provider: "sandbox",
      label: "Second sandbox",
      region: "local",
      status,
      grantedPermissions: [],
      createdAt: new Date().toISOString(),
    };
    db().connections.push(conn);
    save();
    return conn;
  }

  it("re-points the environment and leaves everything else alone", async () => {
    const conn = secondConnection();
    const result = await exec("env.setConnection", { environmentId: envId, connectionId: conn.id });
    expect(result.ok).toBe(true);
    expect(q.environment(envId)!.connectionId).toBe(conn.id);
    expect(q.environment(otherId)!.connectionId).not.toBe(conn.id);
  });

  it("refuses a disconnected connection at preview and apply without changing the saved target", async () => {
    const conn = secondConnection("disconnected");
    const preview = await plan("env.setConnection", { environmentId: envId, connectionId: conn.id });
    expect(preview.blocked).toMatch(/connection is unavailable/i);
    const before=q.environment(envId)!.connectionId;
    expect((await exec("env.setConnection",{environmentId:envId,connectionId:conn.id})).ok).toBe(false);
    expect(q.environment(envId)!.connectionId).toBe(before);
  });

  it("blocks the connection it already uses and one that is not in the workspace", async () => {
    const same = q.environment(envId)!.connectionId;
    expect((await plan("env.setConnection", { environmentId: envId, connectionId: same })).blocked)
      .toContain("saved as its hosting connection");
    expect(
      (await plan("env.setConnection", { environmentId: envId, connectionId: "nope" })).blocked
    ).toContain("not in this workspace");
  });
});

describe("env.delete", () => {
  it("refuses the only environment a project has", async () => {
    const solo = await exec("project.create", { name: "Solo" });
    const soloEnv = (solo.data as { environmentId: string }).environmentId;
    const preview = await plan("env.delete", { environmentId: soloEnv });
    expect(preview.blocked).toContain("only environment");
    expect((await exec("env.delete", { environmentId: soloEnv })).ok).toBe(false);
  });

  it("refuses while a deployment is still in flight", async () => {
    fakeDeployment(envId, "applying");
    const preview = await plan("env.delete", { environmentId: envId });
    expect(preview.blocked).toContain("applying");
    const result = await exec("env.delete", { environmentId: envId });
    expect(result.ok).toBe(false);
    expect(q.environment(envId)).toBeDefined();
  });

  it("removes the environment and its deployment records, and warns about what keeps running", async () => {
    fakeDeployment(envId, "succeeded", "rev-live");
    const env = q.environment(envId)!;
    db().revisions.push({
      id: "rev-live",
      projectId,
      number: 99,
      manifest: emptyManifest(),
      message: "live",
      author: ctx.actor,
      createdAt: new Date().toISOString(),
    });
    env.deployedRevisionId = "rev-live";
    save();

    const preview = await plan("env.delete", { environmentId: envId });
    expect(preview.warnings.join(" ")).toContain("revision 99");
    expect(preview.risk).toBe("high");

    const result = await exec("env.delete", { environmentId: envId });
    expect(result.ok).toBe(true);
    expect(q.environment(envId)).toBeUndefined();
    expect(q.deploymentsOf(envId)).toHaveLength(0);
    expect(q.revisionsOf(projectId).some((r) => r.id === "rev-live")).toBe(true);
  });
});

describe("project.delete", () => {
  it("refuses while any environment is mid-deployment", async () => {
    fakeDeployment(otherId, "awaiting_approval");
    const preview = await plan("project.delete", { projectId });
    expect(preview.blocked).toContain("awaiting_approval");
    const result = await exec("project.delete", { projectId });
    expect(result.ok).toBe(false);
    expect(result.error).toBe(preview.blocked);
    expect(q.project(projectId)).toBeDefined();
  });

  it("removes the project and everything under it, and nothing above it", async () => {
    fakeDeployment(envId, "succeeded");
    const otherProject = await exec("project.create", { name: "Keep me" });
    const keepId = (otherProject.data as { projectId: string }).projectId;

    const preview = await plan("project.delete", { projectId });
    expect(preview.blocked).toBeUndefined();
    expect(preview.details.join(" ")).toContain("Nothing in your cloud");

    const result = await exec("project.delete", { projectId });
    expect(result.ok).toBe(true);
    expect(q.project(projectId)).toBeUndefined();
    expect(q.environmentsOf(projectId)).toHaveLength(0);
    expect(q.deploymentsOf(envId)).toHaveLength(0);
    expect(db().revisions.filter((r) => r.projectId === projectId)).toHaveLength(0);
    expect(q.project(keepId)).toBeDefined();
    expect(db().connections.length).toBeGreaterThan(0); // connections outlive projects
  });
});

describe("record deletion only retires known local sandbox records", () => {
  beforeEach(() => {
    db().members.push({ id: ctx.actor.id, workspaceId: ctx.workspaceId, name: "Admin", email: "admin@example.test", role: "admin" });
  });
  afterEach(() => vi.unstubAllEnvs());

  async function kept() {
    const before = JSON.stringify(db());
    for (const [action, input] of [
      ["project.delete", { projectId }], ["env.delete", { environmentId: envId }],
    ] as const) {
      const preview = await plan(action, input);
      expect(preview.blocked).toContain("does not stop resources or charges");
      const result = await exec(action, input);
      expect(result).toMatchObject({ ok: false, error: preview.blocked });
      expect(JSON.stringify(db())).toBe(before);
    }
  }

  it.each([
    ["hosted", "ZENITH_HOSTED_MODE", "1"],
    ["private beta", "ZENITH_BETA_PROFILE", "aws-private"],
    ["serverless", "ZENITH_SERVERLESS", "1"],
    ["remote control store", "ZENITH_PLATFORM_DB", "postgres"],
  ])("preserves even simulator-looking records on a %s install", async (_label, key, value) => {
    vi.spyOn(await import("@/lib/capabilities/platform"), "isMemoryStoreEnabled").mockReturnValue(true);
    vi.stubEnv(key, value);
    await kept();
  });

  it.each(["AWS", "managed", "missing", "foreign", "target", "rebound", "unknown receipt", "missing live revision"])(
    "preserves lifecycle records when stored evidence is %s", async (kind) => {
      const env = q.environment(envId)!;
      const current = q.connection(env.connectionId)!;
      if (kind === "AWS") current.provider = "aws";
      if (kind === "managed") env.managementMode = "fully_managed";
      if (kind === "missing") env.connectionId = "missing";
      if (kind === "foreign") current.workspaceId = "different-workspace";
      if (kind === "target") env.target = { provider: "aws", region: "ap-south-1", selectedAt: env.createdAt };
      if (kind === "rebound") fakeDeployment(envId, "succeeded").executor = "workflow";
      if (kind === "unknown receipt") fakeDeployment(envId, "succeeded").outputs = [
        { key: "website", label: "Website", value: "https://example.test", kind: "url", targetId: "site" },
      ];
      if (kind === "missing live revision") env.deployedRevisionId = "untracked";
      await kept();
    }
  );

  it("retains an environment-less project in a hosted installation", async () => {
    const result = await exec("project.create", { name: "No environment yet", withEnvironment: false });
    const id = (result.data as { projectId: string }).projectId;
    vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
    expect((await exec("project.delete", { projectId: id })).ok).toBe(false);
    expect(q.project(id)).toBeDefined();
  });

  it("rechecks a cloud rebind made after an eligible local preview", async () => {
    expect((await plan("project.delete", { projectId })).blocked).toBeUndefined();
    q.connection(q.environment(envId)!.connectionId)!.provider = "aws";
    expect((await exec("project.delete", { projectId, teardownVerified: true })).ok).toBe(false);
    expect(q.project(projectId)).toBeDefined();
  });
});
