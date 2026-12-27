/** Dispatch while nobody knows whether a pause is set. The control store is a small fake. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Sql } from "@/lib/controlplane/types";
import { assertDispatchAdmitted } from "@/lib/ops/admission";
import { opsLimitsFromEnv } from "@/lib/ops/config";
import { buildRuntime, setOpsRuntimeForTests } from "@/lib/ops/runtime";

/** `maintenance`: what reading the pause does. Quotas and counts stay readable throughout. */
function install(maintenance: () => Promise<unknown[]>, env: Record<string, string> = {}) {
  const sql: Sql = {
    async query<T>(text: string, params?: unknown[]): Promise<T[]> {
      if (text.includes("from platform.ops_maintenance where")) return await maintenance() as T[];
      if (text.startsWith("select capability from platform.operations")) return [{ capability: params?.[1] === "op-rollback" ? "deployment.rollback" : "deployment.deploy" }] as T[];
      if (text.includes("from platform.operations")) return [{ n: 0 }] as T[];
      return [];
    },
    tx: async (fn) => fn(sql),
  };
  setOpsRuntimeForTests(buildRuntime(opsLimitsFromEnv(env), async () => sql));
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

describe("starting work after the pause became unreadable", () => {
  /** A process that reads `first` once, then nothing any more. */
  async function lastSaw(first: unknown[], env?: Record<string, string>) {
    let answers = 1;
    install(async () => { if (answers-- > 0) return first; throw new Error("unreadable"); }, env);
    await deploy().catch(() => undefined);
  }
  const destroy = () => assertDispatchAdmitted({ workspaceId: "ws", kind: "destroy", operationId: "op-destroy" });
  /** Callers start a rollback as a deploy; the stored operation says what it is. */
  const rollback = () => assertDispatchAdmitted({ workspaceId: "ws", kind: "deploy", operationId: "op-rollback" });

  it("refuses a deployment although this process last read that nothing was paused", async () => {
    await lastSaw([]);
    await expect(deploy()).rejects.toMatchObject({ code: "admission_unavailable", message: expect.stringContaining("maintenance pause could not be checked") });
  });
  it.each([["nothing", []], ["a pause", paused]])("still starts teardown and rollback after it last read %s", async (_what, first) => {
    await lastSaw(first);
    await expect(destroy()).resolves.toBeUndefined();
    await expect(rollback()).resolves.toBeUndefined();
  });
  it("refuses teardown and rollback too after it saw a read-only window", async () => {
    await lastSaw([{ ...paused[0], mode: "read_only" }]);
    for (const start of [deploy, destroy, rollback]) await expect(start()).rejects.toMatchObject({ code: "maintenance_dispatch_paused" });
  });
  it("refuses them as well while this host is set to read-only", async () => {
    await lastSaw([], { ZENITH_MAINTENANCE_MODE: "read_only" });
    for (const start of [deploy, destroy, rollback]) await expect(start()).rejects.toMatchObject({ code: "maintenance_dispatch_paused" });
  });
});
