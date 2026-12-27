/**
 * Workflow lifecycle controls. Broker grants are discarded, never projected.
 * Claim holder/TTL match ws-act (workflow:<operationId>, five minutes).
 * Temporal start is idempotent by operation id. A start timeout is uncertain,
 * not proof that nothing ran. The DB operation is authoritative for signals.
 */
import type { ActionContext, ActionPlan, ActionResult } from "@/lib/actions/core";
import { principalFromAction } from "@/lib/capabilities/action-bridge";
import { isBrokerError } from "@/lib/capabilities/errors";
import type { OperationView } from "@/lib/capabilities/types";
import { approvalRoundOf } from "@/lib/controlplane/db/repos/operation-review";
import type { Principal } from "@/lib/controlplane/types";
import { CloudDispatchHeldError, type DeploymentReservation } from "@/lib/beta/profile";
import { db, isPostgres, q, revisionManifestAsync, save } from "@/lib/db/store";
import type { Deployment } from "@/lib/domain/types";
import { isBackpressureError } from "@/lib/ops/errors";
import { InvalidWorkflowInputError } from "@/lib/workflows/client";
import { betaCeilingBlock } from "@/lib/env-lifetime/ceilings";
import { githubDeployBlock } from "@/lib/sources/github/deploy-gate";
import { privateWorkflowBlock } from "@/lib/bridge/guided-beta-admission";
import { bridgeDeps } from "@/lib/bridge/deps";
import { failDeployment, finishUnstartedDeployment, noteUnconfirmedDeployment, setProjectedStatus } from "@/lib/bridge/projection";

export function bridgeFailure(error: unknown): ActionResult {
  if (error instanceof CloudDispatchHeldError) return { ok: false, summary: "Workflow was not started.", error: error.message };
  return { ok: false, summary: "The platform operation could not proceed.", error: isBrokerError(error) ? `${error.message}${error.fix ? ` Fix: ${error.fix}` : ""}` : "The platform service is unavailable. Restore it and retry from the web app." };
}

export function deploymentData(d: Deployment, op?: OperationView) {
  return {
    deploymentId: d.id, operationId: d.operationId, revisionId: d.revisionId, status: d.status,
    ...(op ? { proposalDigest: op.proposalDigest, operationStatus: op.status } : {}),
    approval: `/api/platform/v1/operations/${d.operationId}`,
  };
}

async function detailFor(ctx: ActionContext, d: Deployment) {
  const broker = await bridgeDeps().broker();
  const detail = await broker.getOperationDetail({ workspaceId: ctx.workspaceId, operationId: d.operationId!, principal: principalFromAction(ctx) });
  const op = detail.operation;
  const input = op.proposal.input as { revisionId?: unknown; deploymentId?: unknown } | null;
  if (op.projectId !== d.projectId || op.environmentId !== d.environmentId || input?.deploymentId !== d.id || input?.revisionId !== d.revisionId) throw new Error("Deployment operation mismatch.");
  return { broker, op };
}

const heldReviewMessage = "This reviewed deployment is held in the product store. No platform workflow has been released.";
function heldReviewRefusal(d: Deployment): ActionResult {
  return { ok: false, summary: "Deployment not dispatched.", error: heldReviewMessage,
    data: { deploymentId: d.id, revisionId: d.revisionId, status: "held" } };
}

/** The reservation behind a held deployment. Only the shared store has one; anything else held stays refused. */
async function heldReservation(ctx: { workspaceId: string }, d: Deployment) {
  if (!d.guidedReviewHeld || !isPostgres()) return undefined;
  return (await import("@/lib/db/pg/reviewed-deployment")).reviewedReservation(ctx.workspaceId, d.id);
}
const reservedData = (d: Deployment, status: string, operationId = d.operationId) => ({
  deploymentId: d.id, revisionId: d.revisionId, status, ...(operationId ? { operationId, approval: `/api/platform/v1/operations/${operationId}` } : {}),
});

/** Record the approval on the reservation, then let its one consumer start it. */
async function approveReservation(ctx: ActionContext, d: Deployment): Promise<ActionResult> {
  const [{ controlReviewedDeployment, reviewedReservation }, { runReviewedDispatch }] = await Promise.all([import("@/lib/db/pg/reviewed-deployment"), import("@/lib/bridge/reviewed-dispatch")]);
  const refused = (error: string): ActionResult => ({ ok: false, summary: "Approval refused.", error, data: reservedData(d, "held") });
  const verdict = await controlReviewedDeployment({ workspaceId: ctx.workspaceId, deploymentId: d.id, actorId: ctx.actor.id }, { command: "approve" });
  if (verdict.outcome === "separation_required") return refused("You started this production deployment, so another admin has to approve it.");
  if (verdict.outcome === "finished") return refused("This deployment has already ended. Reload to see its result.");
  if (verdict.outcome !== "approved" && verdict.outcome !== "started") return refused("Only a workspace admin can approve this deployment.");
  // The approval is already durable: if this pass stops, the scheduled one starts it.
  await runReviewedDispatch({ deploymentId: d.id }).catch(() => undefined);
  const now = await reviewedReservation(ctx.workspaceId, d.id);
  return { ok: true, summary: now?.state === "dispatched" ? "Approved. The deployment is starting." : "Approval recorded. The deployment starts as soon as it can.",
    data: reservedData(d, now?.state ?? "held", now?.operationId ?? undefined) };
}

/**
 * How a start records what happened. An ordinary deployment is projected through
 * the product store here. A reserved one (`reviewed-dispatch.ts`) supplies its own:
 * its record moves only through the fenced reservation, together with the receipt.
 */
export interface StartRecord {
  readonly reservation?: DeploymentReservation;
  /** The consumer's fence in the platform store. The ledger claims the operation only while it is the newest one. */
  readonly guard?: { scope: string; fenceToken: number };
  /** The latest teardown the review knew of (null: none). The ledger refuses the claim once another one was approved or began. */
  readonly lastTeardown?: string | null;
  /** The last durable check, after admission and before the claim. A returned reason refuses the start; nothing was claimed. */
  authorize?(): Promise<string | undefined>;
  /** Why the start was refused before the claim: `size_limits`, `environment_teardown`, or the code of the platform's refusal. */
  refused?(code: string): void;
  started(d: Deployment): void;
  unconfirmed(d: Deployment, message: string): void;
  failed(d: Deployment, message: string): void;
}
const productRecord: StartRecord = {
  // A fast worker may have already projected progress: do not overwrite it.
  started: (d) => { d.workflowStartedAt = new Date().toISOString(); save(d.projectId); },
  unconfirmed: noteUnconfirmedDeployment,
  failed: failDeployment,
};

/** Start a reserved deployment. The caller holds its claim, so this neither shares nor repeats a start. */
export const beginReservedWorkflow = (ctx: ActionContext, d: Deployment, record: StartRecord & { reservation: DeploymentReservation }): Promise<ActionResult> => start(ctx, d, record);

// Same-process duplicate controls share one start. Broker claim CAS is the
// cross-process fence; another process's already_claimed never starts a workflow.
type G = typeof globalThis & { __zenithBridgeStarts?: Map<string, Promise<ActionResult>> };
export function beginWorkflow(ctx: ActionContext, d: Deployment): Promise<ActionResult> {
  if (d.guidedReviewHeld) return Promise.resolve(heldReviewRefusal(d));
  const starts = (globalThis as G).__zenithBridgeStarts ??= new Map();
  const key = `${ctx.workspaceId}:${d.operationId}`;
  const existing = starts.get(key);
  if (existing) return existing;
  const run = start(ctx, d).finally(() => { if (starts.get(key) === run) starts.delete(key); });
  starts.set(key, run);
  return run;
}

async function start(ctx: ActionContext, d: Deployment, record: StartRecord = productRecord): Promise<ActionResult> {
  const deps = bridgeDeps();
  let claimed = false;
  let startAttempted = false;
  let authorityRead = false;
  let broker: Awaited<ReturnType<typeof deps.broker>> | undefined;
  let op: OperationView | undefined;
  const unconfirmed = (message: string): ActionResult => {
    // A worker may have completed while the start response or settlement was lost.
    // Its projection and the operation ledger take precedence over this caller.
    const confirmedStatus = op && ["succeeded", "failed", "cancelled", "denied", "rejected", "expired"].includes(op.status) ? op.status : undefined;
    if (!confirmedStatus) {
      try { record.unconfirmed(d, message); } catch { /* Inspection remains required even if the projection cannot be saved. */ }
    }
    return { ok: false, summary: confirmedStatus ? "The platform operation has a recorded outcome." : "Workflow startup could not be confirmed.", error: confirmedStatus ? `The platform operation is ${confirmedStatus}; its recorded outcome was preserved. Inspect the platform operation for the result.` : message, data: deploymentData(d, op) };
  };
  const refreshOperation = async (): Promise<boolean> => {
    try { ({ op } = await detailFor(ctx, d)); return true; }
    catch { op = undefined; return false; }
  };
  try {
    ({ broker, op } = await detailFor(ctx, d));
    authorityRead = true;
    if (op.status === "uncertain") return unconfirmed("The platform operation is uncertain. Inspect it before retrying or proposing another change; no new workflow start was attempted.");
    if (d.workflowStartedAt) return { ok: true, summary: "Deployment workflow was already started.", data: deploymentData(d, op) };
    if (!["approved", "queued"].includes(op.status)) return { ok: false, summary: "Workflow startup refused.", error: `The platform operation is ${op.status}; no new workflow start was attempted. Inspect the platform operation.`, data: deploymentData(d, op) };
    const env = q.environment(d.environmentId);
    const hold = privateWorkflowBlock(record.reservation);
    if (hold) return { ok: false, summary: "Workflow was not started.", error: hold, data: deploymentData(d, op) };
    const manifest = await revisionManifestAsync(d.revisionId);
    if (!env || !manifest || !d.operationId) throw new Error("Missing deployment context.");
    const tooLarge = op.capability === "deployment.rollback" ? undefined : betaCeilingBlock(manifest);
    if (tooLarge) {
      record.refused?.("size_limits");
      return { ok: false, summary: "Workflow was not started.", error: tooLarge, data: deploymentData(d, op) };
    }
    // Repository access or a confirmation can be withdrawn while a deployment waits. The operation stays approved and is asked again later.
    const importRefusal = op.capability === "deployment.rollback" ? undefined : await githubDeployBlock({ workspaceId: ctx.workspaceId, projectId: d.projectId, manifest, deployedRevisionId: env.deployedRevisionId });
    if (importRefusal) return { ok: false, summary: "Workflow was not started.", error: importRefusal, data: { ...deploymentData(d, op), waitReason: "import_review" } };
    const input = {
      operationId: d.operationId, workspaceId: ctx.workspaceId, projectId: d.projectId,
      environmentId: d.environmentId, revisionId: d.revisionId, deploymentId: d.id,
      connectionId: env.connectionId, preApproved: true,
      build: manifest.services.some((s) => s.ownership === "managed" && s.source.type === "git"),
    };
    // PROD-OPS-02: refuse BEFORE the claim, so a paused or over-quota dispatch changes nothing and stays retryable.
    await (await import("@/lib/ops/admission")).assertDispatchAdmitted({ workspaceId: ctx.workspaceId, kind: "deploy", operationId: d.operationId });
    const refusal = await record.authorize?.();
    if (refusal) return { ok: false, summary: "Workflow was not started.", error: refusal, data: deploymentData(d, op) };
    // Never return, log or save the compact grant.
    await broker.beginExecution({ workspaceId: ctx.workspaceId, operationId: d.operationId, holder: `workflow:${d.operationId}`, audience: "worker", leaseMs: 5 * 60_000, ...(record.guard ? { guard: record.guard } : {}),
      ...(record.lastTeardown !== undefined ? { lastTeardown: record.lastTeardown } : {}) });
    claimed = true;
    startAttempted = true;
    await (record.reservation ? deps.workflows.startDeploy(input, record.reservation) : deps.workflows.startDeploy(input));
    record.started(d);
    return { ok: true, summary: "Deployment workflow started; the worker will project progress here.", data: deploymentData(d) };
  } catch (error) {
    if (authorityRead && !claimed && (isBrokerError(error) || isBackpressureError(error))) record.refused?.(isBrokerError(error) && error.details?.reason === "environment_teardown" ? "environment_teardown" : error.code);
    // A failed initial authority read cannot prove that an earlier start was
    // absent. Do not settle the operation or release its product writer here.
    if (authorityRead && !claimed && isBackpressureError(error)) {
      return { ok: false, summary: "Workflow start is deferred.", error: error.detail?.fix ? `${error.message} ${error.detail.fix} The operation stays approved and nothing was started.` : `${error.message} Retry in about ${error.retryAfterSec} seconds; the operation stays approved and nothing was started.`, data: deploymentData(d, op) };
    }
    if (!authorityRead) return unconfirmed("The platform operation could not be inspected. Its outcome is unconfirmed; restore access and inspect it before retrying or proposing another change. No new workflow start was attempted.");
    if (!startAttempted && isBrokerError(error) && error.code === "already_claimed") return bridgeFailure(error);
    // The actual client validates payloads before connecting or dispatching.
    // Other gateway errors, including non-timeout failures, prove no absence.
    const ambiguous = startAttempted && !(error instanceof InvalidWorkflowInputError || error instanceof CloudDispatchHeldError);
    const message = ambiguous
      ? "Workflow start could not be confirmed; it may already be running. Inspect the platform operation before retrying or proposing another change."
      : bridgeFailure(error).error!;
    let failedSettled = false;
    if (ambiguous && record.reservation) {
      // Someone follows a reserved start. `uncertain` is final in the ledger and would refuse the workflow that may already be
      // running, so the claim keeps its short lease: the durable relay reads the original start back while it stands, and the
      // reconciler marks the operation uncertain when it lapses.
      await refreshOperation();
      return unconfirmed(message);
    }
    if (claimed && broker) {
      try {
        if (ambiguous) op = await broker.markUncertain({ workspaceId: ctx.workspaceId, operationId: d.operationId!, reason: message });
        else {
          op = await broker.completeExecution({ workspaceId: ctx.workspaceId, operationId: d.operationId!, outcome: "failed", error: message });
          failedSettled = true;
        }
      } catch {
        // Do not hide a failed ledger settlement or claim certainty.
        await refreshOperation();
        return unconfirmed(`${message} Ledger settlement also failed; inspect the platform operation for its authoritative outcome.`);
      }
    }
    if (ambiguous) return unconfirmed(message);
    // A lost claim response or another executor's progress cannot be projected
    // as this caller's failure, even though this caller never reached Temporal.
    if (!failedSettled && broker && (!await refreshOperation() || (op && (["running", "uncertain", "succeeded", "failed", "cancelled"].includes(op.status) || approvalRoundOf(op) > 0)))) {
      return unconfirmed("Workflow startup was not attempted by this request, but the platform outcome cannot be settled here. Inspect the platform operation before retrying.");
    }
    record.failed(d, message);
    return { ok: false, summary: "Workflow startup could not proceed.", error: message, data: deploymentData(d, op) };
  }
}

const browserFix = "Workflow approval requires a browser session. Use the web app to review the platform operation; bearer tokens, integrations and Navigator cannot approve it.";
export async function workflowApprovalPlan(ctx: ActionContext, d: Deployment): Promise<ActionPlan> {
  const reservation = await heldReservation(ctx, d);
  if (d.guidedReviewHeld && !reservation) return { summary: "Deployment held.", details: [heldReviewMessage], costDeltaUsd: d.estCostDeltaUsd,
    risk: "high", warnings: [], blocked: heldReviewMessage, requiresApproval: false };
  const plan: ActionPlan = { summary: "Approve the platform operation and apply this deployment.", details: ["Approval is routed through the platform operation; approve starts a real change in the customer's cloud.", d.changeSummary], costDeltaUsd: d.estCostDeltaUsd, risk: "high", warnings: [], requiresApproval: false };
  if (ctx.actor.type !== "user" || ctx.integration || !(await bridgeDeps().browserSession(ctx))) plan.blocked = browserFix;
  let awaiting = d.status === "awaiting_approval" || (!!reservation && !reservation.endedAt && reservation.requiresApproval && !reservation.approvedBy);
  // A reservation can be approved before its platform operation exists.
  if (reservation && !reservation.operationId) plan.details.push("This deployment is reserved. Nothing has started.");
  else try {
    const { op } = await detailFor(ctx, d);
    plan.details.push(`Operation: ${op.id}. Proposal digest: ${op.proposalDigest}. Review: /api/platform/v1/operations/${op.id}`);
    if (approvalRoundOf(op) > 0 && op.status === "awaiting_approval") {
      awaiting = true;
      plan.details.push(`Review and approve the concrete plan at /platform/operations/${op.id}. Plan digest: ${op.planDigest ?? "unavailable"}.`);
    }
  } catch (error) { plan.blocked = bridgeFailure(error).error; }
  if (!awaiting) plan.blocked = `This deployment is ${d.status}; only a deployment awaiting approval can be approved.`;
  return plan;
}

export async function approveWorkflowDeployment(ctx: ActionContext, d: Deployment, reviewedPlanDigest?: string, reviewedSemanticsDigest?: string): Promise<ActionResult> {
  const reservation = await heldReservation(ctx, d);
  if (d.guidedReviewHeld && !reservation) return heldReviewRefusal(d);
  if (ctx.actor.type !== "user" || ctx.integration) return { ok: false, summary: "Approval refused.", error: browserFix };
  const session = await bridgeDeps().browserSession(ctx);
  if (!session) return { ok: false, summary: "Approval refused.", error: browserFix };
  try {
    if (reservation && !reservation.operationId) return await approveReservation(ctx, d);
    const { broker, op: initial } = await detailFor(ctx, d);
    let op = initial;
    if (op.status === "running" && d.workflowStartedAt) return { ok: true, summary: "Deployment is already underway.", data: deploymentData(d, op) };
    if (reservation) {
      if (op.status === "awaiting_approval") {
        const approved = await broker.approve({ workspaceId: ctx.workspaceId, operationId: op.id, proposalDigest: op.proposalDigest, approver: { kind: "user", id: ctx.actor.id, name: ctx.actor.name }, session });
        if (!approved.finalized) return { ok: true, summary: `Approval recorded (${approved.approvals.have}/${approved.approvals.need}); waiting for other approvers.`, data: deploymentData(d, approved.operation) };
      }
      return await approveReservation(ctx, d);
    }
    // The worker's recorded plan round proves an existing workflow gate even
    // when this caller never received its start acknowledgement.
    const planGate = approvalRoundOf(op) > 0 && ["awaiting_approval", "approved", "queued"].includes(op.status);
    // A start deferred before its claim (pause, quota, billing standing) leaves the projection at planning with the
    // operation still approved and no workflow: approving again must retry the start, as the deferral message says.
    const deferredStart = !d.workflowStartedAt && approvalRoundOf(op) === 0 && ["approved", "queued"].includes(op.status) && d.status === "planning";
    if (d.status !== "awaiting_approval" && !planGate && !deferredStart) return { ok: false, summary: "Approval refused.", error: `This deployment is ${d.status}; only a deployment awaiting approval can be approved.` };
    if (op.status === "awaiting_approval") {
      const approved = await broker.approve({ workspaceId: ctx.workspaceId, operationId: op.id, proposalDigest: op.proposalDigest, planDigest: reviewedPlanDigest, semanticsDigest: reviewedSemanticsDigest, approver: { kind: "user", id: ctx.actor.id, name: ctx.actor.name }, session });
      op = approved.operation;
      if (!approved.finalized) return { ok: true, summary: `Approval recorded (${approved.approvals.have}/${approved.approvals.need}); waiting for other approvers.`, data: deploymentData(d, op) };
    }
    if (op.status !== "approved" && op.status !== "queued") return { ok: false, summary: "Approval refused.", error: `The platform operation is ${op.status}; review it in the web app.` };
    // No plan yet means no workflow gate: the first round, or a fresh round after a recovery resume (PROD-OPS-04).
    if (!d.workflowStartedAt && (approvalRoundOf(op) === 0 || !op.planDigest)) {
      setProjectedStatus(d, "planning");
      return beginWorkflow(ctx, d);
    }
    const result = await bridgeDeps().workflows.signalApproval(op.id, ctx.workspaceId);
    return { ok: result.delivered || result.reason === "pending", summary: result.delivered ? "Approval recorded and delivered to the workflow." : result.reason === "pending" ? "Approval recorded; delivery to the workflow is queued durably and will be retried." : "Approval recorded, but no active workflow was found. Inspect the platform operation.", data: { ...deploymentData(d, op), ...result } };
  } catch (error) { return bridgeFailure(error); }
}

/**
 * A deployment parked at its proposal-level approval (round 0) has no workflow yet: the product approval starts it,
 * so the platform approval must start it too, or it stays approved forever.
 */
async function startParkedDeployment(op: OperationView, approver: Principal): Promise<{ delivered: boolean; reason?: "not_found" | "unavailable" } | undefined> {
  const d = db().deployments.find((x) => x.operationId === op.id);
  if (!d) return { delivered: false, reason: "not_found" };
  if (d.guidedReviewHeld) {
    if (!(await heldReservation(op, d))) return { delivered: false, reason: "unavailable" };
    const approved = await approveReservation({ workspaceId: op.workspaceId, actor: { type: "user", id: approver.id, name: approver.name } }, d).catch(() => undefined);
    return approved?.ok && (approved.data as { status?: string }).status === "dispatched" ? { delivered: true } : { delivered: false, reason: "unavailable" };
  }
  // Same guards as the product approval: an already-started workflow is not started again.
  if (d.workflowStartedAt) return { delivered: true };
  if (privateWorkflowBlock()) return { delivered: false, reason: "unavailable" };
  setProjectedStatus(d, "planning");
  const started = await beginWorkflow({ workspaceId: op.workspaceId, actor: { type: "user", id: approver.id, name: approver.name } }, d);
  return started.ok ? { delivered: true } : { delivered: false, reason: "unavailable" };
}

/** Signalling only wakes the workflow; a failed delivery does not undo the decision. */
export async function deliverPlanApproval(op: OperationView, approver?: Principal): Promise<{ delivered: boolean; reason?: "not_found" | "unavailable" | "pending" } | undefined> {
  if (op.capability === "infrastructure.destroy" && !approvalRoundOf(op) && ["approved", "queued"].includes(op.status)) {
    return (await import("./destroy")).startApprovedDestroy(op);
  }
  if (approver && (op.capability === "deployment.deploy" || op.capability === "deployment.rollback") && !approvalRoundOf(op) && ["approved", "queued"].includes(op.status)) {
    return startParkedDeployment(op, approver);
  }
  if (!op.planDigest || !approvalRoundOf(op) || !["approved", "rejected"].includes(op.status)) return undefined;
  try { return await bridgeDeps().workflows.signalApproval(op.id, op.workspaceId); }
  catch { return { delivered: false, reason: "unavailable" }; }
}

export async function cancelWorkflowDeployment(ctx: ActionContext, d: Deployment): Promise<ActionResult> {
  if (d.guidedReviewHeld) {
    if (!isPostgres() || ctx.actor.type !== "user") return heldReviewRefusal(d);
    const { cancelReservation } = await import("@/lib/bridge/reviewed-dispatch");
    const outcome = await cancelReservation({ workspaceId: ctx.workspaceId, deploymentId: d.id, actorId: ctx.actor.id })
      .catch(() => "unconfirmed" as const);
    if (outcome === "cancelled") return { ok: true, summary: "Deployment cancelled before anything started. The environment is free.", data: reservedData(d, "cancelled") };
    const error = { denied: "Only an editor or admin of this workspace can cancel this deployment.", finished: "This deployment has already ended. Reload to see its result.",
      running: "This deployment is already starting. Reload, then cancel it again to stop the running workflow.", unconfirmed: "The cancellation could not be confirmed. Reload to see whether it took effect." }[outcome];
    return { ok: false, summary: "Cancellation refused.", error, data: reservedData(d, "held") };
  }
  if (["succeeded", "failed", "cancelled", "rolled_back"].includes(d.status)) return { ok: false, summary: "Cancellation refused.", error: `This deployment is ${d.status}; it cannot be cancelled.` };
  try {
    const { broker, op } = await detailFor(ctx, d);
    if (!d.workflowStartedAt && ["awaiting_approval", "approved", "queued", "proposed"].includes(op.status)) {
      await broker.cancelOperation({ workspaceId: ctx.workspaceId, operationId: op.id, principal: principalFromAction(ctx), reason: "Cancelled from deployment controls." });
      finishUnstartedDeployment(d, "cancelled");
      return { ok: true, summary: "Deployment cancelled before workflow startup.", data: deploymentData(d) };
    }
    if (op.status === "running" || (d.workflowStartedAt && ["awaiting_approval", "approved", "queued"].includes(op.status))) {
      const result = await bridgeDeps().workflows.cancelOperation(op.id, ctx.workspaceId);
      return { ok: result.delivered || result.reason === "pending", summary: result.delivered ? "Cancellation requested; the worker will project the final outcome." : result.reason === "pending" ? "Cancellation recorded durably; delivery to the workflow will be retried. Inspect the platform operation for the outcome." : "No active workflow was found; cancellation is unconfirmed. Inspect the platform operation.", data: { ...deploymentData(d, op), ...result } };
    }
    return { ok: false, summary: "Cancellation refused.", error: `The platform operation is ${op.status}; it cannot be cancelled here.` };
  } catch (error) { return bridgeFailure(error); }
}
