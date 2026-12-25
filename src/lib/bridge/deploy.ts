/**
 * Real-provider routing and proposals. Only linked, verified connections on a
 * ready execution plane use workflows. Payloads carry ids, never manifests or
 * grants. Legacy Preview connections stay probe-free. No live AWS validation
 * has been performed by this bridge; readiness is prerequisite evidence only.
 */
import type { ActionContext, ActionPlan, ActionResult } from "@/lib/actions/core";
import { principalFromAction } from "@/lib/capabilities/action-bridge";
import { isBrokerError } from "@/lib/capabilities/errors";
import type { OperationView } from "@/lib/capabilities/types";
import { db, flushPendingAsync, isPostgres, q, save } from "@/lib/db/store";
import { id, type Changeset, type CloudConnection, type Deployment, type Environment, type Revision } from "@/lib/domain/types";
import { bridgeDeps } from "@/lib/bridge/deps";
import { isRealProvider, type ExecutionReadiness, type RealProvider } from "@/lib/bridge/readiness";
import { plannedWorkflowSteps } from "@/lib/bridge/steps";
import { failDeployment, noteUnconfirmedDeployment, setProjectedStatus } from "@/lib/bridge/projection";
import { privateWorkflowBlock } from "@/lib/bridge/guided-beta-admission";
import { beginWorkflow, bridgeFailure, deploymentData } from "@/lib/bridge/lifecycle";

export type ExecutionRoute =
  | { kind: "engine" }
  | { kind: "unlinked" }
  | { kind: "not_ready"; readiness: ExecutionReadiness }
  /** `detail`: what the stored checks say, in words for the person */
  | { kind: "unverified"; detail?: string }
  | { kind: "workflow"; provider: RealProvider; readiness: ExecutionReadiness; connection: CloudConnection };

export async function executionRoute(env: Environment): Promise<ExecutionRoute> {
  const conn = q.connection(env.connectionId);
  const provider = conn?.provider ?? "sandbox";
  if (!isRealProvider(provider)) return { kind: "engine" };
  const workspaceId = q.project(env.projectId)?.workspaceId;
  if (!conn?.platformConnectionId || conn.workspaceId !== workspaceId) return { kind: "unlinked" };
  const deps = bridgeDeps();
  let readiness: ExecutionReadiness;
  try {
    readiness = await deps.readiness(provider);
  } catch {
    readiness = { provider, ready: false, checkedAt: new Date().toISOString(), checks: [{ id: "readiness", ok: false, detail: "Readiness could not be checked.", fix: "Restore the execution-plane readiness service and run the plan again." }] };
  }
  if (!readiness.ready) return { kind: "not_ready", readiness };
  try {
    const platform = await deps.platformConnection(conn.workspaceId, conn.platformConnectionId);
    if (platform?.status !== "verified") return { kind: "unverified" };
    if (provider === "aws") {
      const allowed = await deps.awsReadiness({ workspaceId: conn.workspaceId, connectionId: conn.platformConnectionId, environmentId: env.id });
      if (!allowed.ok) return { kind: "unverified", detail: allowed.message };
    }
  } catch {
    return { kind: "unverified" };
  }
  return { kind: "workflow", provider, readiness, connection: conn };
}

export const viaAction = (ctx: ActionContext): "ui" | "navigator" | "mcp" => ctx.integration ? "mcp" : ctx.actor.type === "navigator" ? "navigator" : "ui";
const scopeFor = (ctx: ActionContext, env: Environment) => ({ workspaceId: ctx.workspaceId, projectId: env.projectId, environmentId: env.id });

/** Dry-run broker verdict: no proposal, revision, deployment or audit write. */
export async function addWorkflowCheck(ctx: ActionContext, env: Environment, plan: ActionPlan, capability: "deployment.deploy" | "deployment.rollback" = "deployment.deploy"): Promise<ActionPlan> {
  try {
    const broker = await bridgeDeps().broker();
    const { decision } = await broker.check({ capability, scope: scopeFor(ctx, env), input: {} }, principalFromAction(ctx), { via: viaAction(ctx) });
    const reasons = decision.reasons.map((r) => r.message).join(" ");
    plan.details.push(`Platform policy: ${decision.outcome}. ${reasons}`);
    if (decision.approval) plan.details.push(`Platform approval requires ${decision.approval.count} distinct ${decision.approval.minRole}(s); requester separation: ${decision.approval.separationOfDuties ? "required" : "not required"}.`);
    if (decision.outcome === "deny") plan.blocked = [plan.blocked, reasons || "Platform policy denies this deployment."].filter(Boolean).join(" ");
    if (decision.outcome === "require_approval") plan.requiresApproval = true;
  } catch (error) {
    const failure = bridgeFailure(error);
    plan.blocked = [plan.blocked, failure.error].filter(Boolean).join(" ");
    plan.details.push(failure.error!);
  }
  return plan;
}

interface StartInput {
  ctx: ActionContext;
  env: Environment;
  revision: Revision;
  changeset: Changeset;
  changeSummary: string;
}

async function proposeDeployment(input: StartInput, capability: "deployment.deploy" | "deployment.rollback"): Promise<ActionResult> {
  const { ctx, env, revision, changeset, changeSummary } = input;
  const hold = privateWorkflowBlock();
  if (hold) return { ok: false, summary: "Deployment was not proposed.", error: hold };
  const deploymentId = id();
  // The record comes first. If this process stops after the proposal, the record is
  // there to find the operation by; the other way round, an operation nobody shows
  // would stay approved. `repairUnboundDeployments` finishes an interrupted one.
  const d: Deployment = {
    id: deploymentId, projectId: env.projectId, environmentId: env.id, revisionId: revision.id,
    previousRevisionId: env.deployedRevisionId, executor: "workflow",
    status: "planning", steps: plannedWorkflowSteps(), outputs: [], changeSummary,
    estCostDeltaUsd: changeset.totalCostDeltaUsd, actor: ctx.actor, createdAt: new Date().toISOString(),
  };
  db().deployments.push(d);
  save(env.projectId);
  try {
    if (isPostgres()) await flushPendingAsync();
    const broker = await bridgeDeps().broker();
    const result = await broker.propose({
      capability, scope: scopeFor(ctx, env), input: { revisionId: revision.id, deploymentId },
      idempotencyKey: `bridge-deploy-${deploymentId}`,
    }, principalFromAction(ctx), { via: viaAction(ctx), cost: { deltaUsdMonthly: changeset.totalCostDeltaUsd, projectedUsdMonthly: changeset.projectedMonthlyUsd } });
    return await bindProposal(ctx, d, env, revision.number, result.operation, result.decision.reasons.map((r) => r.message).join(" "));
  } catch (error) {
    if (d.operationId) return bridgeFailure(error);
    if (isBrokerError(error) && error.code !== "platform_store_unavailable" && error.code !== "internal") {
      // A definite refusal: no operation exists, so there is no deployment either.
      db().deployments = db().deployments.filter((x) => x.id !== d.id);
      save(env.projectId);
      return bridgeFailure(error);
    }
    const failure = bridgeFailure(error);
    noteUnconfirmedDeployment(d, "The platform did not confirm this deployment. It is checked again automatically; do not start another one yet.");
    return failure;
  }
}

/** Give the record its operation and take the step that operation allows. */
async function bindProposal(ctx: ActionContext, d: Deployment, env: Environment, revisionNumber: number, operation: OperationView, reasons = ""): Promise<ActionResult> {
  d.operationId = operation.id;
  delete d.error;
  setProjectedStatus(d, "planning");
  if (operation.status === "denied") {
    const error = reasons || "Platform policy denied this deployment.";
    failDeployment(d, error);
    return { ok: false, summary: "Platform policy refused the deployment.", error, data: deploymentData(d, operation) };
  }
  if (operation.status === "awaiting_approval" || env.policies.approvalRequired) {
    setProjectedStatus(d, "awaiting_approval");
    return { ok: true, summary: `Revision ${revisionNumber} is waiting for approval on ${env.name}.`, data: deploymentData(d, operation) };
  }
  return beginWorkflow(ctx, d);
}

/** Far longer than a proposal takes, so a request that is still running is never repaired under itself. */
const UNBOUND_AFTER_MS = 10 * 60_000;
/** Reads the operation proposed for a deployment, oldest first. */
export type FindDeploymentOperation = (workspaceId: string, deploymentId: string) => Promise<string | undefined>;
const findDeploymentOperation: FindDeploymentOperation = async (workspaceId, deploymentId) => {
  const { platformDb } = await import("@/lib/controlplane/db");
  const rows = await (await platformDb()).query<{ id: string }>(
    `select id from platform.operations where workspace_id = $1 and capability in ('deployment.deploy', 'deployment.rollback')
       and proposal->'input'->>'deploymentId' = $2 order by created_at, id limit 1`, [workspaceId, deploymentId]);
  return rows[0]?.id;
};

/**
 * Finish deployments whose process stopped between the record and its operation.
 * With an operation, bind it and continue; without one, nothing was ever proposed,
 * so end the record. Runs inside a store scope. Returns how many were repaired.
 */
export async function repairUnboundDeployments(find: FindDeploymentOperation = findDeploymentOperation, now = Date.now()): Promise<number> {
  let repaired = 0;
  for (const d of db().deployments.filter((x) => needsBindingRepair(x, now))) {
    const env = q.environment(d.environmentId), workspaceId = q.project(d.projectId)?.workspaceId;
    if (!env || !workspaceId) continue;
    const operationId = await find(workspaceId, d.id);
    if (!operationId) {
      failDeployment(d, "This deployment was interrupted before it was proposed. Nothing was started; deploy again.");
      repaired++;
      continue;
    }
    const ctx: ActionContext = { workspaceId, projectId: d.projectId, environmentId: d.environmentId, actor: d.actor };
    const { operation } = await (await bridgeDeps().broker()).getOperationDetail({ workspaceId, operationId, principal: principalFromAction(ctx) });
    await bindProposal(ctx, d, env, q.revision(d.revisionId)?.number ?? 0, operation);
    repaired++;
  }
  return repaired;
}
/** A workflow deployment that never learned its operation, and is too old for its request to be still running. */
export const needsBindingRepair = (d: Deployment, now = Date.now()): boolean =>
  d.executor === "workflow" && d.status === "planning" && !d.operationId && !d.guidedReviewHeld && now - Date.parse(d.createdAt) >= UNBOUND_AFTER_MS;

export const startWorkflowDeployment = (input: StartInput): Promise<ActionResult> => proposeDeployment(input, "deployment.deploy");
export const startWorkflowRollback = (input: Omit<StartInput, "changeSummary">): Promise<ActionResult> => proposeDeployment({ ...input, changeSummary: `Roll back to r${input.revision.number}` }, "deployment.rollback");
