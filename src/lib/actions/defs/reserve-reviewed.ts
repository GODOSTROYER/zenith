/** Explicit, opt-in product hold. Not an alias for deploy.apply and never starts a workflow. */
import { z } from "zod";
import { defineAction, type ActionContext, type ActionPlan } from "@/lib/actions/core";
import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import { holdReviewedAwsDeployment } from "@/lib/db/pg/reviewed-deployment";
import { isPostgres, q } from "@/lib/db/store";
import { changesetForAsync } from "./deploy";
import { requireEnvironment, requireProject } from "./_shared";
import { reviewToken } from "./reviewed-deploy";

const Input = z.strictObject({
  projectId: z.string().min(1).max(160), environmentId: z.string().min(1).max(160),
  reviewedToken: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});
type Input = z.infer<typeof Input>;

function scope(ctx: ActionContext, input: Input) {
  if (process.env.ZENITH_REVIEWED_HOLDS !== "1" || !awsPrivateBetaEnabled() || !isPostgres())
    throw new Error("Held review reservations are not enabled on this installation.");
  if (ctx.actor.type !== "user" || ctx.integration)
    throw new Error("Only a signed-in workspace member can request a held reservation.");
  const env = requireEnvironment(ctx,input.environmentId);
  const project = requireProject(ctx,input.projectId);
  if (env.projectId !== project.id || input.projectId !== project.id || (ctx.projectId && ctx.projectId !== project.id) ||
      (ctx.environmentId && ctx.environmentId !== env.id))
    throw new Error("The selected project and environment do not match this workspace context.");
  return { project, env, scoped: { ...ctx, projectId: project.id, environmentId: env.id } };
}

defineAction<Input>({
  id: "deploy.reserveReviewed", title: "Reserve reviewed deployment (no dispatch)", category: "deploy",
  requiredRole: "editor", risk: "medium", mutates: true, input: Input,
  async plan(ctx,input): Promise<ActionPlan> {
    const { project, env } = scope(ctx,input);
    const connection = q.connection(env.connectionId);
    const token = reviewToken(project,env);
    const cs = await changesetForAsync(env,project);
    const blocked = connection?.provider !== "aws" || connection.workspaceId !== ctx.workspaceId ||
      connection.status !== "healthy" || !connection.platformConnectionId || connection.revokedAt ||
      env.managementMode !== "zenith_managed" || (env.target && env.target.provider !== "aws")
      ? "Only an explicitly bound, healthy customer AWS target can hold a review on this path."
      : env.activeDeploymentId ? "An environment writer is already reserved. Open its history before requesting another." : undefined;
    return { summary: "Reserve this reviewed draft without building or deploying it.",
      details: ["Holds the environment writer until cancelled. No cloud capabilities, artifacts, traffic or spend are authorized."],
      risk: "medium", warnings: [], costDeltaUsd: cs.totalCostDeltaUsd, requiresApproval: false,
      blocked, ...(!blocked ? { reviewedDeployment: { token } } : {}) };
  },
  async execute(ctx,input) {
    const { env,project,scoped } = scope(ctx,input);
    if (!input.reviewedToken) return { ok: false, summary: "Review this exact draft before reserving it." };
    const cs = await changesetForAsync(env,project);
    const result = await holdReviewedAwsDeployment(scoped,input.reviewedToken,cs.totalCostDeltaUsd);
    if (result.outcome === "held") return { ok: true,
      summary: result.replayed ? "Opened the existing held reservation. No deployment started." : "Review reserved. No build or deployment started.",
      data: { ...result, status: "held" } };
    if (result.outcome === "cancelled") return { ok: false, summary: "This review was cancelled. No deployment started.",
      data: { ...result, status: "cancelled" } };
    const message = { denied: "You cannot reserve this review in this workspace.", invalid_input: "The review inputs are invalid.",
      stale_review: "The reviewed draft or target changed. Refresh and review it again.", environment_busy: "This environment already has an active reservation.",
      unavailable: "The shared reservation authority is unavailable.", target_unavailable: "The reviewed target is unavailable.",
      unconfirmed: "The reservation could not be confirmed. Check history and retry only the same review."
    }[result.outcome];
    return { ok: false, summary: "No deployment was started.", error: message };
  },
});
