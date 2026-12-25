/**
 * The cloud-dispatch hold at the deepest start point: actual SQL and broker, a fake Temporal client that records every call.
 * No engine runs here, so "read back" means the original attempt was looked up and nothing was sent.
 */
import { randomUUID } from "node:crypto";
import type { Client } from "@temporalio/client";
import { defaultDataConverter } from "@temporalio/common";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CloudDispatchHeldError } from "@/lib/beta/profile";
import { digest } from "@/lib/controlplane/digest";
import { migration0012WorkflowStartIntents } from "@/lib/controlplane/db/migrations/0012_workflow_start_intents";
import * as intents from "@/lib/controlplane/db/repos/workflow-start-intents";
import { createIsolatedWorkflowStarterForTests, recoverWorkflowStartIntent, WorkflowStartUnconfirmedError } from "@/lib/workflows/start-intent";
import { temporalConfigFromEnv } from "@/lib/workflows/config";
import { approveAs, closeSharedPgliteAfterAll, makeHarness, PG_URL, proposeOk, requestFor, requireApproval, scriptedEngine, user } from "../capabilities/support";

closeSharedPgliteAfterAll();
const set = (beta?: string, dispatch?: string) => { vi.stubEnv("ZENITH_BETA_PROFILE", beta); vi.stubEnv("ZENITH_CLOUD_DISPATCH", dispatch); };
beforeEach(() => set());
afterEach(() => vi.unstubAllEnvs());

const config = temporalConfigFromEnv({ ZENITH_TEMPORAL_ADDRESS: "127.0.0.1:1", ZENITH_TEMPORAL_NAMESPACE: "hold-test" });
const taskQueue = "hold-queue";

async function fixture(capability: "service.restart" | "deployment.deploy" = "service.restart") {
  const h = await makeHarness({ kind: PG_URL ? "postgres" : "pglite", engine: scriptedEngine("start-hold", () => requireApproval(1, "admin")) });
  const db = h.db!; await db.exec(migration0012WorkflowStartIntents.sql);
  const revisionId = "rev-1", deploymentId = "dep-1";
  const p = await proposeOk(h, requestFor(h, capability, "prod", capability === "deployment.deploy" ? { input: { revisionId, deploymentId } } : {}), user("bob"));
  await approveAs(h, p.operation, "erin");
  await h.broker.beginExecution({ workspaceId: h.ids.wsA, operationId: p.id, holder: `workflow:${p.id}`, audience: "worker", leaseMs: 60_000 });
  const base = { workspaceId: h.ids.wsA, operationId: p.id, environmentId: h.ids.envAProd };
  const kind = capability === "service.restart" ? "dayTwo" as const : "deploy" as const;
  const input = kind === "dayTwo" ? { ...base, capability }
    : { ...base, projectId: h.ids.projA, revisionId, deploymentId, connectionId: "conn-1", preApproved: true, build: false };
  const send = vi.fn(async () => ({ runId: randomUUID() }));
  const describeRun = vi.fn(async () => { throw Object.assign(new Error("not found"), { code: 5 }); });
  const client = { options: { namespace: config.namespace, loadedDataConverter: { ...defaultDataConverter, payloadCodecs: [] } }, withDeadline: (_at: number, fn: () => unknown) => fn(),
    workflowService: { startWorkflowExecution: send, describeWorkflowExecution: describeRun } } as unknown as Client;
  const store = intents.createIsolatedStartIntentStoreForTests(h.broker);
  const request: intents.StartRequest = { kind, arguments: input as intents.ScalarArguments, namespace: config.namespace, endpointDigest: digest({ address: config.address, tls: config.tls }), taskQueue };
  const starter = createIsolatedWorkflowStarterForTests(db, h.broker, client, config, taskQueue);
  return { h, db, client, input, kind, send, describeRun, store, request, ids: base,
    reservation: { workspaceId: h.ids.wsA, projectId: h.ids.projA, environmentId: h.ids.envAProd, deploymentId, revisionId },
    start: (admission?: Parameters<typeof starter.start>[2]) => starter.start(kind, input, admission),
    recover: (deps = {}) => recoverWorkflowStartIntent(db, h.ids.wsA, p.id, { config, getClient: async () => client, store, ...deps }),
    row: () => intents.get(db, h.ids.wsA, p.id) };
}

it.each([["aws-private", undefined], [undefined, "off"]])("profile %s, dispatch %s: a write leaves no intent row and sends nothing", async (beta, dispatch) => {
  for (const capability of ["service.restart", "deployment.deploy"] as const) {
    const f = await fixture(capability); set(beta, dispatch);
    await expect(f.start()).rejects.toMatchObject({ name: "CloudDispatchHeldError", code: "cloud_dispatch_held", reason: "held" });
    expect(await f.row()).toBeNull(); expect(f.send).not.toHaveBeenCalled(); expect(f.describeRun).not.toHaveBeenCalled();
    set();
  }
});
it.each([["destroy", "infrastructureDestroyWorkflow"], ["teardownReview", "teardownReviewWorkflow"]] as const)("%s passes the hold and is sent", async (kind, workflowType) => {
  // Only the intent store is modeled here: a real destroy proposal needs a reviewed teardown plan, which is not what this proves.
  const f = await fixture(); const args = { workspaceId: f.ids.workspaceId, operationId: f.ids.operationId, environmentId: f.ids.environmentId };
  const row = { phase: "prepared", attempt_id: randomUUID(), binding: { ...f.request, kind, arguments: args, workflowType, workflowId: "op-1" } } as unknown as intents.WorkflowStartIntent;
  const prepare = vi.fn(async () => row), claim = vi.fn(async () => ({ intent: { ...row, phase: "attempted" as const }, dispatch: true }));
  const spy = vi.spyOn(intents, "createIsolatedStartIntentStoreForTests").mockReturnValue({ prepare, claim });
  try {
    set("aws-private");
    await expect(createIsolatedWorkflowStarterForTests(f.db, f.h.broker, f.client, config, taskQueue).start(kind, args)).rejects.toBeInstanceOf(WorkflowStartUnconfirmedError); // the fake engine offers no readback
    expect(prepare).toHaveBeenCalledTimes(1); expect(claim).toHaveBeenCalledTimes(1); expect(f.send).toHaveBeenCalledTimes(1);
  } finally { spy.mockRestore(); }
});
it("the switch on restores the write", async () => {
  const f = await fixture(); set("aws-private", "on");
  await expect(f.start()).rejects.toBeInstanceOf(WorkflowStartUnconfirmedError);
  expect(f.send).toHaveBeenCalledTimes(1);
});
it("a deploy under the profile needs a reservation naming exactly this start", async () => {
  const f = await fixture("deployment.deploy"); set("aws-private", "on");
  await expect(f.start()).rejects.toMatchObject({ reason: "unreserved" });
  for (const key of ["workspaceId", "projectId", "environmentId", "deploymentId", "revisionId"] as const)
    await expect(f.start({ reservation: { ...f.reservation, [key]: "other" } })).rejects.toBeInstanceOf(CloudDispatchHeldError);
  expect(await f.row()).toBeNull();
  await expect(f.start({ reservation: f.reservation })).rejects.toBeInstanceOf(WorkflowStartUnconfirmedError);
  expect(f.send).toHaveBeenCalledTimes(1);
});
it("an attempted start is still read back while held, and never sent again", async () => {
  const f = await fixture(); await f.store.prepare(f.db, f.request); await f.store.claim(f.db, f.request); set("aws-private");
  await expect(f.start()).rejects.toBeInstanceOf(WorkflowStartUnconfirmedError);
  expect(f.describeRun).toHaveBeenCalledTimes(1); expect(f.send).not.toHaveBeenCalled();
});
it("recovery neither resends nor starts while held, and does both once lifted", async () => {
  const attempted = await fixture(); await attempted.store.prepare(attempted.db, attempted.request); await attempted.store.claim(attempted.db, attempted.request);
  const prepared = await fixture(); await prepared.store.prepare(prepared.db, prepared.request);
  set(undefined, "off");
  expect(await attempted.recover()).toBe("retry"); expect(attempted.describeRun).toHaveBeenCalledTimes(1);
  expect(await prepared.recover()).toBe("retry"); expect((await prepared.row())?.phase).toBe("prepared");
  expect(attempted.send).not.toHaveBeenCalled(); expect(prepared.send).not.toHaveBeenCalled();
  set();
  await attempted.recover(); await prepared.recover();
  expect(attempted.send).toHaveBeenCalledTimes(1); expect(prepared.send).toHaveBeenCalledTimes(1);
});
it("recovery of a prepared deploy under the profile needs its reservation read back", async () => {
  const f = await fixture("deployment.deploy"); await f.store.prepare(f.db, f.request); set("aws-private", "on");
  expect(await f.recover()).toBe("refused"); expect(f.send).not.toHaveBeenCalled();
  await f.recover({ reservation: async () => f.reservation });
  expect(f.send).toHaveBeenCalledTimes(1);
});
