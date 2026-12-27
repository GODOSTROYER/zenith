/**
 * The worker's own look at the reviewed AWS target, right before the first
 * session that may change the account. The dispatcher compared it before the
 * start; planning takes minutes, so it is compared again here.
 *
 * Only reserved deployments carry a reviewed target, and in the private beta
 * every AWS deployment is reserved. One without a stored target is refused.
 */
import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import { recheckAwsRelease, type AwsReleaseScope } from "@/lib/connections/aws-release-binding";
import type { Sql } from "@/lib/controlplane/types";
import { reviewedReservation } from "@/lib/db/pg/reviewed-deployment";

export type ReviewedTargetCheck = { ok: true } | { ok: false; message: string };

export async function checkReviewedTarget(sql: Sql, input: AwsReleaseScope & { operationId: string; deploymentId?: string }): Promise<ReviewedTargetCheck> {
  if (!awsPrivateBetaEnabled()) return { ok: true };
  const { operationId, deploymentId, ...scope } = input;
  const row = deploymentId ? await reviewedReservation(scope.workspaceId, deploymentId) : undefined;
  if (!row || row.operationId !== operationId) return { ok: false, message: "This deployment has no reviewed AWS target. Review the change again." };
  // An ended reservation has given its environment back, and one that never authorized a start has nothing to run.
  if (row.endedAt || !row.startAuthorized) return { ok: false, message: "This deployment's reservation has ended or never allowed a start. Review the change again." };
  const checked = await recheckAwsRelease(sql, scope, row.reviewedTarget);
  return checked.ok ? { ok: true } : { ok: false, message: checked.message };
}
