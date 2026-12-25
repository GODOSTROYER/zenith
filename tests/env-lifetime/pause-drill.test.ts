/**
 * The operator drill in docs/platform/operations/BETA-GUARDRAILS.md, rehearsed on an in-memory control store: pause, new starts
 * refused, teardown and rollback still start, resume. No workflow, worker or cloud is involved.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openPlatformDb, type PlatformDbHandle } from "@/lib/controlplane/db";
import { cloudStartBlock } from "@/lib/beta/profile";
import { pauseForSpendAlert } from "@/lib/env-lifetime/spend-stop";
import { startsWhilePaused } from "@/lib/env-lifetime/pause";
import { assertDispatchAdmitted, type DispatchKind } from "@/lib/ops/admission";
import { opsLimitsFromEnv } from "@/lib/ops/config";
import { buildRuntime, currentMaintenance, setOpsRuntimeForTests, type OpsRuntime } from "@/lib/ops/runtime";
import { drainStatus, setMaintenance } from "@/lib/ops/store";

let db: PlatformDbHandle, runtime: OpsRuntime;
beforeAll(async () => { db = await openPlatformDb({ kind: "pglite" }); }, 60_000);
afterAll(async () => { setOpsRuntimeForTests(undefined); await db.close(); });
beforeEach(async () => {
  vi.stubEnv("ZENITH_PLATFORM_DB", "pglite");
  await db.query("delete from platform.ops_maintenance");
  runtime = buildRuntime(opsLimitsFromEnv({}), async () => db);
  setOpsRuntimeForTests(runtime);
});
afterEach(() => vi.unstubAllEnvs());

/** The outcome of one start: the pause rule first, then the real admission for whatever the pause does not exempt. */
async function start(kind: DispatchKind | "rollback"): Promise<string> {
  const { mode } = await currentMaintenance(runtime);
  if (mode !== "off" && startsWhilePaused(mode, kind)) return "admitted";
  try { await assertDispatchAdmitted({ workspaceId: "ws", kind: kind === "rollback" ? "deploy" : kind }); return "admitted"; }
  catch (error) { return (error as { code: string }).code; }
}
const outcomes = async () => Object.fromEntries(await Promise.all((["deploy", "dayTwo", "rollback", "destroy"] as const).map(async (k) => [k, await start(k)])));
const refused = "maintenance_dispatch_paused";

describe("the operator drill", () => {
  it.each([
    ["an operator", () => setMaintenance(db, { mode: "dispatch_paused", reason: "Drill", actor: "operator" })],
    ["a spend alert", async () => (await pauseForSpendAlert(db, { MessageId: `drill-${Math.random()}`.slice(0, 20), TopicArn: "arn:aws:sns:eu-west-1:123456789012:t", Timestamp: new Date().toISOString() })).state],
  ])("pauses, refuses new starts, keeps teardown and rollback, and resumes (%s)", async (_who, pause) => {
    expect(await outcomes()).toEqual({ deploy: "admitted", dayTwo: "admitted", rollback: "admitted", destroy: "admitted" });
    runtime.maintenance.prime(await pause());
    expect(await outcomes()).toEqual({ deploy: refused, dayTwo: refused, rollback: "admitted", destroy: "admitted" });
    expect(await drainStatus(db, 10)).toMatchObject({ drained: true });
    runtime.maintenance.prime(await setMaintenance(db, { mode: "off", actor: "operator" }));
    expect(await outcomes()).toEqual({ deploy: "admitted", dayTwo: "admitted", rollback: "admitted", destroy: "admitted" });
  });
  it("refuses every start in read-only maintenance", async () => {
    runtime.maintenance.prime(await setMaintenance(db, { mode: "read_only", reason: "Drill", actor: "operator" }));
    expect(new Set(Object.values(await outcomes()))).toEqual(new Set([refused]));
  });
  it("the cloud switch also lets teardown and its review through when it holds everything else", () => {
    const env = { ZENITH_BETA_PROFILE: "aws-private", ZENITH_CLOUD_DISPATCH: "off" } as unknown as NodeJS.ProcessEnv;
    expect(cloudStartBlock({ kind: "destroy" }, env)).toBeUndefined();
    expect(cloudStartBlock({ kind: "teardownReview" }, env)).toBeUndefined();
    expect(cloudStartBlock({ kind: "deploy", reserved: true }, env)).toMatchObject({ reason: "held" });
  });
});
