import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tempDataDir } from "../_support/data-dir";
import { runnerInput, runnerInputs } from "../connections/runner-inputs";
tempDataDir("zenith-guided-beta-connections-", { fast: true });
const { ctx, seed } = await import("../bridge/support");
const { db } = await import("@/lib/db/store");
const { getAction } = await import("@/lib/actions/core");
const { createRunnerConnection, createProviderConnection } = await import("@/lib/connections/service");
const { cloudAccountRows, checkableConnections } = await import("@/lib/view/setup-connections");
await import("@/lib/actions/defs/connection-kubernetes");
await import("@/lib/actions/defs/connection-lifecycle");
await import("@/lib/actions/defs/connection");
await import("@/lib/connections/runner-action");
await import("@/lib/actions/defs/env-target");

beforeEach(() => { seed("aws"); vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private"); });
afterEach(() => vi.unstubAllEnvs());

describe("new beta connections and selections (offline)", () => {
  it("uses the same policy for the REST lifecycle service and customer runner creation", async () => {
    const before = JSON.stringify(db().connections);
    await expect(createProviderConnection(ctx, { provider: "gcp", input: runnerInputs.gcp })).rejects.toThrow(/only aws/i);
    await expect(createProviderConnection(ctx, { provider: "zenith", input: {} })).rejects.toThrow(/only aws/i);
    await expect(createRunnerConnection(ctx, runnerInput("oci"))).rejects.toThrow(/only aws/i);
    const preview = await getAction("connection.createRunner").plan(ctx, runnerInput("azure"));
    expect(preview.blocked).toMatch(/only aws/i);
    expect(JSON.stringify(db().connections)).toBe(before);
  });

  it.each([
    ["connection.create", { provider: "azure" }],
    ["connection.createKubernetes", { ...runnerInputs.kubernetes, scopedGuest: true }],
    ["env.setTarget", { provider: "gcp", region: "us-central1" }],
  ] as const)("keeps %s plan and direct execution consistent", async (id, input) => {
    const action = getAction(id);
    const before = JSON.stringify(db());
    const plan = await action.plan(ctx, input);
    expect(plan.blocked).toMatch(/only aws/i);
    expect(await action.execute(ctx, input)).toMatchObject({ ok: false, error: plan.blocked });
    expect(JSON.stringify(db())).toBe(before);
  });

  it("shows a legacy account without allowing a new or rebound environment to target it", async () => {
    const legacy = { ...db().connections[0], id: "previous-target", provider: "zenith" as const, label: "Existing cluster" };
    db().connections.push(legacy);
    const old = db().environments[0].connectionId;
    expect(checkableConnections(db().connections, true).map(c => c.id)).toEqual([old]);
    expect(checkableConnections(db().connections).map(c => c.id)).toContain(legacy.id);
    const rows = cloudAccountRows({ providers: [], connections: db().connections, role: "admin", awsOnly: true, env: { connectionId: legacy.id } });
    expect(rows.find(row => row.providerId === "zenith")).toMatchObject({ current: true, connectionId: legacy.id, action: { kind: "none" } });
    await expect(getAction("env.setConnection").plan(ctx, { connectionId: legacy.id })).resolves.toMatchObject({ blocked: expect.stringMatching(/only aws/i) });
    expect(await getAction("env.setConnection").execute(ctx, { connectionId: legacy.id })).toMatchObject({ ok: false, error: expect.stringMatching(/only aws/i) });
    await expect(getAction("env.create").execute(ctx, { name: "staging-copy", connectionId: legacy.id })).rejects.toThrow(/only aws/i);
    expect(db().environments).toHaveLength(1);
    expect(db().environments[0].connectionId).toBe(old);
    expect(db().connections).toContainEqual(legacy);
  });
});
