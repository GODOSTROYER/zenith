/** A new execution attempt of one immutable, eligible Sandbox revision. */
import { z } from "zod";
import { defineAction, type ActionContext, type ActionPlan } from "@/lib/actions/core";
import { q, revisionManifestAsync } from "@/lib/db/store";
import { diffManifests, validateManifest } from "@/lib/domain/graph";
import { emptyManifest, type Environment } from "@/lib/domain/types";
import { environmentPricer } from "@/lib/cost/environment";
import { statefulDeletionBlock } from "@/lib/bridge/guards";
import { v2OnlySections } from "@/lib/resources/upgrade";
import { requireDeployment, requireEnvironment, requireRevision } from "./_shared";
import { getEngine } from "./_engine";
import { sandboxRetryRefusal } from "./retry-sandbox-guard";

const Input = z.strictObject({ deploymentId: z.string().min(1).max(160) });
type Input = z.infer<typeof Input>;

const refusal = (error: string) => ({
  ok: false as const, summary: "This deployment cannot be retried.", error,
});
const blockedPlan = (reason: string): ActionPlan => ({
  summary: "This deployment cannot be retried.", details: [reason], warnings: [], blocked: reason,
  costDeltaUsd: 0, risk: "high", requiredRole: "editor", requiresApproval: false,
});

async function inspect(ctx: ActionContext, input: Input) {
  const stopped = requireDeployment(ctx, input.deploymentId);
  const environment = requireEnvironment(ctx, stopped.environmentId);
  const why = sandboxRetryRefusal(ctx, stopped, environment, "retry");
  if (why) return { ok: false, reason: why } as const;
  const revision = requireRevision(ctx, stopped.revisionId);
  if (revision.projectId !== environment.projectId)
    return { ok: false, reason: "The stopped deployment’s revision is not part of this project." } as const;
  const snapshot = await revisionManifestAsync(revision.id);
  if (!snapshot) return { ok: false, reason: "The exact revision could not be read." } as const;
  if (snapshot.version === 2 && v2OnlySections(snapshot).length)
    return { ok: false, reason: "The local engine does not execute every part of this V2 revision. Use the full deployment path instead." } as const;
  const issues = validateManifest(snapshot).filter(issue => issue.level === "error");
  if (issues.length) return { ok: false, reason: "This saved revision no longer passes validation. Review the draft and fix the validation errors first." } as const;
  const live = environment.deployedRevisionId ? await revisionManifestAsync(environment.deployedRevisionId) : undefined;
  if (environment.deployedRevisionId && !live) return { ok: false, reason: "The current live revision could not be read." } as const;
  const changes = diffManifests(live ?? emptyManifest(), snapshot, environmentPricer(environment));
  const deletion = await statefulDeletionBlock(environment, changes);
  if (deletion) return { ok: false, reason: deletion } as const;
  return { ok: true, stopped, environment, revision, changes } as const;
}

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
    const result = await inspect(ctx, input);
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
    const result = await inspect(ctx, input);
    if (!result.ok) return refusal(result.reason);
    const { stopped, environment, revision, changes } = result;
    const engine = await getEngine();
    const why = sandboxRetryRefusal(ctx, stopped, q.environment(environment.id), "retry");
    if (why) return refusal(why);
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
