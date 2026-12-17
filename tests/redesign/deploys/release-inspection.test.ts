import { describe, expect, it } from "vitest";
import { emptyManifest, type AuditEvent, type DeploymentStep, type Revision } from "@/lib/domain/types";
import { findDeploymentApprover, inspectReleaseNodes, matchingRevision, nodeState, recordedChangeCount, releaseGitSources } from "@/lib/view/deploys-inspect";
import { svc } from "../view/fixtures";

const step = (seq: number, targetId: string, status: DeploymentStep["status"]): DeploymentStep =>
  ({ id: `step-${seq}`, seq, phase: "provision", title: `Recorded step ${seq}`, targetId, status });

describe("release inspection reads the immutable revision and scoped execution history", () => {
  it("keeps shared steps separate, preserves terminal states and never loses a target absent from the revision", () => {
    const after = { ...emptyManifest(), services: [svc("api"), svc("new")] };
    const before = { ...emptyManifest(), services: [svc("removed"), svc("unrelated")] };
    const trace = inspectReleaseNodes([
      step(4, "api", "failed"), step(1, "", "done"), step(3, "api", "done"), step(2, "removed", "skipped"), step(5, "native", "done"),
    ], after, before);
    expect(trace.sharedSteps.map(s => s.seq)).toEqual([1]);
    expect(trace.nodes.map(r => [r.id, r.state, r.steps.map(s => s.seq)])).toEqual([
      ["api", "failed", [3, 4]], ["new", "unrecorded", []], ["removed", "waiting", [2]], ["native", "ready", [5]],
    ]);
    expect(nodeState([step(1, "api", "running"), step(2, "api", "pending")])).toBe("running");
    expect(recordedChangeCount(after, undefined, true)).toBeUndefined();
    expect(recordedChangeCount(after, before, true)).toBe(4);
  });

  it("checks project and environment identity and does not fabricate commits or approvers", () => {
    const revision = { id: "r1", projectId: "p", manifest: emptyManifest() } as Revision;
    expect(matchingRevision(revision, "other", "r1")).toBeUndefined();
    expect(matchingRevision(revision, "p", "r2")).toBeUndefined();
    expect(matchingRevision(revision, "p", "r1")).toBe(revision);
    const manifest = { ...emptyManifest(), services: [
      svc("web", { source: { type: "git", repo: "team/app", ref: "main" } }),
      svc("invalid", { source: { type: "git", repo: "https://token@github.com/team/app", ref: "main" } }),
    ] };
    expect(releaseGitSources(manifest)).toEqual([{ repository: "team/app", configuredRef: "main", commit: undefined }]);
    const deployment = { id: "d", projectId: "p", environmentId: "production" };
    const approval = { actionId: "deploy.approve", projectId: "p", environmentId: "production", result: "ok", input: { deploymentId: "d" }, actor: { type: "user", id: "owner", name: "Owner" } } as AuditEvent;
    expect(findDeploymentApprover([{ ...approval, environmentId: "staging" }, { ...approval, result: "denied" }], deployment)).toBeUndefined();
    expect(findDeploymentApprover([approval], deployment)).toEqual(approval.actor);
  });
});
