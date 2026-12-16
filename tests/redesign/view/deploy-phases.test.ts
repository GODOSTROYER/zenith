import { describe, expect, it } from "vitest";
import { currentPhaseIndex, deployPhases, deploymentOutcome, liveRevision } from "@/lib/view";
import { step } from "./fixtures";

const T = 1_700_000_000_000;

describe("deployPhases", () => {
  it("folds prepare → Build, provision + release → Deploy, verify → Verify", () => {
    const phases = deployPhases({
      status: "verifying",
      steps: [
        step(1, "prepare", "done", [T, T + 4000]),
        step(2, "provision", "done", [T + 4000, T + 6000]),
        step(3, "release", "done", [T + 6000, T + 13000]),
        step(4, "verify", "running"),
      ],
    });
    expect(phases.map((p) => [p.key, p.label, p.state, p.steps.length])).toEqual([
      ["build", "Build", "done", 1],
      ["deploy", "Deploy", "done", 2],
      ["verify", "Verify", "active", 1],
    ]);
    expect(phases[0]).toMatchObject({ durationMs: 4000, subtitle: "Release ready" });
    expect(phases[1]).toMatchObject({ durationMs: 9000, subtitle: "New revision started" });
    expect(phases[2]).toMatchObject({ stateLabel: "In progress", subtitle: "Check service health" });
    expect(phases[2].durationMs).toBeUndefined();
    expect(currentPhaseIndex(phases)).toBe(3);
  });

  it("marks the rest skipped when the build fails, with the step's error", () => {
    const phases = deployPhases({
      status: "failed",
      steps: [step(1, "prepare", "failed", [T, T + 32000], "npm error ETIMEDOUT"), step(2, "release", "pending"), step(3, "verify", "pending")],
    });
    expect(phases.map((p) => p.state)).toEqual(["failed", "skipped", "skipped"]);
    expect(phases[0]).toMatchObject({ subtitle: "npm error ETIMEDOUT", durationMs: 32000, failedStep: { id: "s1" } });
    expect(phases[1].subtitle).toBe("No new release was started");
    expect(currentPhaseIndex(phases)).toBe(1);
  });

  it("waits before anything runs and relabels a rollback's first group", () => {
    const phases = deployPhases({ status: "planning", steps: [step(1, "prepare", "pending"), step(2, "release", "pending")] }, { rollback: true });
    expect(phases.map((p) => p.state)).toEqual(["pending", "pending", "pending"]);
    expect(phases[0].label).toBe("Prepare");
    expect(phases[1].stateLabel).toBe("Waiting");
    expect(currentPhaseIndex(phases)).toBe(1);
  });

  it("treats a phase between steps as active, and a cancelled one as skipped", () => {
    expect(deployPhases({ status: "applying", steps: [step(1, "provision", "done", [T, T + 1]), step(2, "release", "pending")] })[1].state).toBe("active");
    expect(deployPhases({ status: "cancelled", steps: [step(1, "release", "running")] })[1].state).toBe("skipped");
  });
});

describe("deploymentOutcome", () => {
  const base = { revisionId: "r3", previousRevisionId: "r2" };
  it("says the previous revision is still live only when the environment shows it", () => {
    const failed = { ...base, status: "failed" as const, steps: [step(1, "prepare", "done", [T, T + 1]), step(2, "verify", "failed", [T + 1, T + 2], "Timed out")] };
    expect(deploymentOutcome(failed, { deployedRevisionId: "r2" })).toMatchObject({
      kind: "failed",
      title: "Deployment stopped",
      tone: "err",
      failedPhase: "verify",
      error: "Timed out",
      previousStillLive: true,
    });
    expect(deploymentOutcome(failed).previousStillLive).toBe(false);
  });
  it("names a build failure", () => {
    expect(deploymentOutcome({ ...base, status: "failed", steps: [step(1, "prepare", "failed")], error: "boom" })).toMatchObject({ title: "Build failed", error: "boom" });
  });
  it("covers the other statuses", () => {
    expect(deploymentOutcome({ ...base, status: "succeeded", steps: [] }, { deployedRevisionId: "r3" })).toMatchObject({ kind: "succeeded", previousStillLive: false });
    expect(deploymentOutcome({ ...base, status: "awaiting_approval", steps: [] }).kind).toBe("awaiting_approval");
    expect(deploymentOutcome({ ...base, status: "applying", steps: [] }).tone).toBe("running");
    expect(deploymentOutcome({ ...base, status: "cancelled", steps: [] }, { deployedRevisionId: "r2" })).toMatchObject({ kind: "cancelled", previousStillLive: true });
    expect(deploymentOutcome({ ...base, status: "rolled_back", steps: [] }).kind).toBe("rolled_back");
  });
});

describe("liveRevision", () => {
  const revs = [{ id: "r1", number: 1 }, { id: "r2", number: 2 }];
  it("finds the deployed revision", () => {
    expect(liveRevision({ deployedRevisionId: "r2" }, revs)?.number).toBe(2);
    expect(liveRevision({}, revs)).toBeNull();
    expect(liveRevision(undefined, revs)).toBeNull();
  });
});
