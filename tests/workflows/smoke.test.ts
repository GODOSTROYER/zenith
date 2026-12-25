/** The harmless smoke job: strict input, one activity that touches nothing, and a durable wait an operator can restart across. */
import { readFileSync } from "node:fs";
import path from "node:path";
import { WorkflowFailedError } from "@temporalio/client";
import { ActivityFailure, ApplicationFailure } from "@temporalio/common";
import { describe, expect, it } from "vitest";
import { createSmokeActivities } from "@/lib/workflows/smoke-activities";
import { SMOKE_CONTRACT, type SmokeInput } from "@/lib/workflows/definitions/smoke";
import { WORKFLOW_TYPES } from "@/lib/workflows/types";
import { serverSuite } from "./support";

const root = path.resolve(__dirname, "../..");
const nonce = "0123456789abcdef0123456789abcdef";
const valid: SmokeInput = { contract: SMOKE_CONTRACT, nonce };

describe("smoke activity", () => {
  it("echoes the nonce with the worker's identity", async () => {
    await expect(createSmokeActivities("worker-a").smokeProbe({ ...valid })).resolves.toEqual({ ...valid, worker: "worker-a" });
  });
  it("imports nothing but its own contract types, so it cannot reach a store, a cloud or the network", () => {
    const source = readFileSync(path.join(root, "src/lib/workflows/smoke-activities.ts"), "utf8");
    expect([...source.matchAll(/^import\s+(type\s+)?.*from\s+["']([^"']+)["']/gm)].map(m => [!!m[1], m[2]])).toEqual([[true, "./definitions/smoke"]]);
    expect(source).not.toMatch(/\b(?:require|fetch|process|import)\s*\(|process\.env/);
  });
  it("is registered by the production worker", () => {
    expect(readFileSync(path.join(root, "workers/execution/worker.ts"), "utf8")).toContain("...createSmokeActivities(config.identity)");
  });
});

describe("smoke workflow", () => {
  const { scenario } = serverSuite("local", { concurrent: true });
  scenario("completes on a worker and schedules only the probe", async h => {
    Object.assign(h.fake.activities, createSmokeActivities("worker-a"));
    await h.run(async () => {
      const handle = await h.client.workflow.start(WORKFLOW_TYPES.smoke, { workflowId: `smoke-${h.taskQueue}`, taskQueue: h.taskQueue, args: [{ ...valid, holdSeconds: 1 }] });
      expect(await handle.result()).toEqual({ ...valid, worker: "worker-a" });
      const { events } = await handle.fetchHistory();
      expect(events!.flatMap(event => event.activityTaskScheduledEventAttributes?.activityType?.name ?? [])).toEqual(["smokeProbe"]);
      expect(events!.filter(event => event.timerStartedEventAttributes)).toHaveLength(1);
    });
  });
  scenario("refuses malformed input before any activity", async h => {
    Object.assign(h.fake.activities, createSmokeActivities("worker-a"));
    await h.run(async () => {
      const bad: unknown[] = [{}, { ...valid, nonce: "short" }, { ...valid, contract: "other" }, { ...valid, extra: 1 }, { ...valid, holdSeconds: 0 }, { ...valid, holdSeconds: 601 }, { ...valid, holdSeconds: 1.5 }, null];
      for (const [index, args] of bad.entries()) {
        const handle = await h.client.workflow.start(WORKFLOW_TYPES.smoke, { workflowId: `bad-${index}-${h.taskQueue}`, taskQueue: h.taskQueue, args: [args] });
        const error = await handle.result().then(() => undefined, reason => reason as WorkflowFailedError);
        expect((error?.cause as ApplicationFailure | undefined)?.type, JSON.stringify(args)).toBe("SmokeContractInvalid");
        expect((await handle.fetchHistory()).events!.some(event => event.activityTaskScheduledEventAttributes)).toBe(false);
      }
    });
  });
  scenario("fails when the worker answers for a different nonce", async h => {
    Object.assign(h.fake.activities, { smokeProbe: async () => ({ ...valid, nonce: "f".repeat(32), worker: "worker-a" }) });
    await h.run(async () => {
      const handle = await h.client.workflow.start(WORKFLOW_TYPES.smoke, { workflowId: `echo-${h.taskQueue}`, taskQueue: h.taskQueue, args: [valid] });
      const error = await handle.result().then(() => undefined, reason => reason as WorkflowFailedError);
      expect(error?.cause).not.toBeInstanceOf(ActivityFailure);
      expect((error?.cause as ApplicationFailure).type).toBe("SmokeContractInvalid");
    });
  });
});
