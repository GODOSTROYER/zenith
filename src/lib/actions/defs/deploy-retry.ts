/** A new execution attempt of one immutable, eligible Sandbox revision. */
import { z } from "zod";
import { defineAction, type ActionPlan } from "@/lib/actions/core";
import type { Environment } from "@/lib/domain/types";
import { getEngine } from "./_engine";
import { inspectImmutableRetry, recheckImmutableRetry } from "./inspect-immutable-retry";

const Input = z.strictObject({ deploymentId: z.string().min(1).max(160), expectedRevisionId:z.string().min(1).max(160).optional(),
  expectedApprovalRequired:z.boolean().optional(),expectedProduction:z.boolean().optional() });
type Input = z.infer<typeof Input>;

const refusal = (error: string) => ({
  ok: false as const, summary: "This deployment cannot be retried.", error,
});
const blockedPlan = (reason: string): ActionPlan => ({
  summary: "This deployment cannot be retried.", details: [reason], warnings: [], blocked: reason,
  costDeltaUsd: 0, risk: "high", requiredRole: "editor", requiresApproval: false,
});

function approvalText(env: Environment) {
  return env.policies.approvalRequired ? "The new run must be approved before it applies." : "The new Sandbox run starts after confirmation.";
}

defineAction<Input>({
  id: "deploy.retry",
  title: "Retry immutable revision",
  category: "deploy",
  risk: "high",
  requiredRole: "editor",
  mutates: true,
  input: Input,
  async plan(ctx, input): Promise<ActionPlan> {
    const result = await inspectImmutableRetry(ctx, input);
    if (!result.ok) return blockedPlan(result.reason);
    const { stopped, environment, revision, changes } = result;
    return {
      summary: `Retry revision ${revision.number} in ${environment.name}.`,
      details: [`Uses the immutable snapshot from deployment ${stopped.id}. The current draft is not deployed.`,
        "Creates a separate Sandbox deployment and re-runs all steps. No live provider is changed.",
        approvalText(environment)],
      warnings: [...changes.warnings, "Steps already completed on the stopped run are re-checked; this is not a resume."],
      costDeltaUsd: changes.totalCostDeltaUsd,
      risk: "high",
      requiredRole: "editor",
      requiresApproval: environment.policies.approvalRequired,
    };
  },
  async execute(ctx, input) {
    // runAction serializes local mutations. Re-read after the engine loads
    // and the changed-cost check, immediately before the engine claims work.
    const result = await inspectImmutableRetry(ctx, input);
    if (!result.ok) return refusal(result.reason);
    const { stopped, environment, revision, changes } = result;
    const engine = await getEngine();
    const fresh = recheckImmutableRetry(ctx,input,result.marker);
    if (!fresh.ok) return refusal(fresh.reason);
    const next = await engine.start({
      projectId: environment.projectId, environmentId: environment.id, revisionId: revision.id,
      retryOf: stopped.id, changeSummary: `Retry r${revision.number}`, estCostDeltaUsd: changes.totalCostDeltaUsd,
      actorType: "user", actorId: ctx.actor.id, actorName: ctx.actor.name,
      approved: !environment.policies.approvalRequired,
    });
    return {
      ok: true,
      summary: next.status === "awaiting_approval"
        ? `Retry of revision ${revision.number} is awaiting approval in ${environment.name}.`
        : `Retrying revision ${revision.number} on the Sandbox.`,
      data: { deploymentId: next.id, revisionId: revision.id, retryOf: stopped.id, status: next.status, simulated: true },
    };
  },
});
