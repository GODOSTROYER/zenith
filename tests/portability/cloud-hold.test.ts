/** Starting an approved portability operation under the cloud-dispatch hold. The broker and the workflow engine are fakes. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CloudDispatchHeldError } from "@/lib/beta/profile";
import type { Broker } from "@/lib/capabilities/platform";
import type { Principal } from "@/lib/controlplane/types";
import { startPortabilityOperation } from "@/lib/portability/start";

beforeEach(async () => { (await import("@/lib/ops/runtime")).setOpsRuntimeForTests(undefined); vi.stubEnv("ZENITH_BETA_PROFILE", undefined); vi.stubEnv("ZENITH_CLOUD_DISPATCH", undefined); });
afterEach(() => vi.unstubAllEnvs());

function run(capability: string, status = "approved") {
  const beginExecution = vi.fn(async () => ({})), start = vi.fn(async () => ({ workflowId: "op-o", runId: "run" }));
  const operation = { id: "o", workspaceId: "ws", environmentId: "env", capability, status, principal: { kind: "user", id: "casey" } };
  const broker = { getOperationDetail: async () => ({ operation }), beginExecution } as unknown as Broker;
  const go = () => startPortabilityOperation(broker, { workspaceId: "ws", operationId: "o", caller: { kind: "user", id: "casey" } as Principal }, { available: async () => ({ available: true }), start });
  return { beginExecution, start, go };
}

it.each([["aws-private", undefined], [undefined, "off"]])("profile %s, dispatch %s: refuses writes before the claim", async (beta, dispatch) => {
  vi.stubEnv("ZENITH_BETA_PROFILE", beta); vi.stubEnv("ZENITH_CLOUD_DISPATCH", dispatch);
  for (const capability of ["data.export", "data.import", "resource.adopt"]) {
    const op = run(capability);
    await expect(op.go()).rejects.toMatchObject({ code: "invalid_state", details: { status: "approved", reason: "cloud_dispatch_held" } });
    expect(op.beginExecution).not.toHaveBeenCalled(); expect(op.start).not.toHaveBeenCalled();
  }
});
it("still releases an adopted object and reads back a running operation", async () => {
  vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
  const release = run("resource.release"), running = run("data.export", "running");
  await expect(release.go()).resolves.toMatchObject({ startedNow: true });
  await expect(running.go()).resolves.toMatchObject({ startedNow: false, workflow: { runId: "run" } });
  expect(running.beginExecution).not.toHaveBeenCalled();
});
it("starts as before when the switch is on", async () => {
  vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private"); vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
  const op = run("data.export");
  await expect(op.go()).resolves.toMatchObject({ startedNow: true });
  expect(op.beginExecution).toHaveBeenCalledTimes(1); expect(op.start).toHaveBeenCalledTimes(1);
});
it("names a hold met at the start itself", async () => {
  const op = run("data.export"); op.start.mockRejectedValue(new CloudDispatchHeldError({ reason: "held", message: "Held." }));
  await expect(op.go()).rejects.toMatchObject({ code: "invalid_state", message: "Held.", details: { reason: "cloud_dispatch_held" } });
});
