/** The web path under the cloud-dispatch hold. Real broker and product store; the workflow gateway is a fake. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { tempDataDir } from "../_support/data-dir";
import { awsAllowed } from "../_support/aws-target";
tempDataDir("zenith-bridge-hold-", { fast: true });
const { ctx, seed, ready } = await import("./support");
const { db } = await import("@/lib/db/store");
const { runAction } = await import("@/lib/actions/core");
const { ensureEngine } = await import("@/lib/engine/engine");
const { setBridgeDepsForTests } = await import("@/lib/bridge/deps");
const { beginWorkflow } = await import("@/lib/bridge/lifecycle");
const { createBroker, setPlatformBrokerForTests } = await import("@/lib/capabilities/platform");
const { productRoleResolver, productScopeResolver } = await import("@/lib/capabilities/product-adapters");
const { makeHarness, scriptedEngine, allowDecision, requireApproval, closeSharedPgliteAfterAll } = await import("../capabilities/support");
closeSharedPgliteAfterAll();
await import("@/lib/actions/defs");

let h: Awaited<ReturnType<typeof makeHarness>>;
let broker: ReturnType<typeof createBroker>;
const gateway = { startDeploy: vi.fn(async () => ({})), signalApproval: vi.fn(async () => ({ delivered: true as const })), cancelOperation: vi.fn(async () => ({ delivered: true as const })) };
const apply = async () => (await runAction("deploy.apply", ctx, {}, { mode: "execute" })).result!;
beforeEach(async () => {
  vi.clearAllMocks(); vi.stubEnv("ZENITH_BETA_PROFILE", undefined); vi.stubEnv("ZENITH_CLOUD_DISPATCH", undefined);
  (await import("@/lib/ops/runtime")).setOpsRuntimeForTests(undefined);
  seed(); ensureEngine();
  h = await makeHarness({ engine: scriptedEngine("hold-v1", () => allowDecision()) });
  broker = createBroker({ ...h.deps, scopes: productScopeResolver(), roles: productRoleResolver() });
  setPlatformBrokerForTests(broker);
  setBridgeDepsForTests({ ...awsAllowed, workflows: gateway, readiness: async () => ready, platformConnection: async () => ({ status: "verified" as const }) });
});
afterEach(() => { setBridgeDepsForTests(null); setPlatformBrokerForTests(null); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it.each([["aws-private", undefined], ["aws-private", "on"], [undefined, "off"]])("profile %s, dispatch %s: a deploy leaves no proposal, claim or start", async (beta, dispatch) => {
  vi.stubEnv("ZENITH_BETA_PROFILE", beta); vi.stubEnv("ZENITH_CLOUD_DISPATCH", dispatch);
  const propose = vi.spyOn(broker, "propose"), begin = vi.spyOn(broker, "beginExecution");
  expect(await apply()).toMatchObject({ ok: false });
  expect(propose).not.toHaveBeenCalled(); expect(begin).not.toHaveBeenCalled(); expect(gateway.startDeploy).not.toHaveBeenCalled();
  expect(db().deployments).toHaveLength(0);
});
it("an operation approved before the hold keeps its approval and starts once the switch is on", async () => {
  h.setEngine(scriptedEngine("hold-approval", () => requireApproval(1)));
  expect((await apply()).ok).toBe(true);
  h.setEngine(scriptedEngine("hold-allow", () => allowDecision()));
  const d = db().deployments.at(-1)!, op = (await h.store.getOperation(ctx.workspaceId, d.operationId!))!;
  await broker.approve({ workspaceId: ctx.workspaceId, operationId: op.id, proposalDigest: op.proposalDigest, approver: { kind: "user", id: "admin-b", name: "Admin B" }, session: { method: "browser_session", subject: "admin-b", verifiedAtMs: Date.now() } });
  const begin = vi.spyOn(broker, "beginExecution");
  vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off");
  expect(await beginWorkflow(ctx, d)).toMatchObject({ ok: false, error: expect.stringContaining("on hold") });
  expect(begin).not.toHaveBeenCalled(); expect(gateway.startDeploy).not.toHaveBeenCalled();
  expect((await h.store.getOperation(ctx.workspaceId, op.id))!.status).toBe("approved");
  vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
  expect(await beginWorkflow(ctx, d)).toMatchObject({ ok: true });
  expect(begin).toHaveBeenCalledTimes(1); expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
});
