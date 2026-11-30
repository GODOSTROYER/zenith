import { expect, it, vi } from "vitest";

const scope = vi.hoisted(() => vi.fn(async () => "loaded"));
vi.mock("@/lib/execution/product-port", () => ({ workerStoreScope: scope }));
vi.mock("@/lib/agent-access/v3/adapters", () => ({ productReads: () => ({}) }));
vi.mock("@/lib/platform/agent-ports", () => ({ composeAgentPorts: () => ({}) }));
vi.mock("@/lib/platform/credentials", () => ({ platformCredentialBroker: () => ({}) }));
vi.mock("@/lib/platform/optimizer", () => ({ composeOptimizerPorts: () => ({}) }));
vi.mock("@/lib/cost/optimizer/measurement-ports", () => ({ createMeasurementDeps: () => ({}) }));

const { runSweepOptimizer } = await import("@/lib/cost/optimizer/sweep-step");
const dbWith = (rows: unknown[]) => ({ query: vi.fn(async () => rows) }) as never;
const sweep = (db: never) => runSweepOptimizer(db, {} as never, {} as never, {});

it("loads no product store while no environment has opted in", async () => {
  expect(await sweep(dbWith([]))).toMatchObject({ environments: 0, proposed: 0 });
  expect(scope).not.toHaveBeenCalled();
});

it("runs in the worker scope once one has", async () => {
  expect(await sweep(dbWith([{ workspace_id: "ws-1", environment_id: "env-1" }]))).toBe("loaded");
  expect(scope).toHaveBeenCalledOnce();
});
