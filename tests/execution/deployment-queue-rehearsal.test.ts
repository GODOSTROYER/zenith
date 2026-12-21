import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDeploymentRehearsal } from "../fixtures/deployment-rehearsal";

const review = {
  workspace: "workspace-a", project: "portfolio", environment: "staging",
  receipt: "a".repeat(64), sourceDigest: "1".repeat(64),
};
const nextReview = { ...review, receipt: "b".repeat(64), sourceDigest: "2".repeat(64) };

describe("local deployment outbox rehearsal", () => {
  let time: number;
  let fixture: ReturnType<typeof createDeploymentRehearsal>;
  let api: ReturnType<typeof fixture.connect>;
  let worker: ReturnType<typeof fixture.connect>;

  beforeEach(() => {
    time = 1_000;
    fixture = createDeploymentRehearsal(() => time);
    api = fixture.connect();
    worker = fixture.connect();
  });
  afterEach(() => fixture.close());

  function stage(r = review) {
    const result = api.stage(r);
    if (result.status !== "staged") throw new Error(`Expected a new fixture: ${result.status}`);
    return result.intent;
  }
  function claim(workspace = review.workspace, name = "worker-a") {
    const c = worker.claim(workspace, name);
    if (!c) throw new Error("Expected a fixture claim");
    return c;
  }

  it("recovers the same immutable receipt across handles and refuses a conflicting input or second active review", () => {
    const intent = stage();
    expect(intent).toMatchObject({ mode: "local-rehearsal", state: "staged", attempt: 0 });
    expect(worker.stage(review)).toEqual({ status: "existing", intent });
    expect(worker.stage({ ...review, sourceDigest: nextReview.sourceDigest })).toEqual({ status: "review_conflict" });
    expect(worker.stage(nextReview)).toEqual({ status: "environment_busy" });
    fixture.disconnect(api);
    api = fixture.connect();
    expect(api.stage(review)).toEqual({ status: "existing", intent });
  });

  it("allows one claim across separate handles and authorizes no handoff before a current claim", () => {
    const intent = stage();
    const handoff = claim();
    expect(handoff).toMatchObject({ id: intent.id, operation_id: intent.operation_id, attempt: 1 });
    expect(api.claim(review.workspace, "worker-b")).toBeUndefined();
    expect(api.recordFixtureAcceptance(handoff)).toBe(false);
    expect(api.recordFixtureOutcome(handoff, "succeeded")).toBe(false);
    expect(api.beginHandoff({ ...handoff, worker: "worker-b" })).toBe(false);
    expect(worker.beginHandoff(handoff)).toBe(true);
    expect(api.beginHandoff(handoff)).toBe(false);
  });

  it("bounds pre-delivery retries and recovers expired unsent work without changing operation identity", () => {
    const intent = stage();
    const first = claim();
    expect(worker.retryUnsent(first)).toBe(true);
    expect(worker.claim(review.workspace, "worker-a")).toBeUndefined();
    time += 250;
    const second = claim();
    expect(second).toMatchObject({ id: intent.id, operation_id: intent.operation_id, attempt: 2 });
    expect(worker.beginHandoff(first)).toBe(false); // even if the worker name was reused.
    expect(worker.retryUnsent(first)).toBe(false);
    time += 1_000;
    expect(api.beginHandoff(second)).toBe(false);
    expect(api.reapUnsent(review.workspace)).toBe(1);
    expect(api.reapUnsent(review.workspace)).toBe(0);
    time += 500;
    const third = claim();
    expect(third).toMatchObject({ id: intent.id, operation_id: intent.operation_id, attempt: 3 });
    expect(worker.retryUnsent(third)).toBe(true);
    expect(api.read(review.workspace, intent.id)).toMatchObject({ state: "failed", attempt: 3 });
    time += 10_000;
    expect(worker.claim(review.workspace, "worker-b")).toBeUndefined();
    expect(api.stage(review)).toMatchObject({ status: "existing", intent: { id: intent.id, state: "failed" } });
    expect(stage(nextReview).id).not.toBe(intent.id);
  });

  it("leaves an interrupted handoff unknown and keeps its environment unavailable instead of risking a second delivery", () => {
    const intent = stage();
    expect(worker.beginHandoff(claim())).toBe(true);
    fixture.disconnect(worker); // simulated interruption before receiving any intake result.
    worker = fixture.connect();
    time += 1_000_000;
    expect(api.reapUnsent(review.workspace)).toBe(0);
    expect(api.reconcile(review.workspace, intent.id)).toMatchObject({ state: "delivery_unknown" });
    expect(api.cancel(review.workspace, intent.id)).toMatchObject({ state: "delivery_unknown", cancel_requested: 1 });
    expect(worker.claim(review.workspace, "worker-b")).toBeUndefined();
    expect(api.stage(nextReview)).toEqual({ status: "environment_busy" });
  });

  it("recovers identity and terminal status from an accepted attempt whose reply was lost", () => {
    const intent = stage();
    const c = claim();
    expect(worker.beginHandoff(c)).toBe(true);
    expect(worker.recordFixtureAcceptance(c)).toBe(true);
    expect(worker.recordFixtureAcceptance(c)).toBe(false);
    expect(worker.retryUnsent(c)).toBe(false);
    fixture.disconnect(api);
    fixture.disconnect(worker);
    api = fixture.connect();
    worker = fixture.connect();
    time += 1_000;
    expect(api.reconcile(review.workspace, intent.id)).toMatchObject({ state: "running", operation_id: c.operation_id });
    expect(worker.recordFixtureOutcome({ ...c, operation_id: "different" }, "succeeded")).toBe(false);
    expect(worker.recordFixtureOutcome(c, "succeeded")).toBe(true);
    expect(worker.recordFixtureOutcome(c, "failed")).toBe(false);
    expect(api.reconcile(review.workspace, intent.id)).toMatchObject({ state: "succeeded", operation_id: c.operation_id, attempt: 1 });
    expect(api.reconcile(review.workspace, intent.id)).toMatchObject({ state: "succeeded" });
    expect(api.stage(review)).toMatchObject({ status: "existing", intent: { id: intent.id, state: "succeeded" } });
  });

  it("cancels before delivery, fences late workers, and leaves terminal cancellation idempotent", () => {
    const noClaim = stage();
    expect(api.cancel(review.workspace, noClaim.id)).toMatchObject({ state: "cancelled", cancel_requested: 1 });
    expect(worker.claim(review.workspace, "worker-a")).toBeUndefined();
    const withClaim = stage(nextReview);
    const c = claim();
    expect(api.cancel(review.workspace, withClaim.id)).toMatchObject({ state: "cancelled", cancel_requested: 1 });
    expect(api.cancel(review.workspace, withClaim.id)).toMatchObject({ state: "cancelled", cancel_requested: 1 });
    expect(worker.beginHandoff(c)).toBe(false);
    expect(worker.retryUnsent(c)).toBe(false);
    expect(worker.recordFixtureAcceptance(c)).toBe(false);
  });

  it.each(["cancelled", "succeeded"] as const)("records %s only after the matching worker settles a pending cancellation", outcome => {
    const i = stage();
    const c = claim();
    expect(worker.beginHandoff(c)).toBe(true);
    expect(worker.recordFixtureAcceptance(c)).toBe(true);
    expect(worker.recordFixtureOutcome(c, "cancelled")).toBe(false);
    expect(api.reconcile(review.workspace, i.id)).toMatchObject({ state: "running", cancel_requested: 0 });
    expect(api.cancel(review.workspace, i.id)).toMatchObject({ state: "running", cancel_requested: 1 });
    expect(api.stage(nextReview)).toEqual({ status: "environment_busy" });
    expect(worker.recordFixtureOutcome(c, outcome)).toBe(true);
    expect(api.reconcile(review.workspace, i.id)).toMatchObject({ state: outcome, cancel_requested: 1 });
    expect(api.cancel(review.workspace, i.id)).toMatchObject({ state: outcome });
    expect(stage(nextReview).state).toBe("staged");
  });

  it("isolates the same project/environment/receipt across workspaces", () => {
    const i = stage();
    const foreign = "workspace-b";
    const other = stage({ ...review, workspace: foreign });
    expect(other.id).not.toBe(i.id);
    const c = claim();
    const foreignClaim = claim(foreign, "worker-b");
    expect(foreignClaim.id).toBe(other.id);
    expect(api.read(foreign, i.id)).toBeUndefined();
    expect(api.cancel(foreign, i.id)).toBeUndefined();
    expect(api.reconcile(foreign, i.id)).toBeUndefined();
    expect(api.beginHandoff({ ...c, workspace: foreign })).toBe(false);
    expect(api.beginHandoff(c)).toBe(true);
    expect(api.recordFixtureAcceptance({ ...c, workspace: foreign })).toBe(false);
    expect(api.recordFixtureAcceptance(c)).toBe(true);
    expect(api.recordFixtureOutcome({ ...c, workspace: foreign }, "succeeded")).toBe(false);
    expect(api.reconcile(review.workspace, i.id)).toMatchObject({ state: "running" });
    expect(api.read(foreign, other.id)).toMatchObject({ state: "claimed", cancel_requested: 0 });
  });
});
