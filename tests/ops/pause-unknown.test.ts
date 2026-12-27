/** Dispatch while nobody knows whether a pause is set. The control store is a small fake. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Sql } from "@/lib/controlplane/types";
import { assertDispatchAdmitted } from "@/lib/ops/admission";
import { opsLimitsFromEnv } from "@/lib/ops/config";
import { buildRuntime, setOpsRuntimeForTests } from "@/lib/ops/runtime";

/** `maintenance`: what reading the pause does. Quotas and counts stay readable throughout. */
function install(maintenance: () => Promise<unknown[]>) {
  const sql: Sql = {
    async query<T>(text: string): Promise<T[]> {
      if (text.includes("from platform.ops_maintenance where")) return await maintenance() as T[];
      if (text.includes("from platform.operations")) return [{ n: 0 }] as T[];
      return [];
    },
    tx: async (fn) => fn(sql),
  };
  setOpsRuntimeForTests(buildRuntime(opsLimitsFromEnv({}), async () => sql));
}
const paused = [{ mode: "dispatch_paused", reason: "AWS spend alert received", version: 3, updated_by: "system:spend-alert", updated_at: "now" }];
const deploy = () => assertDispatchAdmitted({ workspaceId: "ws", kind: "deploy", operationId: "op" });

beforeEach(() => { vi.stubEnv("ZENITH_PLATFORM_DB", "pglite"); });
afterEach(() => { setOpsRuntimeForTests(undefined); vi.unstubAllEnvs(); });

describe("starting a deployment in a process that has not read the pause yet", () => {
  it("control: refuses while paused and starts while not paused", async () => {
    install(async () => paused);
    await expect(deploy()).rejects.toMatchObject({ code: "maintenance_dispatch_paused" });
    install(async () => []);
    await expect(deploy()).resolves.toBeUndefined();
  });
  it("refuses when the pause cannot be read", async () => {
    install(async () => { throw new Error("relation unreadable"); });
    await expect(deploy()).rejects.toMatchObject({ name: "BackpressureError" });
  });
  it("refuses when the pause is not answered in time", async () => {
    install(() => new Promise((resolve) => setTimeout(() => resolve(paused), 2_500)));
    await expect(deploy()).rejects.toMatchObject({ name: "BackpressureError" });
  }, 10_000);
});
