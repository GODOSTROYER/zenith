/**
 * The operator drill in docs/platform/operations/BETA-GUARDRAILS.md, on the real code: product actions, broker, admission and an
 * in-memory PostgreSQL control store. Only the workflow gateway and the recorded destroy plan are fakes. No cloud is involved.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tempDataDir } from "../_support/data-dir";
tempDataDir("zenith-pause-drill-", { fast: true });
const { ctx, seed, ready } = await import("../bridge/support");
const { makePlan, change } = await import("../execution/fakes/fixtures");
const { awsAllowed } = await import("../_support/aws-target");
const { makeHarness, scriptedEngine, allowDecision, sessionFor, closeSharedPgliteAfterAll } = await import("../capabilities/support");
const { db: product } = await import("@/lib/db/store");
const { runAction } = await import("@/lib/actions/core");
const { ensureEngine } = await import("@/lib/engine/engine");
const { cloudStartBlock } = await import("@/lib/beta/profile");
const { setBridgeDepsForTests } = await import("@/lib/bridge/deps");
const { cancelWorkflowDeployment, deliverPlanApproval } = await import("@/lib/bridge/lifecycle");
const { createBroker, setPlatformBrokerForTests } = await import("@/lib/capabilities/platform");
const { buildPlanFacts } = await import("@/lib/capabilities/evaluate");
const { productRoleResolver, productScopeResolver } = await import("@/lib/capabilities/product-adapters");
const { cleanupWriterBarriers } = await import("@/lib/controlplane/db/repos");
const { pauseForSpendAlert } = await import("@/lib/env-lifetime/spend-stop");
const { planEvidence } = await import("@/lib/execution/plan-evidence");
const { assertDispatchAdmitted, beginRequest } = await import("@/lib/ops/admission");
const { opsLimitsFromEnv } = await import("@/lib/ops/config");
const { buildRuntime, setOpsRuntimeForTests } = await import("@/lib/ops/runtime");
const { drainStatus, setMaintenance } = await import("@/lib/ops/store");
closeSharedPgliteAfterAll();
await import("@/lib/actions/defs");

type Harness = Awaited<ReturnType<typeof makeHarness>>;
let h: Harness, sql: NonNullable<Harness["db"]>, broker: ReturnType<typeof createBroker>, runtime: ReturnType<typeof buildRuntime>;
const gateway = { startDeploy: vi.fn(async () => ({})), startDestroy: vi.fn(async () => undefined), signalApproval: vi.fn(async () => ({ delivered: true as const })), cancelOperation: vi.fn(async () => ({ delivered: true as const })) };
const operator = { kind: "user" as const, id: ctx.actor.id, name: ctx.actor.name };
const act = async (id: string, input: unknown = {}) => (await runAction(id, ctx, input, { mode: "execute" })).result!;
const status = async (operationId: string) => (await h.store.getOperation(ctx.workspaceId, operationId))!.status;
const latest = () => product().deployments.at(-1)!;
const settle = async () => { const d = latest(); await broker.completeExecution({ workspaceId: ctx.workspaceId, operationId: d.operationId!, outcome: "succeeded" }); d.status = "succeeded"; };

beforeEach(async () => {
  vi.clearAllMocks(); vi.stubEnv("ZENITH_PLATFORM_DB", "pglite"); vi.stubEnv("ZENITH_BETA_PROFILE", undefined); vi.stubEnv("ZENITH_CLOUD_DISPATCH", undefined);
  seed(); ensureEngine();
  h = await makeHarness({ kind: "pglite", engine: scriptedEngine("drill", () => allowDecision()) });
  sql = h.db!;
  await sql.query("delete from platform.ops_maintenance");
  broker = createBroker({ ...h.deps, scopes: productScopeResolver(), roles: productRoleResolver() });
  setPlatformBrokerForTests(broker);
  setBridgeDepsForTests({ broker: async () => broker, workflows: gateway, readiness: async () => ready, platformConnection: async () => ({ status: "verified" as const }), ...awsAllowed, teardownSession: async (c) => sessionFor(c.actor.id) });
  vi.spyOn(cleanupWriterBarriers, "preview").mockResolvedValue({ unknownHistory: 0, grants: 0, handoffs: 0, reservations: 0 });
  runtime = buildRuntime(opsLimitsFromEnv({}), async () => sql);
  setOpsRuntimeForTests(runtime);
});
afterEach(() => { setOpsRuntimeForTests(undefined); setBridgeDepsForTests(null); setPlatformBrokerForTests(null); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

/** A teardown a person has approved, from a recorded destroy plan. */
async function approvedTeardown() {
  const scope = { workspaceId: ctx.workspaceId, projectId: ctx.projectId, environmentId: ctx.environmentId };
  const plan = makePlan({ changes: [change({ address: "aws_ecs_service.web", type: "aws_ecs_service", action: "delete" })] });
  const facts = buildPlanFacts(plan)!;
  const source = await broker.propose({ capability: "infrastructure.plan", scope }, operator, { plan });
  vi.spyOn(h.store, "getPlanEvidence").mockResolvedValue({ id: "drill-evidence", workspaceId: ctx.workspaceId, operationId: source.operation.id, kind: "tofu_plan", digest: plan.planDigest,
    summary: { ...planEvidence({ plan, facts, cost: {}, graphDigest: "a".repeat(64), stage: "plan" }).summary, destroy: true, destroyAddresses: ["service/web"], statefulDeletes: [], retained: [] }, simulated: false, createdAt: new Date().toISOString() });
  const proposed = await act("env.teardown", { environmentId: ctx.environmentId });
  expect(proposed).toMatchObject({ ok: true });
  const op = (await h.store.getOperation(ctx.workspaceId, (proposed.data as { operationId: string }).operationId))!;
  return (await broker.approve({ workspaceId: ctx.workspaceId, operationId: op.id, proposalDigest: op.proposalDigest, approver: { kind: "user", id: "admin-b", name: "Admin B" }, session: sessionFor("admin-b") })).operation;
}

describe("the operator drill", () => {
  it.each([
    ["an operator", () => setMaintenance(sql, { mode: "dispatch_paused", reason: "Drill", actor: "operator" })],
    ["a spend alert", async () => (await pauseForSpendAlert(sql, { MessageId: `drill-${Math.random()}`.slice(0, 20), TopicArn: "arn:aws:sns:eu-west-1:123456789012:t", Timestamp: new Date().toISOString() })).state],
  ])("pauses, refuses new starts, keeps cancel, rollback and teardown, and resumes (%s)", async (_who, pause) => {
    runtime.maintenance.prime(await pause());

    // A new deployment is recorded but not claimed or started.
    expect(await act("deploy.apply")).toMatchObject({ error: expect.stringContaining("paused") });
    const held = latest();
    expect(await status(held.operationId!)).toBe("approved");
    expect(gateway.startDeploy).not.toHaveBeenCalled();
    // The cancel request is served, and the waiting deployment ends without having started.
    (await beginRequest({ method: "POST", pathname: `/api/platform/v1/operations/${held.operationId}/cancel`, headers: new Headers(), requestId: "drill" })).finish(200);
    expect(await cancelWorkflowDeployment(ctx, held)).toMatchObject({ ok: true });
    expect(await status(held.operationId!)).toBe("cancelled");

    // Rollback starts.
    expect(await act("deploy.rollback", { toRevisionId: "bridge-r1" })).toMatchObject({ ok: true });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
    expect(await status(latest().operationId!)).toBe("running");
    await settle();

    // Teardown starts after a person approves it.
    const teardown = await approvedTeardown();
    expect(await deliverPlanApproval(teardown)).toEqual({ delivered: true });
    expect(gateway.startDestroy).toHaveBeenCalledTimes(1);
    await broker.completeExecution({ workspaceId: ctx.workspaceId, operationId: teardown.id, outcome: "succeeded" });
    expect(await drainStatus(sql, 10)).toMatchObject({ drained: true });

    runtime.maintenance.prime(await setMaintenance(sql, { mode: "off", actor: "operator" }));
    expect(await act("deploy.apply")).toMatchObject({ ok: true });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(2);
    await settle();
  });

  it("cancels work that is already running while paused", async () => {
    expect(await act("deploy.apply")).toMatchObject({ ok: true });
    runtime.maintenance.prime(await setMaintenance(sql, { mode: "dispatch_paused", reason: "Drill", actor: "operator" }));
    expect(await cancelWorkflowDeployment(ctx, latest())).toMatchObject({ ok: true });
    expect(gateway.cancelOperation).toHaveBeenCalledTimes(1);
    await settle();
  });

  it("takes the word of the stored operation, not of the caller, and only within the workspace", async () => {
    runtime.maintenance.prime(await setMaintenance(sql, { mode: "dispatch_paused", reason: "Drill", actor: "operator" }));
    await act("deploy.apply");
    const deploy = latest().operationId!;
    const start = (workspaceId: string, operationId?: string) => assertDispatchAdmitted({ workspaceId, kind: "deploy", operationId }).then(() => "admitted", (e: { code: string }) => e.code);
    expect(await start(ctx.workspaceId, deploy)).toBe("maintenance_dispatch_paused");
    expect(await start(ctx.workspaceId)).toBe("maintenance_dispatch_paused");
    expect(await start(ctx.workspaceId, "no-such-operation")).toBe("maintenance_dispatch_paused");
    await cancelWorkflowDeployment(ctx, latest());
    await act("deploy.rollback", { toRevisionId: "bridge-r1" });
    const rollback = latest().operationId!;
    expect(await start(ctx.workspaceId, rollback)).toBe("admitted");
    expect(await start("another-workspace", rollback)).toBe("maintenance_dispatch_paused");
    await settle();
  });

  it("refuses every start in read-only maintenance, and keeps the rollback approved", async () => {
    runtime.maintenance.prime(await setMaintenance(sql, { mode: "read_only", reason: "Drill", actor: "operator" }));
    await act("deploy.rollback", { toRevisionId: "bridge-r1" });
    expect(await status(latest().operationId!)).toBe("approved");
    expect(gateway.startDeploy).not.toHaveBeenCalled();
    expect(await deliverPlanApproval(await (async () => { await cancelWorkflowDeployment(ctx, latest()); return approvedTeardown(); })())).toMatchObject({ delivered: false });
    expect(gateway.startDestroy).not.toHaveBeenCalled();
    runtime.maintenance.prime(await setMaintenance(sql, { mode: "off", actor: "operator" }));
  });

  it("the cloud switch also lets teardown and its review through when it holds everything else", () => {
    const env = { ZENITH_BETA_PROFILE: "aws-private", ZENITH_CLOUD_DISPATCH: "off" } as unknown as NodeJS.ProcessEnv;
    expect(cloudStartBlock({ kind: "destroy" }, env)).toBeUndefined();
    expect(cloudStartBlock({ kind: "teardownReview" }, env)).toBeUndefined();
    expect(cloudStartBlock({ kind: "deploy", reserved: true }, env)).toMatchObject({ reason: "held" });
  });
});
