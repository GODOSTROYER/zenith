/** A held product reservation is not a platform operation. Never send a worker signal here. */
import { z } from "zod";
import type { ActionContext, ActionResult } from "@/lib/actions/core";
import { pgClient } from "@/lib/db/postgres-store";
import { isPostgres } from "@/lib/db/store";
import type { Deployment } from "@/lib/domain/types";

export const CANCEL_REVIEWED_HOLD_RPC = "zenith_cancel_reviewed_hold";
const id = z.string().min(1).max(160);
const response = z.discriminatedUnion("outcome", [
  z.strictObject({ outcome: z.literal("cancelled"), deploymentId: id, revisionId: id, replayed: z.boolean() }),
  z.strictObject({ outcome: z.enum(["denied", "reconciliation_required"]) }),
]);

export async function cancelReviewedHold(ctx: ActionContext, d: Deployment): Promise<ActionResult> {
  if (!isPostgres() || ctx.actor.type !== "user" || ctx.integration || !d.guidedReviewHeld ||
      (ctx.projectId && ctx.projectId !== d.projectId) || (ctx.environmentId && ctx.environmentId !== d.environmentId))
    return { ok: false, summary: "Held reservation not cancelled.", error: "Use the original workspace and environment with an authorized human account." };
  const unknown = { ok: false, summary: "Cancellation could not be confirmed.", error: "Reload this deployment and retry the same cancellation. Do not start another deployment." };
  try {
    const { data, error } = await pgClient().rpc(CANCEL_REVIEWED_HOLD_RPC, { p_request: {
      workspaceId: ctx.workspaceId, projectId: d.projectId, environmentId: d.environmentId,
      deploymentId: d.id, revisionId: d.revisionId, actorId: ctx.actor.id,
    } });
    if (error?.code === "PGRST202") return { ok: false, summary: "Held reservation not cancelled.", error: "The database cancellation migration is not available. No workflow signal was sent." };
    if (error) return unknown;
    const result = response.safeParse(data);
    if (!result.success) return unknown;
    const value = result.data;
    if (value.outcome === "cancelled" && value.deploymentId === d.id && value.revisionId === d.revisionId)
      return { ok: true, summary: value.replayed ? "This held reservation was already cancelled." : "Held reservation cancelled. The serving revision did not change.",
        data: { deploymentId: d.id, revisionId: d.revisionId, status: "cancelled", replayed: value.replayed } };
    if (value.outcome === "denied") return { ok: false, summary: "Held reservation not cancelled.", error: "Only the original requester with edit access or a workspace admin can cancel this reservation." };
    if (value.outcome === "reconciliation_required") return { ok: false, summary: "Deployment needs reconciliation.", error: "The reservation and environment no longer match. No writer was released and no provider was contacted." };
    return unknown;
  } catch { return unknown; }
}
