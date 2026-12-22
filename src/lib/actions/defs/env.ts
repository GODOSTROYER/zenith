/**
 * Environments: where a revision runs, and the policy that guards it.
 *
 * Defaults are visible, never silent: production environments require
 * approval unless you say otherwise, and the plan says so before you create
 * one.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { defineAction, type ActionContext } from "@/lib/actions/core";
import { v1View } from "@/lib/resources/upgrade";
import { environmentCopyHash } from "@/lib/view/env-recovery-create";
import { estimateManifestCost, costTargetFor } from "@/lib/cost/estimate";
import { monthlyCostUsd } from "@/lib/cost/pricing";
import { db, q, save } from "@/lib/db/store";
import {
  EnvironmentClass,
  ManagementMode,
  id,
  type CloudConnection,
  type Deployment,
  type Environment,
  type Project,
} from "@/lib/domain/types";
import { providerRegistry } from "@/lib/providers/types";
import { RETAIN_CLOUD_RECORDS } from "@/lib/domain/record-removal";
import { recordRemovalBlock, recordRemovalReview } from "@/lib/server/record-removal";
import { slugify } from "@/lib/importers/types";
import { fmtUsd } from "@/lib/format";
import { MANAGEMENT_MODES } from "@/lib/domain/management-modes";
import {
  canReviewSandboxPreview,
  MAX_PREVIEW_REVIEW_HOURS,
  previewReviewDeadline,
  storedPreviewReviewAt,
} from "@/lib/domain/preview-review";
import { awsPrivateBetaEnabled, providerOperationBlock } from "@/lib/beta/profile";
import { environmentTargetChangeCopy } from "@/lib/view/environment-target-change-copy";
import { targetDisplay, indistinguishableTarget } from "@/lib/view/environment-target-identity";
import { safeCloudLabel } from "@/lib/view/cloud-label";
import { AWS_ASSIGNMENT_BLOCK, readAwsPlacementEvidence } from "@/lib/connections/assignment";
import { requireConnection, requireEnvironment, requireProject } from "./_shared";

/* ------------------------------- connections ------------------------------ */

/**
 * The always-there sandbox connection, created on demand. Costs nothing,
 * grants nothing. `persist: false` (plan mode) returns the record it *would*
 * create without writing it — planning never leaves phantom rows behind.
 */
export function ensureSandboxConnection(workspaceId: string, persist = true): CloudConnection {
  const existing = db().connections.find(
    (c) => c.workspaceId === workspaceId && c.provider === "sandbox"
  );
  if (existing) return existing;
  const conn: CloudConnection = {
    id: id(),
    workspaceId,
    provider: "sandbox",
    label: "Sandbox",
    region: "local",
    status: "healthy",
    grantedPermissions: ["No cloud access — the sandbox runs inside Zenith and simulates deployments."],
    createdAt: new Date().toISOString(),
  };
  if (persist) {
    db().connections.push(conn);
    save();
  }
  return conn;
}

/** Honest one-liner about what deploying through this connection actually does. */
export function connectionLabel(conn: CloudConnection): string {
  const adapter = providerRegistry().get(conn.provider);
  if (!adapter) return `${conn.provider} (${conn.region})`;
  return `${adapter.displayName} (${conn.region}) — ${adapter.availability}: ${adapter.tagline.replace(/\.$/, "")}`;
}

/* ------------------------------ shared guards ----------------------------- */

/** Statuses where the engine still owns the environment. */
const IN_FLIGHT: Deployment["status"][] = [
  "planning",
  "awaiting_approval",
  "applying",
  "verifying",
  "rolling_back",
];

/**
 * The deployment currently occupying an environment, if any. Every action that
 * changes what an environment *is* asks this first, so a rename or a delete
 * can never land underneath a running deploy.
 */
export function inFlight(environmentId: string): Deployment | undefined {
  return q.deploymentsOf(environmentId).find((d) => IN_FLIGHT.includes(d.status));
}

/**
 * The dispatch/concurrency decision for an environment (PROD-DUR-02). For real
 * (workflow-executed) deployments it reads the platform authority record, never
 * the product Deployment projection. Only simulator deployments, which have no
 * platform operation, are decided from the product store. Without an open
 * platform store (local memory mode) the product record is all there is.
 */
export async function environmentBusy(ctx: { workspaceId: string }, environmentId: string): Promise<{ status: string; source: "authority" | "product" } | undefined> {
  const product = inFlight(environmentId);
  const simulated = product && product.executor !== "workflow" ? product : undefined;
  try {
    const { isMemoryStoreEnabled } = await import("@/lib/capabilities/platform");
    if (isMemoryStoreEnabled()) return product ? { status: product.status, source: "product" } : undefined;
    const [{ platformDb }, { environmentActivity }] = await Promise.all([import("@/lib/controlplane/db"), import("@/lib/controlplane/authority")]);
    const active = await environmentActivity(await platformDb(), ctx.workspaceId, environmentId);
    if (active[0]) return { status: active[0].status, source: "authority" };
    return simulated ? { status: simulated.status, source: "product" } : undefined;
  } catch {
    // A missing or terminal projection cannot prove authoritative work is idle.
    return { status: "authority_unavailable", source: "authority" };
  }
}

export const activityUnavailableMessage = "Zenith cannot check current deployment activity. Try again when the deployment service is available.";
export const teardownSettlingMessage = "Earlier deploy activity has not settled yet. Teardown can start once every earlier deploy credential and workflow has provably stopped: about 80 minutes after an AWS deploy's last credential expires. Activity through static credentials, runners or other providers does not settle on its own.";
export const teardownUntrackedMessage = "This environment has deploy history from before Zenith tracked deploy writers, so Zenith cannot tear it down. Remove its resources with provider tooling; Zenith then verifies absence.";

/** The cleanup barrier's earlier-delivery inventory, read up front so a teardown is refused before approval instead of after. */
export async function teardownSettling(ctx: { workspaceId: string }, env: { id: string; projectId: string }): Promise<string | undefined> {
  try {
    const { isMemoryStoreEnabled } = await import("@/lib/capabilities/platform");
    if (isMemoryStoreEnabled()) return undefined;
    const [{ platformDb }, { cleanupWriterBarriers }] = await Promise.all([import("@/lib/controlplane/db"), import("@/lib/controlplane/db/repos")]);
    const inventory = await cleanupWriterBarriers.preview(await platformDb(), ctx.workspaceId, env.projectId, env.id);
    if (inventory.unknownHistory) return teardownUntrackedMessage;
    return inventory.grants || inventory.handoffs || inventory.reservations ? teardownSettlingMessage : undefined;
  } catch {
    // The worker barrier stays the authority; an unreadable inventory cannot be shown as drained.
    return activityUnavailableMessage;
  }
}

/** "revision 4" when an environment is running one, else undefined. */
export function liveRevision(env: Environment): string | undefined {
  if (!env.deployedRevisionId) return undefined;
  const rev = q.revision(env.deployedRevisionId);
  return rev ? `revision ${rev.number}` : "a revision Zenith no longer holds";
}

/* ------------------------------ env.create -------------------------------- */

export function baseDomainFor(project: Project, name: string, klass: EnvironmentClass): string {
  return klass === "production"
    ? `${project.slug}.zenith.app`
    : `${name}.${project.slug}.zenith.app`;
}

const CreateEnv = z.object({
  reviewCreate: z.literal(true).optional(),
  expectedCreateToken: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  projectId: z.string().optional(),
  name: z.string().min(1).optional(),
  class: EnvironmentClass.optional(),
  connectionId: z.string().optional(),
  region: z.string().optional(),
  approvalRequired: z.boolean().optional(),
  budgetUsdMonthly: z.number().positive().optional(),
  copySource: z.object({ environmentId: z.string().min(1), expectedSettingsHash: z.string().min(1).max(128) }).optional(),
  /** D3: how Zenith runs it (manual, Zenith-managed, fully managed); unset = not chosen yet */
  managementMode: ManagementMode.optional(),
});
type CreateEnv = z.infer<typeof CreateEnv>;

/**
 * Shared by env.create, project.create, project.applyBlueprint and
 * project.importCompose. Allocates the record; the caller stores it.
 *
 * It takes the whole ActionContext rather than a bare workspaceId because the
 * connection has to be resolved *inside* the caller's tenant. Reading
 * `input.connectionId` out of the whole store let a caller create an
 * environment in their own workspace that deploys through someone else's cloud
 * account — the environment looked ordinary, and every later deploy went to a
 * stranger's connection. `requireConnection` scopes the lookup, and gives a
 * foreign id the same sentence as an id that was never real.
 */
export function buildEnvironment(
  project: Project,
  input: CreateEnv,
  ctx: ActionContext,
  persist = true
): { env: Environment; connection: CloudConnection } {
  const source = input.copySource ? requireEnvironment(ctx, input.copySource.environmentId) : undefined;
  if (source) {
    if (source.projectId !== project.id) throw new Error("Choose a copy source from this project.");
    if (input.copySource!.expectedSettingsHash !== environmentCopyHash(source))
      throw new Error("The source environment's settings changed. Reload before copying it.");
    if (input.class !== undefined && input.class !== "staging")
      throw new Error("This copy workflow creates a staging environment; use the explicit production workflow when needed.");
    input = { ...input, class: "staging", connectionId: input.connectionId ?? source.connectionId,
      region: input.region ?? source.region, approvalRequired: source.policies.approvalRequired,
      budgetUsdMonthly: source.policies.budgetUsdMonthly };
  }
  const klass = input.class ?? "sandbox";
  const taken = q.environmentsOf(project.id).map((e) => e.name);
  const base = slugify(input.name ?? klass, klass);
  // Stable even after 99 collisions: two read-only previews of the same records must agree.
  const used = new Set(taken);
  let name = base;
  for (let n=2; used.has(name); n++) {
    const suffix = "-" + n;
    name = base.slice(0, Math.min(28, 31-suffix.length)) + suffix;
  }
  const conn = input.connectionId
    ? requireConnection(ctx, input.connectionId)
    : ensureSandboxConnection(ctx.workspaceId, persist);
  const blocked = providerOperationBlock(conn.provider);
  if (blocked) throw new Error(blocked);

  return {
    connection: conn,
    env: {
      id: id(),
      projectId: project.id,
      name,
      class: klass,
      connectionId: conn.id,
      region: input.region ?? conn.region,
      policies: {
        approvalRequired: input.approvalRequired ?? klass === "production",
        budgetUsdMonthly: input.budgetUsdMonthly,
        allowStatefulDeletion: false,
      },
      baseDomain: baseDomainFor(project, name, klass),
      createdAt: new Date().toISOString(),
      ...(input.managementMode ? { managementMode: input.managementMode } : {}),
    },
  };
}

export function envPlanDetails(project: Project, env: Environment, conn: CloudConnection): string[] {
  const estimate = estimateManifestCost(project.workingManifest, costTargetFor(env, conn.provider, env.region),
    { envName: env.name, envClass: env.class });
  const provider = providerRegistry().get(conn.provider)?.displayName ?? conn.provider;
  const label = safeCloudLabel(conn.label, provider);
  const target = conn.provider === "sandbox" ? "Local sandbox · rehearsal only"
    : conn.provider === "localstack" ? "LocalStack · rehearsal only"
    : label === provider ? provider : `${label} (${provider})`;
  const region = safeCloudLabel(env.region, "not specified");
  const domain = safeCloudLabel(env.baseDomain, "not confirmed");
  // A price model can omit resources it cannot price. No priced items is not
  // a zero bill; a priced subset is not an invoice or an enforceable cap.
  const cost = Object.keys(estimate.perNode).length || estimate.sharedUsd > 0
    ? `${estimate.simulated ? "Simulated estimate" : estimate.basis === "flat_fallback" ? "Rough estimate" : "Estimate"} for priced items: ${fmtUsd(estimate.totalUsd)}/month. ${estimate.simulated ? "Not billed." : "This is not a bill."}`
    : "No workload cost is shown in this preview.";
  return [
    `Saves a ${env.class} environment record. No deployment, cloud provisioning or DNS change.`,
    `Selected deploy target: ${target} · Region: ${region}.`,
    `Configured base domain: ${domain}.`,
    env.policies.approvalRequired
      ? "A person must approve deployments to this environment."
      : "No extra environment approval. Other release checks still apply.",
    ...(env.policies.budgetUsdMonthly
      ? [`Plan alert at ${fmtUsd(env.policies.budgetUsdMonthly)}/month. Not a spending cap.`]
      : []),
    cost,
  ];
}

class CreateAwsAdminRequired extends Error {}
const CREATE_CHANGED = "The reviewed name or target changed. Review this environment again before creating the record.";

function describeCreate(ctx: ActionContext, input: CreateEnv) {
  const beta = awsPrivateBetaEnabled();
  const project = requireProject(ctx, input.projectId);
  const strict = Boolean(input.reviewCreate || input.expectedCreateToken || beta);
  if (strict && ctx.projectId !== undefined && requireProject(ctx).id !== project.id)
    throw new Error("Choose the intended project again before reviewing this environment.");
  if (strict && ctx.environmentId !== undefined && !db().environments.some(e=>e.id===ctx.environmentId && e.projectId===project.id))
    throw new Error("This environment context no longer belongs to the project. Reopen the project's Settings.");
  if (input.reviewCreate && !input.name?.trim()) throw new Error("Enter an environment name before reviewing.");
  const source = input.copySource ? requireEnvironment(ctx, input.copySource.environmentId) : undefined;
  const requested = input.connectionId ?? source?.connectionId;
  const localTargets = db().connections.filter(c => c.workspaceId === ctx.workspaceId && c.provider === "sandbox");
  const explicit = requested === undefined ? [] : db().connections.filter(c => c.id === requested && c.workspaceId === ctx.workspaceId);
  if (strict && (requested !== undefined ? explicit.length !== 1 : localTargets.length > 1))
    throw new Error("Choose one available connection in this workspace and review again.");
  const {env,connection:c} = buildEnvironment(project, input, ctx, false);
  const newLocal = requested === undefined && !localTargets.length;
  if (c.revokedAt || c.status !== "healthy") throw new Error("This target is no longer available. Choose another connection and review again.");
  if (strict && (providerRegistry().get(c.provider)?.availability !== "available" || !/^[a-z][a-z0-9-]{0,62}$/.test(env.region)))
    throw new Error("The selected provider or region is not available for this environment.");
  if (beta && input.managementMode && input.managementMode !== "manual")
    throw new Error("Managed deployment modes are not available in the AWS beta. Choose Manual or decide later.");
  const realAws = c.provider === "aws" && beta;
  if (realAws) {
    const members = db().members.filter(m => m.workspaceId === ctx.workspaceId && m.id === ctx.actor.id);
    if (ctx.actor.type !== "user" || ctx.integration || members.length !== 1 || members[0].role !== "admin")
      throw new CreateAwsAdminRequired("A workspace admin must choose an AWS account for a new environment. Local rehearsal does not assign a cloud account.");
    if (env.region !== c.region) throw new Error("Use the reviewed connection region or choose another AWS account.");
  }
  const targetLabel = c.provider === "sandbox" ? "Local sandbox · rehearsal only" : c.provider === "localstack" ? "LocalStack · rehearsal only" : safeCloudLabel(c.label, "Selected connection");
  // Fixed-order projection, no randomly proposed IDs/timestamps and no anonymous target fallback.
  const scope = JSON.stringify([1,ctx.workspaceId,ctx.actor.type,ctx.actor.id,project.id,project.slug,env.name,env.class,
    env.region,env.baseDomain,env.policies.approvalRequired,env.policies.allowStatefulDeletion,env.policies.budgetUsdMonthly,
    env.managementMode,newLocal ? "new-local-sandbox" : ["saved",c.id],c.provider,c.region,targetLabel,c.platformConnectionId,
    source?.id,input.copySource?.expectedSettingsHash,beta]);
  return {project, env, c, newLocal, realAws, targetLabel, scope};
}

/** Preview uses no writes. Confirmation recalculates local state after the scoped identity read.
 * In production the normal action dispatcher serializes product mutations under its mutation gate. */
async function withCreateReview<T>(ctx:ActionContext, input:CreateEnv, write:boolean, done:(candidate:ReturnType<typeof describeCreate>, review:{name:string;token:string;targetLabel:string;region:string})=>T):Promise<T> {
  const initial=describeCreate(ctx,input);
  const identity=initial.realAws ? await readAwsPlacementEvidence(ctx.workspaceId,initial.c) : undefined;
  if (initial.realAws && !identity) throw new Error(AWS_ASSIGNMENT_BLOCK);
  // Re-read the name, role, project, target, and mode once any async validation returns.
  const current=describeCreate(ctx,input);
  if (initial.scope!==current.scope) throw new Error(CREATE_CHANGED);
  const token=createHash("sha256").update(JSON.stringify([current.scope,identity])).digest("hex");
  if (write && (input.reviewCreate || current.realAws || input.expectedCreateToken !== undefined) && input.expectedCreateToken !== token)
    throw new Error(CREATE_CHANGED);
  return done(current,{name:current.env.name,token,targetLabel:current.targetLabel,region:current.env.region});
}

defineAction<CreateEnv>({
  id: "env.create", title: "Create environment", category: "environment", risk: "low", requiredRole: "editor", mutates: true, input: CreateEnv,
  plan(ctx, input) {
    return withCreateReview(ctx,input,false,({project,env,c,realAws},review)=>{
      const mode = env.managementMode ? MANAGEMENT_MODES[env.managementMode] : undefined;
      return {
        reviewedEnvironmentCreate:review, requiredRole: realAws ? "admin" as const : "editor" as const,
        summary: `Create the "${env.name}" environment for ${safeCloudLabel(project.name,"this project")}.`,
        details:[
          ...(input.copySource ? ["Copies hosting/region defaults, the budget and approval requirement to staging. No deployment, data, secrets or permission grants are copied."] : []),
          ...envPlanDetails(project,env,c),
          mode ? `Saved deployment preference: ${mode.title}. This does not grant access or start a deployment.` : "Management mode not chosen yet. Deployment requirements are checked separately.",
        ],
        costDeltaUsd:0,risk:"low" as const,warnings:[],requiresApproval:false,
      };
    }).catch((error:unknown) => {
      if (!(error instanceof CreateAwsAdminRequired)) throw error;
      return {summary:"An admin must choose this AWS target.",details:[],costDeltaUsd:0,risk:"low" as const,
        warnings:[],requiresApproval:false,requiredRole:"admin" as const,blocked:error.message};
    });
  },
  execute(ctx,input) {
    return withCreateReview(ctx,input,true,({env,c,newLocal})=>{
      // No side effect before the final review check, including lazy local-rehearsal creation.
      if (newLocal) db().connections.push(c);
      db().environments.push(env);
      save();
      return {ok:true, summary:`Created environment "${env.name}" (${env.class}). Nothing is deployed to it yet.`,
        data:{environmentId:env.id,name:env.name,baseDomain:env.baseDomain,...(env.managementMode?{managementMode:env.managementMode}:{})}};
    });
  },
});

/* -------------------------- preview review only -------------------------- */

const SetLifetime = z.object({
  environmentId: z.string().min(1).max(200),
  expectedReviewAt: z.iso.datetime().nullable(),
  /** Null cancels the review deadline, restoring the persistent default. */
  reviewInHours: z.number().int().min(1).max(MAX_PREVIEW_REVIEW_HOURS).nullable(),
}).strict();
type SetLifetime = z.infer<typeof SetLifetime>;

function previewReviewScope(ctx: ActionContext, input: SetLifetime) {
  if (ctx.actor.type !== "user" || ctx.integration) {
    throw new Error("A workspace admin must configure preview review directly in Zenith.");
  }
  const env = requireEnvironment(ctx, input.environmentId);
  if ((ctx.environmentId && ctx.environmentId !== env.id) || (ctx.projectId && ctx.projectId !== env.projectId)) {
    throw new Error("Choose a preview in the selected project and environment.");
  }
  const connection = q.connection(env.connectionId);
  if (connection?.workspaceId !== ctx.workspaceId || !canReviewSandboxPreview(env, connection)) {
    throw new Error("Review deadlines are available only on an isolated Sandbox preview, never on staging or production.");
  }
  if (storedPreviewReviewAt(env) !== input.expectedReviewAt) {
    throw new Error("This preview review deadline changed. Reload before updating it.");
  }
  return env;
}

// Human-only and metadata-only. Intentionally no agent capability mapping,
// no scheduler, and no references to a deploy, provider or teardown function.
defineAction<SetLifetime>({
  id: "env.setLifetime",
  title: "Set Sandbox preview review",
  category: "environment",
  risk: "low",
  requiredRole: "admin",
  mutates: true,
  input: SetLifetime,
  plan(ctx, input) {
    const env = previewReviewScope(ctx, input);
    return {
      summary: input.reviewInHours === null
        ? `Keep "${env.name}" persistent.`
        : `Flag "${env.name}" for review in ${input.reviewInHours}h after confirmation.`,
      details: [
        "When the deadline passes, Zenith only shows “Expired · review needed.” Resources and access stay unchanged.",
        "Teardown is separate and requires its own inventory, reviewed plan and approval.",
      ],
      costDeltaUsd: 0,
      risk: "low",
      warnings: [],
      requiresApproval: false,
    };
  },
  execute(ctx, input) {
    const env = previewReviewScope(ctx, input);
    const at = input.reviewInHours === null ? null : previewReviewDeadline(input.reviewInHours, Date.now());
    if (at) env.previewReviewAt = at;
    else delete env.previewReviewAt;
    save(env.projectId);
    return {
      ok: true,
      summary: at ? "Sandbox preview review scheduled. Nothing will be deleted." : "Preview review cleared. This environment stays persistent.",
      data: { environmentId: env.id, previewReviewAt: at },
    };
  },
});

/* --------------------------- env.updatePolicies --------------------------- */

const UpdatePolicies = z.object({
  environmentId: z.string().optional(),
  approvalRequired: z.boolean().optional(),
  allowStatefulDeletion: z.boolean().optional(),
});
type UpdatePolicies = z.infer<typeof UpdatePolicies>;

function policyChanges(env: Environment, input: UpdatePolicies): { details: string[]; warnings: string[] } {
  const details: string[] = [];
  const warnings: string[] = [];
  if (input.approvalRequired !== undefined && input.approvalRequired !== env.policies.approvalRequired) {
    details.push(
      input.approvalRequired
        ? `Deploys to ${env.name} will wait for a human to approve them.`
        : `Removes the extra environment approval for ${env.name}. Other release checks still apply.`
    );
    if (!input.approvalRequired && env.class === "production")
      warnings.push(`${env.name} is a production environment. It will no longer require this separate human approval.`);
  }
  if (input.allowStatefulDeletion !== undefined && input.allowStatefulDeletion !== env.policies.allowStatefulDeletion) {
    details.push(
      input.allowStatefulDeletion
        ? `This policy will permit deleting databases, caches, queues or buckets in ${env.name}.`
        : `Plans that destroy stateful resources in ${env.name} will be blocked.`
    );
    if (input.allowStatefulDeletion)
      warnings.push("Deleting a stateful resource destroys its data. Rollback restores the manifest, not the data.");
  }
  if (details.length === 0) details.push("No policy values changed.");
  return { details, warnings };
}

defineAction<UpdatePolicies>({
  id: "env.updatePolicies",
  title: "Update environment policies",
  category: "environment",
  risk: "medium",
  requiredRole: "admin",
  mutates: true,
  input: UpdatePolicies,
  plan(ctx, input) {
    const env = requireEnvironment(ctx, input.environmentId);
    const { details, warnings } = policyChanges(env, input);
    return {
      summary: `Update deployment policy for "${env.name}".`,
      details,
      costDeltaUsd: 0,
      risk: "medium",
      warnings,
      requiresApproval: false,
    };
  },
  execute(ctx, input) {
    const env = requireEnvironment(ctx, input.environmentId);
    const { details } = policyChanges(env, input);
    if (input.approvalRequired !== undefined) env.policies.approvalRequired = input.approvalRequired;
    if (input.allowStatefulDeletion !== undefined) env.policies.allowStatefulDeletion = input.allowStatefulDeletion;
    save();
    return { ok: true, summary: `Policies updated for "${env.name}". ${details[0]}`, data: { environmentId: env.id, policies: env.policies } };
  },
});

/* ------------------------------ env.setBudget ----------------------------- */

const SetBudget = z.object({
  environmentId: z.string().optional(),
  /** null clears the budget */
  budgetUsdMonthly: z.number().positive().nullable(),
});
type SetBudget = z.infer<typeof SetBudget>;

function budgetDetails(env: Environment, projectMonthly: number, budget: number | null): { details: string[]; warnings: string[] } {
  if (budget === null)
    return {
      details: [`Removes the plan spend alert for ${env.name}; other release checks are unchanged.`],
      warnings: [],
    };
  const details = [
    `Sets the monthly plan alert for ${env.name} at ${fmtUsd(budget)}.`,
    `Current plan estimate: ${fmtUsd(projectMonthly)}/month.`,
    "Plans above this threshold warn before deploy. The alert does not cap actual spend.",
  ];
  const warnings = projectMonthly > budget
    ? [`The plan estimate (${fmtUsd(projectMonthly)}/month) exceeds this alert (${fmtUsd(budget)}/month).`]
    : [];
  return { details, warnings };
}

defineAction<SetBudget>({
  id: "env.setBudget",
  title: "Set budget",
  category: "environment",
  risk: "low",
  requiredRole: "admin",
  mutates: true,
  input: SetBudget,
  plan(ctx, input) {
    const env = requireEnvironment(ctx, input.environmentId);
    const project = requireProject(ctx, env.projectId);
    const { details, warnings } = budgetDetails(env, monthlyCostUsd(v1View(project.workingManifest)), input.budgetUsdMonthly);
    return {
      summary: input.budgetUsdMonthly === null ? `Remove the plan spend alert on "${env.name}".` : `Set the monthly plan alert for "${env.name}" to ${fmtUsd(input.budgetUsdMonthly)}.`,
      details,
      costDeltaUsd: 0,
      risk: "low",
      warnings,
      requiresApproval: false,
    };
  },
  execute(ctx, input) {
    const env = requireEnvironment(ctx, input.environmentId);
    env.policies.budgetUsdMonthly = input.budgetUsdMonthly ?? undefined;
    save();
    return {
      ok: true,
      summary:
        input.budgetUsdMonthly === null
          ? `Plan spend alert removed from "${env.name}".`
          : `Monthly plan alert for "${env.name}" set to ${fmtUsd(input.budgetUsdMonthly)}.`,
      data: { environmentId: env.id, budgetUsdMonthly: env.policies.budgetUsdMonthly ?? null },
    };
  },
});

/* ------------------------------- env.update ------------------------------- */

const UpdateEnv = z.object({
  environmentId: z.string().optional(),
  name: z.string().min(1).optional(),
  region: z.string().optional(),
});
type UpdateEnv = z.infer<typeof UpdateEnv>;

/**
 * One reading of a rename/region change, shared by plan and execute so the
 * refusal a plan shows is character-for-character the one execute would give.
 */
async function envUpdate(ctx: ActionContext, input: UpdateEnv) {
  const env = requireEnvironment(ctx, input.environmentId);
  const project = requireProject(ctx, env.projectId);
  const name = input.name?.trim();
  const region = input.region?.trim();
  const adapter = providerRegistry().get(q.connection(env.connectionId)?.provider ?? "sandbox");

  const details: string[] = [];
  const warnings: string[] = [];
  let blocked: string | undefined;

  const busy = await environmentBusy(ctx, env.id);
  if (busy)
    blocked = busy.status === "authority_unavailable"
      ? activityUnavailableMessage
      : `A deployment is ${busy.status} on ${env.name} right now. Wait for it to finish, or cancel it on the Deploys page, then try again.`;

  if (name && name !== env.name) {
    if (!blocked && q.environmentsOf(project.id).some((e) => e.id !== env.id && e.name === name))
      blocked = `${project.name} already has an environment called "${name}". Pick another name.`;
    const nextDomain = baseDomainFor(project, name, env.class);
    details.push(`Renames "${env.name}" to "${name}".`);
    if (nextDomain === env.baseDomain) {
      details.push(
        `Managed routes keep answering on ${env.baseDomain} — production hostnames follow the project slug, not the environment name.`
      );
    } else {
      details.push(
        `Managed routes move from ${env.baseDomain} to ${nextDomain} — at the next deploy, not now.`
      );
      if (env.deployedRevisionId)
        warnings.push(
          `${env.name} is running ${liveRevision(env)} and still answers on ${env.baseDomain}. The new hostnames exist only after you deploy again.`
        );
    }
  }

  if (region && region !== env.region) {
    if (!blocked && adapter?.regions.length && !adapter.regions.some((r) => r.id === region))
      blocked = `${adapter.displayName} has no region "${region}". Pick one of: ${adapter.regions.map((r) => r.id).join(", ")}.`;
    details.push(`Changes the region from ${env.region} to ${region}.`);
    warnings.push(
      `Changing the region moves nothing that is already running. ${
        env.deployedRevisionId
          ? `${liveRevision(env)} stays where it was deployed until the next deploy.`
          : "It applies from the next deploy."
      }`
    );
  }

  if (details.length === 0)
    details.push("Nothing changes — the name and region sent are the ones already set.");
  return { env, project, name, region, details, warnings, blocked };
}

defineAction<UpdateEnv>({
  id: "env.update",
  title: "Rename environment",
  category: "environment",
  risk: "medium",
  requiredRole: "admin",
  mutates: true,
  input: UpdateEnv,
  async plan(ctx, input) {
    const { env, details, warnings, blocked } = await envUpdate(ctx, input);
    return {
      summary: `Update the "${env.name}" environment.`,
      details,
      costDeltaUsd: 0,
      risk: "medium",
      warnings,
      requiresApproval: false,
      blocked,
    };
  },
  async execute(ctx, input) {
    const { env, project, name, region, blocked } = await envUpdate(ctx, input);
    if (blocked) return { ok: false, summary: `"${env.name}" was not changed.`, error: blocked };
    const was = env.name;
    if (name && name !== env.name) {
      env.name = name;
      env.baseDomain = baseDomainFor(project, name, env.class);
    }
    if (region) env.region = region;
    save();
    return {
      ok: true,
      summary:
        name && name !== was
          ? `Renamed "${was}" to "${env.name}". Managed routes use ${env.baseDomain} from the next deploy.`
          : `Updated "${env.name}" — region ${env.region}, from the next deploy.`,
      data: { environmentId: env.id, name: env.name, region: env.region, baseDomain: env.baseDomain },
    };
  },
});

/* -------------------------------- env.clone ------------------------------- */

const CloneEnv = z.object({
  environmentId: z.string().optional(),
  name: z.string().min(1),
});
type CloneEnv = z.infer<typeof CloneEnv>;

function envClone(ctx: ActionContext, input: CloneEnv) {
  const src = requireEnvironment(ctx, input.environmentId);
  const project = requireProject(ctx, src.projectId);
  const name = slugify(input.name.trim(), src.class);
  const connection = q.connection(src.connectionId);

  let blocked: string | undefined;
  if (q.environmentsOf(project.id).some((e) => e.name === name))
    blocked = `${project.name} already has an environment called "${name}". Pick another name.`;
  else if (!connection)
    blocked = `${src.name} points at connection "${src.connectionId}", which no longer exists. Point it at another connection first, then clone it.`;

  const env: Environment = {
    id: id(),
    projectId: project.id,
    name,
    class: src.class,
    connectionId: src.connectionId,
    region: src.region,
    policies: { ...src.policies },
    baseDomain: baseDomainFor(project, name, src.class),
    createdAt: new Date().toISOString(),
  };
  return { src, project, env, connection, blocked };
}

defineAction<CloneEnv>({
  id: "env.clone",
  title: "Clone environment",
  category: "environment",
  risk: "low",
  requiredRole: "editor",
  mutates: true,
  input: CloneEnv,
  plan(ctx, input) {
    const { src, project, env, connection, blocked } = envClone(ctx, input);
    return {
      summary: `Clone "${src.name}" into a new environment called "${env.name}".`,
      details: [
        `Copies ${src.name}: class, connection, region, budget and deploy policy — nothing else.`,
        ...(connection ? envPlanDetails(project, env, connection) : []),
        `Nothing is deployed to it. ${src.name} is running ${liveRevision(src) ?? "nothing"}; the clone stays empty until you deploy to it.`,
      ],
      costDeltaUsd: 0,
      risk: "low",
      warnings:
        src.class === "production"
          ? [
              "The clone is a production environment: production defaults, production ring, real deploys. Create a staging environment instead if this is a rehearsal.",
            ]
          : [],
      requiresApproval: false,
      blocked,
    };
  },
  execute(ctx, input) {
    const { src, env, blocked } = envClone(ctx, input);
    if (blocked) return { ok: false, summary: "Nothing was cloned.", error: blocked };
    db().environments.push(env);
    save();
    return {
      ok: true,
      summary: `Cloned ${src.name} into "${env.name}" (${env.class}). Nothing is deployed to it yet.`,
      data: { environmentId: env.id, name: env.name, baseDomain: env.baseDomain },
    };
  },
});

/* --------------------------- env.setConnection ---------------------------- */

const SetConnection = z.object({
  environmentId: z.string().optional(),
  connectionId: z.string().min(1),
  reviewTargetChange: z.literal(true).optional(),
  expectedTargetChangeToken: z.string().regex(/^[a-f0-9]{64}$/).optional(),
});
type SetConnection = z.infer<typeof SetConnection>;
const TARGET_CHANGED = "This target review changed. Choose an available account and review again.";

function observeTargetChange(ctx:ActionContext, input:SetConnection) {
  const env=requireEnvironment(ctx,input.environmentId);
  const project=requireProject(ctx,env.projectId);
  const all=db().connections.filter(c=>c.workspaceId===ctx.workspaceId);
  const unique=(id:string)=>{const match=all.filter(c=>c.id===id);return match.length===1 ? match[0] : undefined;};
  const current=unique(env.connectionId), next=unique(input.connectionId);
  const generation=env.connectionGeneration??0;
  const realAws=awsPrivateBetaEnabled() && next?.provider==="aws";
  const adapter=next && providerRegistry().get(next.provider);
  const members=db().members.filter(x=>x.workspaceId===ctx.workspaceId && x.id===ctx.actor.id);
  const liveRole=members.length===1 ? members[0].role : undefined;
  let blocked:string|undefined;
  if ((ctx.environmentId && ctx.environmentId!==env.id) || (ctx.projectId && requireProject(ctx).id!==project.id))
    blocked="The selected project or environment changed. Reopen the intended environment.";
  else if (!Number.isSafeInteger(generation) || generation<0 || generation>=Number.MAX_SAFE_INTEGER) blocked="The saved target history cannot be verified. Contact a workspace admin.";
  else if (!next) blocked="That connection is not in this workspace or is ambiguous. Choose another saved account.";
  else if (next.id===env.connectionId) blocked="This environment already has that account saved as its hosting connection.";
  else if (realAws && (ctx.actor.type!=="user" || ctx.integration || liveRole!=="admin")) blocked="A current workspace admin must choose a customer AWS account.";
  else if (providerOperationBlock(next.provider)) blocked=providerOperationBlock(next.provider);
  else if (next.revokedAt || next.status!=="healthy" || adapter?.availability!=="available")
    blocked=realAws ? AWS_ASSIGNMENT_BLOCK : "That connection is unavailable. Choose another available target or check Workspace accounts.";
  else if (all.some(c=>c.id!==next.id && indistinguishableTarget(c,next))) blocked="These accounts have the same displayed name and region. Give them distinct labels in Workspace accounts before choosing.";
  const currentDisplay=current ? targetDisplay(current) : undefined;
  const proposed=next ? targetDisplay(next) : undefined;
  const copy=environmentTargetChangeCopy({envName:env.name,currentLabel:currentDisplay?.label,currentRegion:currentDisplay?.region,
    nextLabel:proposed?.label??"Selected connection",nextRegion:proposed?.region,envRegion:env.region,hasRecordedRevision:!!env.deployedRevisionId});
  const identity=(c:CloudConnection|undefined)=>c ? [c.id,c.workspaceId,c.provider,c.label,c.region,c.status,c.revokedAt,c.platformConnectionId,c.createdAt,c.lastCheckedAt] : null;
  const state=JSON.stringify([2,ctx.workspaceId,ctx.actor.type,ctx.actor.id,liveRole,project.id,env.id,env.name,env.connectionId,
    env.region,env.managementMode,env.deployedRevisionId,env.activeDeploymentId,generation,identity(current),identity(next),realAws,adapter?.availability]);
  return {env,next,currentDisplay,proposed,copy,realAws,blocked,state};
}

/** The admission checks only read existing records. No provider operation is necessary to change a saved pointer.
 * Re-check mutable product scope after asynchronous activity/control-plane evidence before writing synchronously. */
async function withTargetChange<T>(ctx:ActionContext,input:SetConnection,apply:boolean,done:(observed:ReturnType<typeof observeTargetChange>,blocked:string|undefined, token:string)=>T) {
  const initial=observeTargetChange(ctx,input);
  if(initial.blocked || !initial.next) return done(initial,initial.blocked??TARGET_CHANGED,"");
  const [busy,evidence]=await Promise.all([environmentBusy(ctx,initial.env.id),initial.realAws ? readAwsPlacementEvidence(ctx.workspaceId,initial.next) : Promise.resolve(undefined)]);
  const state=observeTargetChange(ctx,input);
  const token=createHash("sha256").update(JSON.stringify([state.state,evidence])).digest("hex");
  const blocked=state.blocked ?? (state.state!==initial.state ? TARGET_CHANGED :
    busy ? (busy.status==="authority_unavailable" ? activityUnavailableMessage : "A deployment is active. Wait for it to finish or cancel it on the Deploys page before changing the target.") :
    state.realAws && !evidence ? AWS_ASSIGNMENT_BLOCK :
    apply && (state.realAws || input.reviewTargetChange || input.expectedTargetChangeToken!==undefined) && input.expectedTargetChangeToken!==token ? TARGET_CHANGED : undefined);
  return done(state,blocked,token);
}

defineAction<SetConnection>({
  id:"env.setConnection",title:"Change the next deployment target",category:"environment",risk:"medium",requiredRole:"admin",mutates:true,input:SetConnection,
  plan(ctx,input) {
    return withTargetChange(ctx,input,false,(s,blocked,token)=>({
      summary:blocked ? "The target cannot be changed." : s.copy.summary,details:blocked ? [] : s.copy.details,warnings:[],risk:"medium" as const,costDeltaUsd:0,requiresApproval:false,blocked,
      ...(!blocked && s.proposed ? {reviewedTargetChange:{token,...(s.currentDisplay?{current:s.currentDisplay}:{}),proposed:s.proposed}} : {}),
    }));
  },
  execute(ctx,input) {
    return withTargetChange(ctx,input,true,(s,blocked)=>{
      if(blocked || !s.next) return {ok:false,summary:"The saved target was not changed.",error:blocked??TARGET_CHANGED};
      s.env.connectionId=s.next.id;
      s.env.connectionGeneration=(s.env.connectionGeneration??0)+1;
      save();
      return {ok:true,summary:s.copy.receipt,data:{environmentId:s.env.id,connectionId:s.next.id}};
    });
  },
});

/* ------------------------------- env.delete ------------------------------- */

const DeleteEnv = z.object({ environmentId: z.string().optional() });
type DeleteEnv = z.infer<typeof DeleteEnv>;

async function envDelete(ctx: ActionContext, input: DeleteEnv) {
  const env = requireEnvironment(ctx, input.environmentId);
  const project = requireProject(ctx, env.projectId);
  const siblings = q.environmentsOf(project.id).filter((e) => e.id !== env.id);
  const deployments = q.deploymentsOf(env.id);
  const live = liveRevision(env);
  const nonLocal = !recordRemovalReview(project, [env]).environments[env.id];
  const busy = nonLocal ? undefined : await environmentBusy(ctx, env.id);

  let blocked: string | undefined;
  if (nonLocal) blocked = RETAIN_CLOUD_RECORDS;
  else if (busy)
    blocked = busy.status === "authority_unavailable"
      ? activityUnavailableMessage
      : `A deployment is ${busy.status} on ${env.name}. Wait for it to finish, or cancel it on the Deploys page, then delete the environment.`;
  else blocked = await recordRemovalBlock(project, [env], env.id);
  if (!blocked && siblings.length === 0)
    blocked = `${env.name} is the only environment in ${project.name}, and every project screen needs one. Create another environment first, or delete the whole project in Settings → Danger zone.`;

  const details = [
    `Removes the environment record, its budget and its deploy policy from ${project.name}.`,
    `${deployments.length} deployment record(s) go with it. The revision history stays — revisions belong to the project, not to one environment.`,
    "Nothing in your cloud or in the sandbox is torn down: this deletes Zenith's records, not running infrastructure.",
    siblings.length
      ? `${siblings.length} other environment(s) are untouched: ${siblings.map((e) => e.name).join(", ")}.`
      : "",
  ].filter(Boolean);

  const warnings = live
    ? [
        `${env.name} is running ${live}. Deleting the environment does not stop it — Zenith simply stops watching it. Tear it down first if you want it gone.`,
      ]
    : [];

  return { env, project, deployments, live, details, warnings, blocked };
}

defineAction<DeleteEnv>({
  id: "env.delete",
  title: "Delete environment",
  category: "environment",
  risk: "high",
  requiredRole: "admin",
  mutates: true,
  input: DeleteEnv,
  async plan(ctx, input) {
    const { env, live, details, warnings, blocked } = await envDelete(ctx, input);
    return {
      summary: `Delete the "${env.name}" environment.`,
      details,
      costDeltaUsd: 0,
      risk: live || env.class === "production" ? "high" : "medium",
      warnings,
      requiresApproval: false,
      blocked,
    };
  },
  async execute(ctx, input) {
    const { env, project, deployments, blocked } = await envDelete(ctx, input);
    if (blocked) return { ok: false, summary: `"${env.name}" was not deleted.`, error: blocked };
    const d = db();
    d.environments = d.environments.filter((e) => e.id !== env.id);
    d.deployments = d.deployments.filter((dep) => dep.environmentId !== env.id);
    save();
    return {
      ok: true,
      summary: `Deleted "${env.name}" from ${project.name}, with ${deployments.length} deployment record(s). Nothing running was torn down.`,
      data: { environmentId: env.id, name: env.name, deploymentsRemoved: deployments.length },
    };
  },
});
