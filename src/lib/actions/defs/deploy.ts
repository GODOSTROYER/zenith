/**
 * Deployment actions. `deploy.plan` is read-only and returns the Changeset the
 * Changes drawer renders; `deploy.apply` snapshots a Revision and hands it to
 * the engine for simulated providers or the broker/workflow bridge for linked,
 * verified real providers. Product approval and deletion policies still apply.
 */
import { z } from "zod";
import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import { privateDeployBlock } from "@/lib/bridge/guided-beta-admission";
import { bridgeDeps } from "@/lib/bridge/deps";
import { answerReservation, heldNotice, reservesDeployments, reviewedTarget, settleEnded } from "@/lib/bridge/reviewed-reserve";
import { existingReviewedOutcome, reviewedRevisionId, reviewToken, staleReview } from "./reviewed-deploy";
import { defineAction, type ActionContext, type ActionPlan } from "@/lib/actions/core";
import { db, flushPendingAsync, isPostgres, q, revisionManifestAsync, save } from "@/lib/db/store";
import { isDemoMode, isSupabaseConfigured } from "@/lib/supabase/env";
import { isServerless } from "@/lib/serverless";
import { digest } from "@/lib/controlplane/digest";
import { diffManifests, validateManifest } from "@/lib/domain/graph";
import {
  contentHash,
  emptyManifest,
  id,
  type Changeset,
  type Deployment,
  type Environment,
  type AnyManifest,
  type Project,
  type Revision,
} from "@/lib/domain/types";
import { getEngine } from "./_engine";
import { sandboxRetryRefusal } from "./retry-sandbox-guard";
import { isV2 } from "@/lib/resources/manifest-v2";
import { environmentPricer } from "@/lib/cost/environment";
import { fmtUsd } from "@/lib/format";
import { betaCeilingBlock } from "@/lib/env-lifetime/ceilings";
import { environmentLifetimeBlock } from "@/lib/env-lifetime/lifetime";
import { githubDeployBlock } from "@/lib/sources/github/deploy-gate";
import { executionRoute, type ExecutionRoute, addWorkflowCheck, startWorkflowDeployment, startWorkflowRollback } from "@/lib/bridge/deploy";
import { approveWorkflowDeployment, cancelWorkflowDeployment, workflowApprovalPlan } from "@/lib/bridge/lifecycle";
import { providerBlock, connectionBlock, statefulDeletionBlock, approvalSeparation } from "@/lib/bridge/guards";
import { findSecret } from "@/lib/capabilities/secret-guard";
import {
  clone,
  maxRisk,
  requireDeployment,
  requireEnvironment,
  requireProject,
  requireRevision,
} from "./_shared";

/**
 * Everything that makes `deploy.apply` refuse, decided once and rendered as
 * `plan.blocked` so no surface has to infer it from warning prose.
 */
/**
 * D3: in Manual mode Zenith never applies to a real cloud; the person runs the
 * downloaded OpenTofu workspace. Sandbox and LocalStack stay available as a
 * rehearsal because they change nothing real.
 */
function manualModeBlock(env: Environment): string | undefined {
  if (env.managementMode !== "manual") return undefined;
  const provider = q.connection(env.connectionId)?.provider ?? "sandbox";
  if (provider === "sandbox" || provider === "localstack") return undefined;
  return `${env.name} is in Manual mode, so Zenith does not deploy it. Download the OpenTofu workspace from the Deploys page and run it yourself, or switch the environment to Zenith-managed.`;
}

/** Expiry and size limits of the beta. They stop a new deploy, never a rollback or a teardown. */
const guardrailBlock = (env: Environment, manifest: AnyManifest): string | undefined =>
  environmentLifetimeBlock(env, q.connection(env.connectionId), Date.now(), awsPrivateBetaEnabled()) ?? betaCeilingBlock(manifest);

/** What a draft built from GitHub still needs. The reservation's consumer asks again, about the saved revision, before it starts. */
const importBlock = (env: Environment, project: Project): Promise<string | undefined> =>
  githubDeployBlock({ workspaceId: project.workspaceId, projectId: project.id, manifest: project.workingManifest, deployedRevisionId: env.deployedRevisionId });

async function deployBlock(env: Environment, project: Project, cs: Changeset): Promise<string | undefined> {
  // A target with durable reservations may be reviewed and reserved while dispatch is held.
  const betaBlock = reservesDeployments(env) ? undefined : privateDeployBlock(env);
  if (betaBlock) return betaBlock;
  const reasons = [
    manualModeBlock(env),
    await providerBlock(env),
    connectionBlock(env),
    guardrailBlock(env, project.workingManifest),
    await statefulDeletionBlock(env, cs),
    await importBlock(env, project),
    ...blockingIssues(project.workingManifest),
  ].filter((r): r is string => Boolean(r));
  return reasons.length ? reasons.join(" ") : undefined;
}

/**
 * The manifest currently live in an environment (empty if never deployed).
 * Loaded from cold storage on demand — see `q.revisionManifest`.
 */
export function deployedManifest(env: Environment): AnyManifest {
  const id = env.deployedRevisionId;
  return (id ? q.revisionManifest(id) : undefined) ?? emptyManifest();
}

export async function deployedManifestAsync(env: Environment): Promise<AnyManifest> {
  const revisionId = env.deployedRevisionId;
  return (revisionId ? await revisionManifestAsync(revisionId) : undefined) ?? emptyManifest();
}

export function changesetFor(env: Environment, project: Project): Changeset {
  return diffManifests(deployedManifest(env), project.workingManifest, environmentPricer(env));
}

export async function changesetForAsync(env: Environment, project: Project): Promise<Changeset> {
  return diffManifests(await deployedManifestAsync(env), project.workingManifest, environmentPricer(env));
}

function tally(cs: Changeset): string {
  const n = (op: string) => cs.items.filter((i) => i.op === op).length;
  const parts = [
    n("create") && `${n("create")} added`,
    n("update") && `${n("update")} changed`,
    n("delete") && `${n("delete")} removed`,
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "no changes";
}

function budgetWarnings(env: Environment, cs: Changeset): string[] {
  const budget = env.policies.budgetUsdMonthly;
  if (!budget || cs.projectedMonthlyUsd <= budget) return [];
  return [
    `This plan puts ${env.name} at ${fmtUsd(cs.projectedMonthlyUsd)}/month, over its ${fmtUsd(budget)} budget (estimates). Resize something, or raise the budget in Settings → Environments.`,
  ];
}

function blockingIssues(m: AnyManifest): string[] {
  return validateManifest(m)
    .filter((i) => i.level === "error")
    .map((i) => `${i.message}${i.fix ? ` ${i.fix}` : ""}`);
}

/** Name the exact AWS target on the plan of a reserved deployment, or block it when there is none. */
async function addTarget(ctx: ActionContext, env: Environment, plan: ActionPlan): Promise<void> {
  if (!reservesDeployments(env)) return;
  const reviewed = await reviewedTarget(ctx, env);
  if (reviewed.ok) plan.details.push(`Deploys to AWS account ${reviewed.target.accountId} in ${reviewed.target.region}.`);
  else {
    plan.blocked = [plan.blocked, reviewed.error].filter(Boolean).join(" ");
    plan.details.push(reviewed.error);
  }
}

/** Why the records do not allow a return to this revision, if they do not. The worker decides again before the first change. */
async function rollbackAdmissionBlock(ctx: ActionContext, env: Environment, revision: Revision, route: ExecutionRoute): Promise<string | undefined> {
  if (route.kind !== "workflow") return undefined;
  const services = revision.manifest.services.filter((s) => s.ownership === "managed" && s.kind !== "static")
    .map((s) => `${s.kind === "cron" ? "scheduled_job" : "container_service"}/${s.name}`);
  try {
    const admission = await bridgeDeps().rollbackAdmission({ workspaceId: ctx.workspaceId, environmentId: env.id, provider: q.connection(env.connectionId)?.provider ?? "", revisionId: revision.id, services });
    return admission.ok ? undefined : admission.reason;
  } catch {
    return "The recorded releases of this environment could not be read, so a rollback cannot be checked. Try again shortly.";
  }
}

async function deployPlan(ctx: ActionContext, env: Environment, project: Project): Promise<ActionPlan> {
  const before = reviewToken(project, env);
  const cs = await changesetForAsync(env, project);
  const blocked = await deployBlock(env, project, cs);
  const warnings = validateManifest(project.workingManifest)
    .filter((i) => i.level === "warning")
    .map((i) => `${i.message}${i.fix ? ` ${i.fix}` : ""}`);

  const plan: ActionPlan = {
    summary: blocked
      ? `${project.name} cannot be deployed to ${env.name} — ${tally(cs)} is what would change, but this deploy would be refused.`
      : `Deploy ${project.name} to ${env.name} — ${tally(cs)}.`,
    details: [
      ...(blocked ? [blocked] : []),
      ...cs.items.map((i) => i.explanation),
      `Projected monthly cost after this deploy: ${fmtUsd(cs.projectedMonthlyUsd)} (estimate${cs.cost?.simulated ? "; simulated: not billed" : ""}).`,
      ...(cs.cost ? [`Priced from: ${cs.cost.label}`] : []),
      env.policies.approvalRequired
        ? `${env.name} requires approval: the deployment will wait at "awaiting approval" until someone approves it.`
        : `${env.name} applies without an approval step.`,
    ],
    costDeltaUsd: cs.totalCostDeltaUsd,
    risk: maxRisk(cs.items.map((i) => i.risk)),
    // Warnings are advisory only. Anything that stops the deploy is in
    // `blocked`, so a surface disables its button instead of parsing prose.
    warnings: [...(reservesDeployments(env) ? [heldNotice()] : []).filter((w): w is string => !!w), ...cs.warnings, ...budgetWarnings(env, cs), ...warnings],
    requiresApproval: env.policies.approvalRequired,
    blocked,
    /**
     * Both deploy.plan (read-only) and deploy.apply render through here, and
     * the button a user presses is deploy.apply. Say so, so a viewer sees a
     * disabled Deploy with a reason instead of a refusal after the click.
     */
    requiredRole: "editor",
  };
  if (!blocked && (await executionRoute(env)).kind === "workflow") {
    await addTarget(ctx, env, plan);
    await addWorkflowCheck(ctx, env, plan);
  }
  const currentProject = requireProject(ctx, project.id);
  const currentEnv = requireEnvironment(ctx, env.id);
  if (currentEnv.projectId !== currentProject.id || reviewToken(currentProject, currentEnv) !== before)
    plan.blocked = staleReview;
  if (!plan.blocked) plan.reviewedDeployment = { token: before };
  return plan;
}

/* -------------------------------- deploy.plan ------------------------------ */

const PlanInput = z.object({
  projectId: z.string().optional(),
  environmentId: z.string().optional(),
  expectedDraftHash: z.string().min(1).max(128).optional(),
  expectedDeployedRevisionId: z.string().min(1).max(128).nullable().optional(),
  expectedConnectionId: z.string().min(1).max(128).optional(),
  expectedEnvironmentHash: z.string().regex(/^[a-f0-9]{8}$/).optional(),
  expectedReviewToken: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});
type PlanInput = z.infer<typeof PlanInput>;

defineAction<PlanInput>({
  id: "deploy.plan",
  title: "Plan deployment",
  category: "deploy",
  risk: "low",
  requiredRole: "viewer",
  mutates: false,
  input: PlanInput,
  async plan(ctx, input) {
    const env = requireEnvironment(ctx, input.environmentId);
    const project = requireProject(ctx, input.projectId ?? env.projectId);
    if (env.projectId !== project.id
      || input.expectedConnectionId !== undefined && input.expectedConnectionId !== env.connectionId
      || input.expectedEnvironmentHash !== undefined && input.expectedEnvironmentHash !== contentHash(env)
      || input.expectedReviewToken !== undefined && input.expectedReviewToken !== reviewToken(project, env)
      || input.expectedDraftHash !== undefined && input.expectedDraftHash !== contentHash(project.workingManifest)
      || input.expectedDeployedRevisionId !== undefined && input.expectedDeployedRevisionId !== (env.deployedRevisionId ?? null))
      return {
        summary: "Deployment plan unavailable for this draft and environment.",
        blocked: "The draft or serving revision changed, or the environment does not belong to the selected project. Reload before reviewing the plan.",
        costDeltaUsd: 0, warnings: [], risk: "low", details: [], requiresApproval: env.policies.approvalRequired,
      };
    return await deployPlan(ctx, env, project);
  },
  async execute(ctx, input) {
    const env = requireEnvironment(ctx, input.environmentId);
    const project = requireProject(ctx, input.projectId ?? env.projectId);
    if (env.projectId !== project.id
      || input.expectedConnectionId !== undefined && input.expectedConnectionId !== env.connectionId
      || input.expectedEnvironmentHash !== undefined && input.expectedEnvironmentHash !== contentHash(env)
      || input.expectedReviewToken !== undefined && input.expectedReviewToken !== reviewToken(project, env)
      || input.expectedDraftHash !== undefined && input.expectedDraftHash !== contentHash(project.workingManifest)
      || input.expectedDeployedRevisionId !== undefined && input.expectedDeployedRevisionId !== (env.deployedRevisionId ?? null))
      return { ok: false, summary: "The plan no longer matches this draft and environment. Reload before reviewing." };
    const changeset = await changesetForAsync(env, project);
    return {
      ok: true,
      summary: `${tally(changeset)} between ${project.name}'s working copy and ${env.name}.`,
      data: { changeset, environmentId: env.id, blocking: blockingIssues(project.workingManifest) },
    };
  },
});

/* ------------------------------- deploy.apply ------------------------------ */

const ApplyInput = z.object({
  projectId: z.string().optional(),
  environmentId: z.string().optional(),
  message: z.string().optional(),
  reviewedToken: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});
type ApplyInput = z.infer<typeof ApplyInput>;

defineAction<ApplyInput>({
  id: "deploy.apply",
  title: "Deploy",
  category: "deploy",
  risk: "high",
  requiredRole: "editor",
  mutates: true,
  input: ApplyInput,
  async plan(ctx, input) {
    const env = requireEnvironment(ctx, input.environmentId);
    const project = requireProject(ctx, input.projectId ?? env.projectId);
    const hold = (reservesDeployments(env) ? undefined : privateDeployBlock(env)) ?? (awsPrivateBetaEnabled() && !input.reviewedToken
      ? "Open Review changes and confirm the reviewed plan; an unreviewed apply is disabled in the private beta." : undefined);
    if (hold) return { summary: "Apply is unavailable.", blocked: hold, details: [], warnings: [], costDeltaUsd: 0, risk: "high", requiresApproval: false };
    if (project.id !== env.projectId || (input.reviewedToken && input.reviewedToken !== reviewToken(project, env)))
      return { summary: "Review this target again.", blocked: staleReview, details: [], warnings: [], costDeltaUsd: 0, risk: "high", requiresApproval: false };
    return await deployPlan(ctx, env, project);
  },
  async execute(ctx, input) {
    const env = requireEnvironment(ctx, input.environmentId);
    const project = requireProject(ctx, input.projectId ?? env.projectId);
    const refuse = (error: string) => ({ ok: false as const, summary: "Deployment not started.", error });
    if (env.projectId !== project.id) return refuse(staleReview);
    const reserves = reservesDeployments(env);
    const betaBlock = reserves ? undefined : privateDeployBlock(env);
    if (betaBlock) return refuse(betaBlock);
    if (awsPrivateBetaEnabled() && !input.reviewedToken)
      return refuse("Open Review changes and confirm the reviewed plan; an unreviewed apply is disabled in the private beta.");
    if (reserves && input.reviewedToken !== reviewToken(project, env)) {
      // A repeat of a review that already has its reservation: read it back. Anything else is stale; neither reserves.
      const { holdReviewedAwsDeployment } = await import("@/lib/db/pg/reviewed-deployment");
      return answerReservation(ctx, env, await holdReviewedAwsDeployment({ ...ctx, projectId: project.id, environmentId: env.id }, input.reviewedToken!, 0));
    }
    const localReviewed = !!input.reviewedToken && !isPostgres() && !isServerless() && ["sandbox", "localstack"].includes(q.connection(env.connectionId)?.provider ?? "");
    const reservedId = input.reviewedToken && localReviewed ? reviewedRevisionId(ctx.workspaceId, project.id, env.id, input.reviewedToken) : undefined;
    if (reservedId) {
      const existing = existingReviewedOutcome(ctx, project, env, reservedId);
      if (existing) return existing;
    }
    const currentBlock = () => {
      const p = requireProject(ctx, project.id), e = requireEnvironment(ctx, env.id);
      if (e.projectId !== p.id || (input.reviewedToken && input.reviewedToken !== reviewToken(p, e))) return staleReview;
      if (e.activeDeploymentId && input.reviewedToken) return "Another deployment is active. Review its result before deploying this draft.";
      return manualModeBlock(e) ?? guardrailBlock(e, p.workingManifest) ?? (reserves ? undefined : privateDeployBlock(e));
    };
    const invalidReview = currentBlock();
    if (invalidReview) return refuse(invalidReview);
    const working = input.reviewedToken ? clone(project.workingManifest) : project.workingManifest;

    // Refuse before a revision is snapshotted or a deployment record exists.
    const route = await executionRoute(env);
    const providerRefusal = (await providerBlock(env, route)) ?? connectionBlock(env);
    if (providerRefusal)
      return {
        ok: false,
        summary: `${env.name} cannot be deployed to right now.`,
        error: providerRefusal,
      };

    const errors = blockingIssues(working);
    if (errors.length)
      return {
        ok: false,
        summary: `${project.name} cannot be deployed yet — ${errors.length} problem(s) to fix first.`,
        error: errors.join(" "),
      };
    // A V2 manifest also deploys functions and native nodes, so one holding only those is not empty.
    if (working.services.length === 0 && working.resources.length === 0 && !(isV2(working) && (working.functions?.length || working.native?.length)))
      return {
        ok: false,
        summary: "There is nothing to deploy.",
        error: "The system is empty. Add a service or a resource first, or apply a blueprint.",
      };

    const changeset = await changesetForAsync(env, project);
    if (changeset.items.length === 0 && env.deployedRevisionId)
      return {
        ok: false,
        summary: `${env.name} already runs this exact system.`,
        error: "Nothing has changed since the last deploy. Edit the system, or restart a service with ops.restartService.",
      };

    // The same gate the plan renders as `blocked`, enforced again here. A plan
    // is a courtesy, not a checkpoint: `runAction` can be called straight in
    // execute mode, so a refusal that only exists in plan mode is advice, not a
    // policy. This is the wall.
    const statefulRefusal = await statefulDeletionBlock(env, changeset);
    if (statefulRefusal)
      return {
        ok: false,
        summary: `${env.name} does not allow removing a resource that holds data.`,
        error: statefulRefusal,
      };

    if (route.kind === "workflow" && findSecret(input.message))
      return { ok: false, summary: "Deployment message refused.", error: "Remove secret material from the message; use references only." };
    // Engine initialization can await, so it comes before the last checks.
    const engine = reserves || route.kind === "workflow" ? undefined : await getEngine();
    const checkedDraft = digest(working);
    const importRefusal = await importBlock(env, project);
    if (importRefusal) return refuse(importRefusal);
    if (reserves) {
      if (route.kind !== "workflow") return refuse("This environment is not ready for a managed deployment. Check its AWS connection, then review the change again.");
      const { holdReviewedAwsDeployment } = await import("@/lib/db/pg/reviewed-deployment");
      const reviewed = await reviewedTarget(ctx, env);
      if (!reviewed.ok) return refuse(reviewed.error);
      await settleEnded(ctx, env).catch(() => undefined);
      return answerReservation(ctx, env, await holdReviewedAwsDeployment({ ...ctx, projectId: project.id, environmentId: env.id }, input.reviewedToken!,
        { deltaUsd: changeset.totalCostDeltaUsd, projectedMonthlyUsd: changeset.projectedMonthlyUsd },
        { changeSummary: tally(changeset), message: input.message?.trim(), reviewedTarget: reviewed.target, lastTeardown: reviewed.lastTeardown }));
    }
    // The checks above can await, and a background completion may advance the
    // serving revision, or somebody may edit the draft, while they do.
    const beforeWrite = currentBlock() ?? (digest(requireProject(ctx, project.id).workingManifest) === checkedDraft ? undefined : staleReview);
    if (beforeWrite) return refuse(beforeWrite);
    const number = q.revisionsOf(project.id).reduce((max, r) => Math.max(max, r.number), 0) + 1;
    const changeSummary = tally(changeset);
    const revision: Revision = {
      id: reservedId ?? id(),
      projectId: project.id,
      number,
      manifest: clone(working),
      message: input.message?.trim() || `${changeSummary} (${env.name})`,
      author: ctx.actor,
      createdAt: new Date().toISOString(),
    };
    db().revisions.push(revision);
    // The save moves the manifest to cold storage; `revision.manifest` keeps
    // reading it back through the store's accessor.
    save(project.id);

    if (route.kind === "workflow") return startWorkflowDeployment({ ctx, env, revision, changeset, changeSummary });
    if (reservedId) {
      // On the local single-writer file store the flush completes synchronously;
      // persist the reservation before calling the engine. An interrupted start
      // leaves a trace for reconciliation, never an invitation to dispatch again.
      try { await flushPendingAsync(); }
      catch { return refuse("Could not confirm the deployment reservation. No dispatch was attempted; inspect history before retrying."); }
      const afterReservation = currentBlock();
      if (afterReservation) return refuse(afterReservation);
    }
    const deployment = await engine!.start({
      projectId: project.id,
      environmentId: env.id,
      revisionId: revision.id,
      changeSummary,
      estCostDeltaUsd: changeset.totalCostDeltaUsd,
      actorName: ctx.actor.name,
      actorId: ctx.actor.id,
      actorType: ctx.actor.type === "navigator" ? "navigator" : "user",
      approved: !env.policies.approvalRequired,
    });

    return {
      ok: true,
      summary:
        deployment.status === "awaiting_approval"
          ? `Revision ${number} is waiting for approval on ${env.name} (${changeSummary}).`
          : `Deploying revision ${number} to ${env.name} (${changeSummary}).`,
      data: {
        deploymentId: deployment.id,
        status: deployment.status,
        revisionId: revision.id,
        revisionNumber: number,
        changeset,
      },
    };
  },
});

/* ------------------------------- approval-only ------------------------------- */

const RequestApproval = z.object({
  reviewedManifestHash: z.string().regex(/^[0-9a-f]{8}$/),
  reviewedRevisionId: z.string().min(1).nullable(),
  reviewedConnectionId: z.string().min(1),
}).strict();
type RequestApproval = z.infer<typeof RequestApproval>;

const requestBlocked = (ctx: ActionContext, input: RequestApproval, project: Project, env: Environment): string | undefined => {
  const member = db().members.find((m) => m.workspaceId === ctx.workspaceId && m.id === ctx.actor.id);
  const demo = ctx.actor.id === "local" && isDemoMode() && !isSupabaseConfigured();
  if (ctx.actor.type !== "user" || ctx.integration || (!demo && member?.role !== "admin" && member?.role !== "editor"))
    return "A signed-in workspace Developer or Admin must request approval.";
  if (isPostgres() || isServerless())
    return "Standalone approval requests are not available on this installation. No deployment was started.";
  const connection = q.connection(env.connectionId);
  if (connection?.workspaceId !== ctx.workspaceId || connection.provider !== "sandbox" || connection.status === "disconnected")
    return "Standalone approval requests are currently available only on a connected Sandbox environment.";
  if (env.policies.approvalRequired !== true)
    return "This environment no longer requires approval. No deployment was started.";
  if (env.activeDeploymentId)
    return "A deployment is already active in this environment. Wait for it to finish, then review the new baseline.";
  if (input.reviewedManifestHash !== contentHash(project.workingManifest) ||
      input.reviewedRevisionId !== (env.deployedRevisionId ?? null) || input.reviewedConnectionId !== env.connectionId)
    return "The draft or target changed after review. Reload and review the current draft before requesting approval.";
  if (project.workingManifest.version !== 1)
    return "Standalone Sandbox approval is unavailable for this manifest version.";
  if (!project.workingManifest.services.length && !project.workingManifest.resources.length)
    return "There is nothing to deploy. Add a service or resource first.";
  return undefined;
};

const approvalTarget = (ctx: ActionContext) => {
  if (!ctx.projectId || !ctx.environmentId) throw new Error("Choose an explicit project and environment.");
  const project = requireProject(ctx);
  const env = requireEnvironment(ctx);
  if (env.projectId !== project.id) throw new Error("That environment does not belong to the selected project.");
  return { project, env };
};

defineAction<RequestApproval>({
  id: "deploy.requestApproval",
  title: "Request approval",
  category: "deploy",
  risk: "high",
  requiredRole: "editor",
  mutates: true,
  input: RequestApproval,
  async plan(ctx, input) {
    const { project, env } = approvalTarget(ctx);
    const blocked = requestBlocked(ctx, input, project, env);
    if (blocked) return { summary: "Approval request unavailable.", blocked, details: [blocked], costDeltaUsd: 0, risk: "high", warnings: [], requiresApproval: true };
    const plan = await deployPlan(ctx, env, project);
    return {
      ...plan, summary: `Request approval for ${project.name} in ${env.name}.`,
      details: ["Saves a Sandbox revision for review. Nothing starts or changes the running environment.", ...plan.details],
    };
  },
  async execute(ctx, input) {
    const target = approvalTarget(ctx);
    const refused = (error: string) => ({ ok: false as const, summary: "Approval request was not created.", error });
    const initial = requestBlocked(ctx, input, target.project, target.env);
    if (initial) return refused(initial);
    const reviewedDraft = digest(target.project.workingManifest);
    const reviewedEnv = digest(target.env);
    const invalid = blockingIssues(target.project.workingManifest);
    if (invalid.length) return refused(invalid.join(" "));
    const changeset = await changesetForAsync(target.env, target.project);
    if (!changeset.items.length) return refused("There are no draft changes to request approval for.");
    const destructive = await statefulDeletionBlock(target.env, changeset);
    if (destructive) return refused(destructive);
    const unconfirmed = await importBlock(target.env, target.project);
    if (unconfirmed) return refused(unconfirmed);
    const engine = await getEngine();
    // The reads above yield. Look up all authority/policy and content again
    // inside the single-writer gate, then stage both rows without another await.
    const { project, env } = approvalTarget(ctx);
    const latest = requestBlocked(ctx, input, project, env);
    if (latest) return refused(latest);
    if (digest(project.workingManifest) !== reviewedDraft || digest(env) !== reviewedEnv)
      return refused("The draft or target changed after review. Reload before requesting approval.");
    const match = q.deploymentsOf(env.id).find((d) =>
      d.projectId === project.id && d.status === "awaiting_approval" && d.actor.id === ctx.actor.id &&
      d.approvalOnlyConnectionId === env.connectionId && d.approvalOnlyEnvironmentDigest === reviewedEnv &&
      d.approvalOnlyRequesterRole === (db().members.find(m => m.workspaceId === ctx.workspaceId && m.id === ctx.actor.id)?.role ?? "admin") &&
      d.previousRevisionId === env.deployedRevisionId && digest(q.revision(d.revisionId)?.manifest) === reviewedDraft
    );
    const changeSummary = tally(changeset);
    const revision: Revision = {
      id: id(), projectId: project.id, number: q.revisionsOf(project.id).reduce((max, item) => Math.max(max, item.number), 0) + 1,
      manifest: clone(project.workingManifest), message: `${changeSummary} (${env.name})`, author: ctx.actor, createdAt: new Date().toISOString(),
    };
    const d = match ?? engine.parkApproval({
      workspaceId: ctx.workspaceId, projectId: project.id, environmentId: env.id,
      connectionId: env.connectionId, previousRevisionId: env.deployedRevisionId ?? null, revision,
      changeSummary, estCostDeltaUsd: changeset.totalCostDeltaUsd, actorId: ctx.actor.id, actorName: ctx.actor.name,
    });
    const data = { deploymentId: d.id, revisionId: d.revisionId, status: "awaiting_approval" as const };
    try {
      // Close the file store's coalescing window before telling the caller
      // its request exists; both rows share the store's atomic snapshot write.
      save(project.id);
      await flushPendingAsync();
    } catch {
      return { ok: false, summary: "Approval request storage could not be confirmed.", error: "Inspect the approvals list before retrying; no deployment was started.", data };
    }
    return { ok: true, summary: match ? "This draft is already waiting for approval." : "Request saved. The Sandbox deployment is waiting for approval.", data };
  },
});

/* ------------------- approve / cancel / rollback (engine) ------------------ */

const DeploymentRef = z.object({ deploymentId: z.string().min(1) });
type DeploymentRef = z.infer<typeof DeploymentRef>;
const DeploymentApproval = DeploymentRef.extend({ planDigest: z.string().regex(/^[a-f0-9]{64}$/).optional(), semanticsDigest: z.string().regex(/^[a-f0-9]{64}$/).optional() });
type DeploymentApproval = z.infer<typeof DeploymentApproval>;

/*
 * These three take an id and nothing else, which is exactly the shape that used
 * to walk out of the tenant. A local resolver read `q.deployment` across the
 * whole store, and the execute paths did not resolve at all — they handed the
 * caller's raw string to the engine, which is authoritative and asks no
 * questions. `requireDeployment` / `requireRevision` from ./_shared scope every
 * one of them to ctx.workspaceId, and a foreign id comes back with the same
 * sentence as an id that was never real. Plan and execute both, always: a plan
 * that renders someone else's changeSummary is a disclosure even if the execute
 * refuses, and an execute that runs is the whole estate.
 */

async function retryApprovalBlock(ctx: ActionContext, deployment: Deployment, environment?: Environment): Promise<string | undefined> {
  if (!deployment.retryOf) return undefined;
  const refusal = sandboxRetryRefusal(ctx, deployment, environment, "approve");
  if (refusal || !environment) return refusal || "The retry environment is no longer available.";
  const revision = await revisionManifestAsync(deployment.revisionId);
  const currentId = environment.deployedRevisionId;
  const current = currentId ? await revisionManifestAsync(currentId) : undefined;
  if (!revision || (currentId && !current)) return "A required immutable snapshot is unavailable. Review a new deployment instead.";
  const changes = diffManifests(current ?? emptyManifest(), revision, environmentPricer(environment));
  return await statefulDeletionBlock(environment, changes);
}

/** The durable reservation of a workflow deployment, read from the store: what lets its approval pass under the beta. */
async function reservationOf(ctx: ActionContext, d: Deployment) {
  if (d.executor !== "workflow" || !isPostgres()) return undefined;
  const { reservationIds, reviewedReservation } = await import("@/lib/db/pg/reviewed-deployment");
  const row = await reviewedReservation(ctx.workspaceId, d.id);
  return row && !row.endedAt ? reservationIds(row) : undefined;
}

defineAction<DeploymentApproval>({
  id: "deploy.approve",
  title: "Approve deployment",
  category: "deploy",
  risk: "high",
  requiredRole: "admin",
  mutates: true,
  input: DeploymentApproval,
  async plan(ctx, input) {
    const d = requireDeployment(ctx, input.deploymentId);
    const env = q.environment(d.environmentId);
    const separation = approvalSeparation(ctx, d, env);
    const profileBlock = env && privateDeployBlock(env, await reservationOf(ctx, d));
    if (profileBlock) return { summary: "Approval cannot start a deployment.", blocked: profileBlock, details: [], warnings: [], costDeltaUsd: 0, risk: "high", requiresApproval: true };
    const retryBlock = await retryApprovalBlock(ctx, d, env);
    if (d.executor === "workflow") {
      const plan = await workflowApprovalPlan(ctx, d);
      if (separation.blocked) plan.blocked = separation.blocked;
      if (separation.selfApproved) plan.details.push("Self-approved (sole admin): recorded in the audit summary.");
      return plan;
    }
    return {
      summary: `Approve and apply this deployment to ${env?.name ?? "its environment"}.`,
      details: [
        d.changeSummary,
        `${d.steps.length} step(s) will run.`,
        "This starts changing the environment immediately.",
        ...(separation.selfApproved
          ? [
              `You started this deployment and are the only admin of this workspace, so you may approve it; the audit log will record it as self-approved (sole admin).`,
            ]
          : []),
      ],
      costDeltaUsd: d.estCostDeltaUsd,
      risk: "high",
      warnings: [],
      requiresApproval: false,
      blocked:
        d.status === "awaiting_approval"
          ? separation.blocked ?? retryBlock
          : `This deployment is ${d.status}, not awaiting approval, so there is nothing to approve. Start a new deployment from the Changes drawer instead.`,
    };
  },
  async execute(ctx, input) {
    // Resolve first. The engine approves and immediately starts applying, so an
    // unresolved id here is a deployment running in someone else's account.
    const deployment = requireDeployment(ctx, input.deploymentId);
    // The same rule the plan renders as `blocked`, enforced again here: execute
    // can be called without a plan, and this is the wall.
    const currentEnv = q.environment(deployment.environmentId);
    const profileBlock = currentEnv && privateDeployBlock(currentEnv, await reservationOf(ctx, deployment));
    if (profileBlock) return { ok: false, summary: "Approval cannot start a deployment.", error: profileBlock };
    const separation = approvalSeparation(ctx, deployment, currentEnv);
    if (separation.blocked && deployment.status === "awaiting_approval")
      return {
        ok: false,
        summary: "You started this production deployment, so someone else has to approve it.",
        error: separation.blocked,
      };
    if (deployment.executor === "workflow") {
      const result = await approveWorkflowDeployment(ctx, deployment, input.planDigest, input.semanticsDigest);
      if (result.ok && separation.selfApproved) result.summary += " Self-approved (sole admin).";
      return result;
    }
    const retryBlock = await retryApprovalBlock(ctx, deployment, q.environment(deployment.environmentId));
    if (retryBlock) return { ok: false, summary: "The retry is no longer safe to approve.", error: retryBlock };
    const engine = await getEngine();
    if (deployment.retryOf) {
      const stale = sandboxRetryRefusal(ctx, deployment, q.environment(deployment.environmentId), "approve");
      if (stale) return { ok: false, summary: "The retry is no longer safe to approve.", error: stale };
    }
    const d = await engine.approve(deployment.id);
    return {
      ok: true,
      summary: `Approved${separation.selfApproved ? " — self-approved (sole admin)" : ""}. Applying ${d.changeSummary}.`,
      data: { deploymentId: d.id, status: d.status },
    };
  },
});

defineAction<DeploymentRef>({
  id: "deploy.cancel",
  title: "Cancel deployment",
  category: "deploy",
  risk: "medium",
  requiredRole: "editor",
  mutates: true,
  input: DeploymentRef,
  plan(ctx, input) {
    const d = requireDeployment(ctx, input.deploymentId);
    const done = d.steps.filter((s) => s.status === "done").length;
    const finished = ["succeeded", "failed", "cancelled", "rolled_back"].includes(d.status);
    return {
      summary: "Cancel this deployment.",
      details: d.guidedReviewHeld ? ["This deployment is reserved and nothing has started. Cancelling frees the environment."] : [
        ...(d.executor === "workflow" ? [`Cancellation routes through platform operation ${d.operationId}; running workflows stop by signal, and the worker records the outcome.`] : []),
        `${done} of ${d.steps.length} step(s) already finished; remaining steps are skipped.`,
        done > 0
          ? "Work already applied stays applied — cancelling stops the deployment, it does not undo it. Use rollback for that."
          : d.executor === "workflow" && d.workflowStartedAt ? "No completed steps are projected yet; cloud changes may already be underway." : "Nothing has been applied yet, so the environment is untouched.",
      ],
      costDeltaUsd: 0,
      risk: done > 0 ? "medium" : "low",
      warnings: done > 0 ? ["The environment is left part-way between two revisions. Roll back or deploy again to make it consistent."] : [],
      requiresApproval: false,
      blocked: finished
        ? `This deployment already finished as ${d.status}; there is nothing to cancel. Deploy again to change the environment, or roll back to undo it.`
        : undefined,
    };
  },
  async execute(ctx, input) {
    // Cancelling someone else's in-flight deployment leaves their environment
    // stranded between two revisions. Resolve inside the tenant first.
    const deployment = requireDeployment(ctx, input.deploymentId);
    if (deployment.executor === "workflow") return cancelWorkflowDeployment(ctx, deployment);
    const engine = await getEngine();
    const d = await engine.cancel(deployment.id);
    return { ok: true, summary: `Deployment cancelled after ${d.steps.filter((s) => s.status === "done").length} completed step(s).`, data: { deploymentId: d.id, status: d.status } };
  },
});

const RollbackInput = z.object({
  environmentId: z.string().optional(),
  toRevisionId: z.string().optional(),
});
type RollbackInput = z.infer<typeof RollbackInput>;

/**
 * The revision a rollback would deploy — resolved, never taken on trust.
 *
 * Two checks, because there are two different wrongs. `requireRevision` keeps a
 * stranger's revision out: the plan diffs the target into `details`, so a global
 * lookup renders another tenant's entire system to whoever asks, and the execute
 * then deploys that manifest into our live infrastructure. And `projectId` has
 * to match the environment's, because a revision of a *different* project — even
 * one we own — describes a system that was never here. The diff against it is a
 * fiction and the deploy would be real.
 *
 * The caller's own project is named in that second message on purpose: it is
 * theirs, so saying so leaks nothing. A revision belonging to another workspace
 * never reaches it — `requireRevision` has already refused with the same
 * sentence an invented id gets.
 */
function requireRollbackTarget(
  ctx: ActionContext,
  env: Environment,
  revisionId: string
): Revision {
  const rev = requireRevision(ctx, revisionId);
  if (rev.projectId !== env.projectId)
    throw new Error(
      `Revision "${revisionId}" belongs to a different project, so ${env.name} cannot be rolled back to it. Pick one from this project's history.`
    );
  return rev;
}

/** A refusal carried as a sentence, so plan can render it as `blocked`. */
type RollbackTarget = { revision: Revision } | { refusal: string };

const noEarlierRevision = (env: Environment) =>
  `${env.name} has no earlier revision to roll back to. ` +
  `Deploy at least one more revision, or pick a specific revision on the Revisions page.`;

/**
 * Explicit target: resolved in the caller's workspace, refusal text and all.
 * Implicit target: read off this environment's own deployment history, which is
 * already inside the tenant — if it no longer resolves there is simply nothing
 * to roll back to, which is the message that branch has always given.
 */
function rollbackTarget(
  ctx: ActionContext,
  env: Environment,
  toRevisionId?: string
): RollbackTarget {
  if (toRevisionId) {
    try {
      return { revision: requireRollbackTarget(ctx, env, toRevisionId) };
    } catch (err) {
      return { refusal: err instanceof Error ? err.message : String(err) };
    }
  }
  const previousId = q.deploymentsOf(env.id)[0]?.previousRevisionId;
  const previous = previousId ? q.revision(previousId) : undefined;
  if (!previous || previous.projectId !== env.projectId)
    return { refusal: noEarlierRevision(env) };
  return { revision: previous };
}

defineAction<RollbackInput>({
  id: "deploy.rollback",
  title: "Roll back",
  category: "deploy",
  risk: "high",
  requiredRole: "editor",
  mutates: true,
  input: RollbackInput,
  async plan(ctx, input) {
    const env = requireEnvironment(ctx, input.environmentId);
    const resolved = rollbackTarget(ctx, env, input.toRevisionId);
    const current = env.deployedRevisionId ? q.revision(env.deployedRevisionId) : undefined;
    // Nothing of the target is read — not its number, not its manifest — until
    // it has been resolved inside this workspace and this project.
    if ("refusal" in resolved)
      return {
        summary: `${env.name} cannot be rolled back.`,
        details: [resolved.refusal],
        costDeltaUsd: 0,
        risk: "low",
        warnings: [],
        requiresApproval: false,
        blocked: resolved.refusal,
      };
    const target = resolved.revision;
    const cs = diffManifests(current?.manifest ?? emptyManifest(), target.manifest, environmentPricer(env));
    const route = await executionRoute(env);
    const blocked =
      [(reservesDeployments(env) ? undefined : privateDeployBlock(env)) ?? (await providerBlock(env, route)) ?? connectionBlock(env),
        await rollbackAdmissionBlock(ctx, env, target, route), await statefulDeletionBlock(env, cs, "rollback")]
        .filter((r): r is string => Boolean(r))
        .join(" ") || undefined;
    const plan: ActionPlan = {
      summary: blocked
        ? `${env.name} cannot be rolled back — this deploy would be refused.`
        : `Roll ${env.name} back to revision ${target.number}${current ? ` (from ${current.number})` : ""}.`,
      details: [
        ...(blocked ? [blocked] : []),
        ...cs.items.map((i) => i.explanation),
        `Projected monthly cost after rollback: ${fmtUsd(cs.projectedMonthlyUsd)} (estimate).`,
        "Rollback runs as a normal deployment, with its own steps and logs.",
        env.policies.approvalRequired
          ? `${env.name} requires approval, and a rollback is a deployment: it will wait at "awaiting approval" until an admin approves it.`
          : reservesDeployments(env) && heldNotice()
            ? `${env.name} applies without an approval step.`
            : `${env.name} applies without an approval step, so this starts immediately.`,
      ],
      costDeltaUsd: cs.totalCostDeltaUsd,
      risk: "high",
      warnings: [
        ...(reservesDeployments(env) ? [heldNotice()] : []).filter((w): w is string => !!w),
        ...cs.warnings,
        "Rollback restores the system definition, not data written since the last deploy.",
      ],
      requiresApproval: env.policies.approvalRequired,
      blocked,
    };
    if (!blocked && route.kind === "workflow") {
      await addTarget(ctx, env, plan);
      await addWorkflowCheck(ctx, env, plan, "deployment.rollback");
    }
    return plan;
  },
  async execute(ctx, input) {
    const env = requireEnvironment(ctx, input.environmentId);
    const refuse = (error: string) => ({
      ok: false as const,
      summary: `${env.name} cannot be rolled back.`,
      error,
    });

    const resolved = rollbackTarget(ctx, env, input.toRevisionId);
    // Order matters here, and each step earns its place. A target the caller
    // NAMED is a tenancy question, so it comes first: a revision from outside
    // this project must never reach the engine, whatever this environment's
    // provider happens to support. Provider honesty comes next — it speaks only
    // about this environment, which is already the caller's own, so it discloses
    // nothing about the target. Last is "no earlier revision", which is derived
    // from this environment's own history and is not a tenancy matter at all;
    // an environment that cannot be deployed to should say so before it starts
    // discussing what it might roll back to.
    if (input.toRevisionId && "refusal" in resolved) return refuse(resolved.refusal);
    const reserves = reservesDeployments(env);
    const profileBlock = reserves ? undefined : privateDeployBlock(env);
    if (profileBlock) return refuse(profileBlock);
    const route = await executionRoute(env);
    const blocked = (await providerBlock(env, route)) ?? connectionBlock(env);
    if (blocked) return refuse(blocked);
    if ("refusal" in resolved) return refuse(resolved.refusal);

    // The same wall `deploy.apply` enforces, against the same live revision: a
    // rollback (or a promotion, which runs through here) whose target predates
    // a data-bearing resource would have the provider destroy it. Plan mode
    // renders this as `blocked`; execute enforces it because execute can be
    // called without a plan.
    const current = env.deployedRevisionId ? q.revision(env.deployedRevisionId) : undefined;
    const statefulRefusal = await statefulDeletionBlock(
      env,
      diffManifests(current?.manifest ?? emptyManifest(), resolved.revision.manifest, environmentPricer(env)),
      "rollback"
    );
    if (statefulRefusal)
      return {
        ok: false,
        summary: `${env.name} does not allow removing a resource that holds data.`,
        error: statefulRefusal,
      };

    const inadmissible = await rollbackAdmissionBlock(ctx, env, resolved.revision, route);
    if (inadmissible) return refuse(inadmissible);
    if (reserves) {
      if (route.kind !== "workflow") return refuse("This environment is not ready for a managed rollback. Check its AWS connection first.");
      const reviewed = await reviewedTarget(ctx, env);
      if (!reviewed.ok) return refuse(reviewed.error);
      const { holdReviewedRollback } = await import("@/lib/db/pg/reviewed-deployment");
      const cs = diffManifests(current?.manifest ?? emptyManifest(), resolved.revision.manifest, environmentPricer(env));
      await settleEnded(ctx, env).catch(() => undefined);
      return answerReservation(ctx, env, await holdReviewedRollback({ ...ctx, projectId: env.projectId, environmentId: env.id }, resolved.revision.id,
        { deltaUsd: cs.totalCostDeltaUsd, projectedMonthlyUsd: cs.projectedMonthlyUsd }, { reviewedTarget: reviewed.target, lastTeardown: reviewed.lastTeardown }));
    }
    if (route.kind === "workflow") return startWorkflowRollback({ ctx, env, revision: resolved.revision, changeset: diffManifests(current?.manifest ?? emptyManifest(), resolved.revision.manifest, environmentPricer(env)) });
    const engine = await getEngine();
    // The resolved id, never the caller's string: `engine.rollback` deploys
    // whatever revision it is handed straight into this environment.
    const d = await engine.rollback(env.id, resolved.revision.id, {
      id: ctx.actor.id,
      name: ctx.actor.name,
    });
    const target = q.revision(d.revisionId);
    return {
      ok: true,
      summary:
        d.status === "awaiting_approval"
          ? `Rollback to revision ${target?.number ?? "?"} is waiting for approval on ${env.name}.`
          : `Rolling ${env.name} back to revision ${target?.number ?? "?"}.`,
      data: { deploymentId: d.id, status: d.status, revisionId: d.revisionId },
    };
  },
});
