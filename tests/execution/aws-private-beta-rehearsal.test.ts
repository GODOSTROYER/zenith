/** Cross-contract test only: no product API, provider adapter, or release URL. */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { type AwsBetaTarget, validateAwsBetaTarget } from "@/lib/beta/aws-target";
import { createDeploymentRehearsal } from "../fixtures/deployment-rehearsal";

const scope = { workspaceId: "test-workspace", projectId: "portfolio", environmentId: "test-environment" };
const policy = {
  region: "ap-south-1", controlPlaneAccountId: "111111111111",
  managedWorkloadAccountId: "222222222222", managedTargetId: "operator-target",
} as const;
const managed = {
  ...scope, kind: "zenith-managed", region: policy.region,
  accountId: policy.managedWorkloadAccountId, managedTargetId: policy.managedTargetId, bindingVersion: 1,
} satisfies AwsBetaTarget;
const customer = {
  ...scope, kind: "customer-owned", region: policy.region,
  accountId: "333333333333", connectionId: "customer-connection", bindingVersion: 1,
} satisfies AwsBetaTarget;

// A fixture witness only, not the product review receipt or execution capability.
function fixtureReceipt(target: AwsBetaTarget, source: string) {
  return createHash("sha256").update(JSON.stringify([
    target.workspaceId, target.projectId, target.environmentId, target.kind, target.accountId,
    target.region, target.bindingVersion,
    target.kind === "customer-owned" ? target.connectionId : target.managedTargetId, source,
  ])).digest("hex");
}

describe("offline AWS ownership lanes", () => {
  it.each([managed, customer])("isolates and reconciles a simulated $kind handoff", (target) => {
    const fixture = createDeploymentRehearsal(() => 1_000);
    try {
      const producer = fixture.connect();
      const worker = fixture.connect();
      const review = {
        workspace: scope.workspaceId, project: scope.projectId, environment: scope.environmentId,
        sourceDigest: "b".repeat(64),
      };
      const stageAfterCheck = (binding: unknown) => {
        const match = validateAwsBetaTarget({ policy, scope, reviewed: target, binding });
        return match.ok ? producer.stage({ ...review, receipt: fixtureReceipt(match.target, review.sourceDigest) }) : match.reason;
      };

      const other = target.kind === "customer-owned" ? managed : customer;
      expect(stageAfterCheck({ state: "active", target: other })).toBe("binding_mismatch");
      expect(stageAfterCheck({ state: "active", target: { ...target, bindingVersion: 2 } })).toBe("binding_mismatch");
      expect(stageAfterCheck({ state: "revoked", target })).toBe("binding_unavailable");
      expect(worker.claim(scope.workspaceId, "fixture-worker")).toBeUndefined();

      const staged = stageAfterCheck({ state: "active", target });
      if (typeof staged === "string" || staged.status !== "staged") throw new Error("Expected a staged fixture intent");
      expect(stageAfterCheck({ state: "active", target })).toEqual({ status: "existing", intent: staged.intent });
      const claim = worker.claim(scope.workspaceId, "fixture-worker");
      if (!claim) throw new Error("Expected one synthetic claim");
      const recorded = worker.read(scope.workspaceId, claim.id);
      if (!recorded) throw new Error("Expected a stored synthetic receipt");
      expect(recorded.receipt).toBe(fixtureReceipt(target, review.sourceDigest));
      expect(recorded.receipt).not.toBe(fixtureReceipt(other, review.sourceDigest));
      const workerHandoff = (binding: unknown) => {
        const match = validateAwsBetaTarget({ policy, scope, reviewed: target, binding });
        return match.ok && recorded.receipt === fixtureReceipt(match.target, recorded.sourceDigest) && worker.beginHandoff(claim);
      };
      expect(workerHandoff({ state: "active", target: { ...target, bindingVersion: 2 } })).toBe(false);
      expect(workerHandoff({ state: "active", target: other })).toBe(false);
      expect(workerHandoff({ state: "revoked", target })).toBe(false);
      expect(worker.read(scope.workspaceId, claim.id)?.state).toBe("claimed");
      expect(workerHandoff({ state: "active", target })).toBe(true);
      expect(worker.reconcile(scope.workspaceId, claim.id)).toMatchObject({ state: "delivery_unknown" });
      expect(worker.claim(scope.workspaceId, "second-worker")).toBeUndefined();
      expect(worker.recordFixtureAcceptance(claim)).toBe(true);
      expect(worker.recordFixtureOutcome(claim, "succeeded")).toBe(true);
      const result = worker.reconcile(scope.workspaceId, claim.id);
      expect(result).toMatchObject({ mode: "local-rehearsal", state: "succeeded", operation_id: claim.operation_id });
      expect(result).not.toHaveProperty("url");
      expect(worker.read("other-workspace", claim.id)).toBeUndefined();
    } finally {
      fixture.close();
    }
  });
});
