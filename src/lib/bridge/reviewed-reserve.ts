/**
 * What `deploy.apply` and `deploy.rollback` do under the private AWS beta on the
 * shared store: reserve once, let the consumer take it as far as it can now, and
 * say exactly where it stands. "Reserved" is never reported as "deploying".
 */
import type { ActionContext, ActionResult } from "@/lib/actions/core";
import type { AwsBetaTarget } from "@/lib/beta/aws-target";
import { bridgeDeps } from "@/lib/bridge/deps";
import { awsPrivateBetaEnabled, cloudDispatchBlock } from "@/lib/beta/profile";
import type { EnvironmentStartBlock, ReviewedDeployHoldReceipt, ReviewedDeploymentQuota, ReviewedReservation } from "@/lib/db/pg/reviewed-deployment";
import { isPostgres, q } from "@/lib/db/store";
import type { Environment } from "@/lib/domain/types";

/** True when a deployment to this environment must hold a durable reservation, and this store can give it one. */
export const reservesDeployments = (env: Environment): boolean =>
  awsPrivateBetaEnabled() && isPostgres() && q.connection(env.connectionId)?.provider === "aws";

/** The latest teardown that ever began here, or why a teardown stops a new deployment. Unreadable stops it too. */
async function teardownBefore(ctx: ActionContext, env: Environment): Promise<{ ok: true; lastTeardown: string | null } | { ok: false; error: string }> {
  try {
    const [{ platformDb }, { environmentTeardown }, { tornDownPlaces }] = await Promise.all([import("@/lib/controlplane/db"), import("@/lib/controlplane/db/repos/operations"), import("@/lib/bridge/deployment-places")]);
    const sql = await platformDb();
    const found = await environmentTeardown(sql, ctx.workspaceId, env.id);
    if (found.active) return { ok: false, error: `A teardown of ${env.name} is approved or running. Wait for it to end, or cancel it, then review the change again.` };
    if (found.unconfirmed) return { ok: false, error: `The last teardown of ${env.name} ended without a confirmed result, so nothing new is deployed there. Ask an operator to inspect it.` };
    // Torn down, and the record still names what ran before. The scheduled pass clears it, so this ends by itself.
    if (env.deployedRevisionId && (await tornDownPlaces(sql, [{ workspaceId: ctx.workspaceId, environmentId: env.id, environmentVersion: 1 }])).length)
      return { ok: false, error: `${env.name} was just torn down. Its record is updated within a few minutes; review the change again then.` };
    return { ok: true, lastTeardown: found.lastBegan };
  } catch {
    return { ok: false, error: `Zenith cannot check whether ${env.name} is being torn down. Try again shortly.` };
  }
}

/** The exact AWS account, region and connection this review is for, with the environment's last teardown, or why there is none. Unreadable means none. */
export async function reviewedTarget(ctx: ActionContext, env: Environment): Promise<{ ok: true; target: Readonly<AwsBetaTarget>; lastTeardown: string | null } | { ok: false; error: string }> {
  const connectionId = q.connection(env.connectionId)?.platformConnectionId;
  if (!connectionId) return { ok: false, error: `${env.name} is not linked to a verified AWS connection. Check the connection, then review the change again.` };
  const teardown = await teardownBefore(ctx, env);
  if (!teardown.ok) return teardown;
  try {
    const checked = await bridgeDeps().releaseTarget.review({ workspaceId: ctx.workspaceId, projectId: env.projectId, environmentId: env.id, connectionId, region: env.region });
    return checked.ok ? { ok: true, target: checked.reviewed, lastTeardown: teardown.lastTeardown } : { ok: false, error: checked.message };
  } catch {
    return { ok: false, error: "The AWS target could not be checked. Try again shortly." };
  }
}

/** One line for the review card while cloud dispatch is off. */
export const heldNotice = (): string | undefined =>
  cloudDispatchBlock() ? "Cloud changes are on hold on this installation. Deploy reserves this change and keeps it waiting; nothing starts until the operator turns cloud dispatch on. You can cancel it at any time." : undefined;

const QUOTA: Record<ReviewedDeploymentQuota, (maximum: number) => string> = {
  workspaces: (n) => `The beta runs deployments for up to ${n} workspace(s) at a time, and all places are taken. Try again later or ask the operator.`,
  workspace_environments: (n) => `This workspace can run up to ${n} environment(s) during the beta. Remove one before deploying another.`,
  environments: (n) => `The beta runs up to ${n} environment(s) in total, and all places are taken. Try again later or ask the operator.`,
  workspace_deployments: (n) => `This workspace already has ${n} deployment(s) in progress. Wait for one to finish, or cancel it.`,
  deployments: (n) => `The beta already has ${n} deployment(s) in progress. Try again when one finishes.`,
  workspace_builds: (n) => `This workspace already has ${n} build(s) in progress. Wait for it to finish, or cancel it.`,
  builds: (n) => `The beta runs ${n} build(s) at a time, and another workspace is using it. Try again in a few minutes.`,
};

const INVENTORY = "Zenith could not confirm what is running in this AWS account in the last hour, so new deploys are off. It checks again every few minutes. If this lasts, check the AWS connection.";
const START_BLOCK: Record<EnvironmentStartBlock, (name: string) => string> = {
  environment_missing: () => "This environment no longer exists. Reload the page.",
  lifetime_missing: (name) => `${name} has no expiry date yet, so new deploys are off. Zenith sets one within a few minutes. Try again then.`,
  environment_expired: (name) => `${name} has expired, so new deploys are off. An admin can extend it in Settings → Environments. Rollback and teardown still work.`,
  inventory_missing: () => INVENTORY,
  inventory_unreadable: () => INVENTORY,
  inventory_stale: () => INVENTORY,
};

/** What a reservation that already exists is waiting for, when it is not a person. */
function waitsFor(reason: string | null, name: string): string | undefined {
  if (reason === "permissions_expired") return "The last check of its AWS connection is too old. Verify the connection; the deployment then starts by itself.";
  if (reason === "teardown_active") return "A teardown of this environment is approved or running, and goes first. Once it has begun, this deployment ends and the change needs a new review.";
  if (reason === "size_limits") return "It is larger than the beta allows, so it does not start. Cancel it, make the change smaller, then deploy again.";
  return reason && Object.hasOwn(START_BLOCK, reason) ? `It has not started. ${START_BLOCK[reason as EnvironmentStartBlock](name)}` : undefined;
}

const stopped = (error: string, data?: unknown): ActionResult => ({ ok: false, summary: "Deployment not started.", error, ...(data ? { data } : {}) });

function describe(row: ReviewedReservation, env: Environment, replayed: boolean): ActionResult {
  const what = row.kind === "rollback" ? `The rollback to revision ${row.revisionNumber}` : `Revision ${row.revisionNumber}`;
  const waitsForApproval = row.requiresApproval && !row.approvedBy || row.waitReason === "awaiting_approval";
  const status = row.state === "held" || row.state === "claimed" ? waitsForApproval && row.operationId ? "awaiting_approval" : "held" : row.state;
  const data = { deploymentId: row.deploymentId, revisionId: row.revisionId, revisionNumber: row.revisionNumber, status, ...(row.operationId ? { operationId: row.operationId } : {}), ...(replayed ? { resumed: true } : {}) };
  if (row.state === "held" || row.state === "claimed") {
    const hold = cloudDispatchBlock();
    return { ok: true, data, summary: hold ? `${what} is reserved for ${env.name} and on hold. Nothing has started: cloud changes are turned off on this installation.`
      : waitsForApproval ? `${what} is waiting for approval on ${env.name}. Nothing has started.`
      : `${what} is reserved for ${env.name}. ${waitsFor(row.waitReason, env.name) ?? "It starts as soon as it can."}` };
  }
  if (row.state === "dispatched") return { ok: true, data, summary: `Deploying ${what[0].toLowerCase()}${what.slice(1)} to ${env.name}.` };
  if (row.state === "uncertain") return { ...stopped("The start could not be confirmed. It may be running, so it is only being read back and will not be sent again. Open the deployment to follow it.", data), summary: "Deployment start not confirmed." };
  if (row.state === "settled" && row.outcome === "succeeded") return { ok: true, data, summary: `${what} is already running on ${env.name}. Nothing new was started.` };
  return stopped(row.state === "cancelled" ? "This deployment was cancelled. Review the change again to deploy it."
    : `This deployment ended${row.reason ? ` (${row.reason.split(":")[0].replaceAll("_", " ")})` : ""}. Open it for the details, then review the change again.`, data);
}

/** Turn a receipt into an answer, after one pass of the consumer over this reservation. */
export async function answerReservation(ctx: ActionContext, env: Environment, receipt: ReviewedDeployHoldReceipt): Promise<ActionResult> {
  switch (receipt.outcome) {
    case "held": break;
    case "quota_exceeded": return stopped(QUOTA[receipt.limit](receipt.maximum));
    case "environment_busy": return stopped("Another deployment is active on this environment. Wait for it to finish, or cancel it, before deploying this change.");
    case "stale_review": return stopped("The draft, serving revision, or deployment target changed after review. Refresh and review the current plan before deploying.");
    case "denied": return stopped("Only a signed-in editor or admin of this workspace can deploy.");
    case "target_unavailable": return stopped(`${env.name} is not connected to a healthy AWS account that Zenith manages. Check the connection, then review the change again.`);
    case "start_blocked": return stopped(START_BLOCK[receipt.reason](env.name));
    case "invalid_input": return stopped("This change cannot be reserved as it stands. Review it again.");
    case "unavailable": return stopped("Deployment reservations are not available on this installation. Ask the operator to apply the current database migrations.");
    case "unconfirmed": return stopped("The reservation could not be confirmed. Press Deploy again: the same review never starts a second deployment.");
  }
  const [{ runReviewedDispatch }, { reviewedReservation }] = await Promise.all([import("@/lib/bridge/reviewed-dispatch"), import("@/lib/db/pg/reviewed-deployment")]);
  // The reservation is durable. If this pass stops half way, the scheduled one continues it.
  await runReviewedDispatch({ deploymentId: receipt.deploymentId }).catch(() => undefined);
  const row = await reviewedReservation(ctx.workspaceId, receipt.deploymentId).catch(() => undefined);
  if (row) return describe(row, env, receipt.replayed);
  return { ok: true, summary: `Revision ${receipt.revisionNumber} is reserved for ${env.name}. Its progress could not be read yet; open the deployment to follow it.`,
    data: { deploymentId: receipt.deploymentId, revisionId: receipt.revisionId, revisionNumber: receipt.revisionNumber, status: "held" } };
}

/** Read an ended deployment's outcome into its receipt, so its slot and environment are free for the next one. */
export async function settleEnded(ctx: ActionContext, env: Environment): Promise<void> {
  const [{ runReviewedDispatch }, { readReviewedDeployments }] = await Promise.all([import("@/lib/bridge/reviewed-dispatch"), import("@/lib/db/pg/reviewed-deployment")]);
  const [open] = (await readReviewedDeployments({ workspaceId: ctx.workspaceId, environmentId: env.id, open: true, limit: 1 })).reservations;
  if (open && (open.state === "dispatched" || open.state === "uncertain")) await runReviewedDispatch({ deploymentId: open.deploymentId });
}
