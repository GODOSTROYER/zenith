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

  it("does not silently select the first AWS account from a provider/region plan",async()=>{
    const env=db().environments[0], current=db().connections[0];
    const a={...current,id:"saved-aws-a",label:"First AWS"},b={...current,id:"saved-aws-b",label:"Second AWS"};
    db().connections.push(a,b);current.provider="sandbox";
    const input={environmentId:env.id,provider:"aws",region:"us-east-1"};
    const quote=getAction("env.setTarget"), original=JSON.stringify(env);
    expect((await quote.plan(ctx,input)).blocked).toMatch(/choose the exact account/i);
    expect(await quote.execute(ctx,input)).toMatchObject({ok:false});
    expect(JSON.stringify(env)).toBe(original);
    // When a specific one is already saved, reordering other accounts must not change it.
    env.connectionId=b.id;const saved=env.connectionId;
    expect((await quote.plan(ctx,input)).blocked).toBeUndefined();expect((await quote.execute(ctx,input)).ok).toBe(true);
    expect(env.connectionId).toBe(saved);expect(env.connectionGeneration).toBeUndefined();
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
