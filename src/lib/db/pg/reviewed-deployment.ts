/**
 * Product Postgres held reviewed-deployment reservation (migration 0032).
 *
 * The explicit, opt-in deploy.reserveReviewed action writes a held receipt.
 * No worker starts from that receipt; the AWS proposal/dispatch guard is unchanged. This
 * module owns state at the product authority, not the platform broker.
 */
import { z } from "zod";
import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import type { ActionContext } from "@/lib/actions/core";
import { reviewToken } from "@/lib/actions/defs/reviewed-deploy";
import { loadedProductRowVersion, pgClient } from "@/lib/db/postgres-store";
import { isPostgres, q } from "@/lib/db/store";

export const HOLD_REVIEWED_DEPLOYMENT_RPC = "zenith_hold_reviewed_deployment";
const Id = z.string().min(1).max(160);
const ReviewToken = z.string().regex(/^[a-f0-9]{64}$/);
const Version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const Witness = z.strictObject({
  projectVersion: Version,
  environmentVersion: Version,
  connectionVersion: Version,
  connectionId: Id,
  previousRevisionId: Id.nullable(),
  estimatedCostDeltaUsd: z.number().min(-1_000_000_000).max(1_000_000_000),
});
const HoldRequest = z.strictObject({
  workspaceId: Id,
  projectId: Id,
  environmentId: Id,
  actorId: Id,
  reviewedToken: ReviewToken,
  /** Null is an exact-identity lookup; SQL must never reserve from it. */
  witness: Witness.nullable(),
});
// Migration 0032 returns outcome "held" for a replay of an accepted command,
// using its current ledger state. Never turn a cancelled tombstone into a
// successful new hold (or reallocate a different operation).
const CancelledReplay = z.strictObject({ outcome: z.literal("held"), state: z.literal("cancelled"), replayed: z.literal(true), deploymentId: Id, revisionId: Id, revisionNumber: z.number().int().positive() });
const HoldResponse = z.discriminatedUnion("outcome", [
  z.strictObject({ outcome: z.literal("held"), state: z.literal("held"), replayed: z.boolean(), deploymentId: Id, revisionId: Id, revisionNumber: z.number().int().positive() }),
  z.strictObject({ outcome: z.enum(["denied", "invalid_input", "stale_review", "environment_busy", "target_unavailable", "unavailable"]) }),
]);

export type ReviewedDeployHoldRequest = z.infer<typeof HoldRequest>;
export type ReviewedDeployHoldReceipt = z.infer<typeof HoldResponse>
  | { outcome: "cancelled"; deploymentId: string; revisionId: string; revisionNumber: number; replayed: true }
  | { outcome: "unconfirmed" };
type HoldRpc = (request: ReviewedDeployHoldRequest) => Promise<unknown>;

/** Malformed, lost and ambiguous responses never say "started" or get a new identity. */
export async function writeReviewedDeployHold(request: ReviewedDeployHoldRequest, rpc: HoldRpc): Promise<ReviewedDeployHoldReceipt> {
  const input = HoldRequest.safeParse(request);
  if (!input.success) return { outcome: "invalid_input" };
  try {
    const raw = await rpc(input.data);
    const terminal = CancelledReplay.safeParse(raw);
    if (terminal.success) {
      const { deploymentId, revisionId, revisionNumber } = terminal.data;
      return { outcome: "cancelled", deploymentId, revisionId, revisionNumber, replayed: true };
    }
    const response = HoldResponse.safeParse(raw);
    return response.success ? response.data : { outcome: "unconfirmed" };
  } catch {
    return { outcome: "unconfirmed" };
  }
}

function witnessed(
  ctx: ActionContext & { projectId: string; environmentId: string },
  reviewedToken: string,
  estimatedCostDeltaUsd: number,
): ReviewedDeployHoldRequest["witness"] {
  const project = q.project(ctx.projectId);
  const env = q.environment(ctx.environmentId);
  const connection = env && q.connection(env.connectionId);
  if (!project || project.id !== ctx.projectId || project.workspaceId !== ctx.workspaceId ||
      !env || env.projectId !== project.id || !connection || connection.workspaceId !== ctx.workspaceId ||
      reviewToken(project, env) !== reviewedToken) return null;

  const projectVersion = loadedProductRowVersion("projects", project.id, ctx.workspaceId);
  const environmentVersion = loadedProductRowVersion("environments", env.id, ctx.workspaceId);
  const connectionVersion = loadedProductRowVersion("connections", connection.id, ctx.workspaceId);
  if (projectVersion === undefined || environmentVersion === undefined || connectionVersion === undefined) return null;

  return { projectVersion, environmentVersion, connectionVersion, connectionId: connection.id,
    previousRevisionId: env.deployedRevisionId ?? null, estimatedCostDeltaUsd };
}

/**
 * Future caller's server-only boundary. Use the authenticated action context,
 * never the request body, for actor and scope. The estimate is advisory and
 * comes from the reviewed plan. Existing held intents are readable even if
 * there is no longer a current review to witness. No credentials, manifests or
 * capabilities are sent back from the RPC, and the release gate stays closed.
 */
export async function holdReviewedAwsDeployment(
  ctx: ActionContext,
  reviewedToken: string,
  estimatedCostDeltaUsd: number,
): Promise<ReviewedDeployHoldReceipt> {
  if (!awsPrivateBetaEnabled() || !isPostgres()) return { outcome: "unavailable" };
  if (ctx.actor.type !== "user" || ctx.integration || !ctx.projectId || !ctx.environmentId) return { outcome: "denied" };
  if (!ReviewToken.safeParse(reviewedToken).success) return { outcome: "invalid_input" };

  const { workspaceId, projectId, environmentId, actor } = ctx;
  let witness: ReviewedDeployHoldRequest["witness"];
  try {
    witness = witnessed({ ...ctx, projectId, environmentId }, reviewedToken, estimatedCostDeltaUsd);
  } catch {
    // No qualifying request-scoped/shared snapshot. This try block has no writes.
    return { outcome: "unavailable" };
  }

  return writeReviewedDeployHold({ workspaceId, projectId, environmentId, actorId: actor.id, reviewedToken, witness }, async request => {
    const { data, error } = await pgClient().rpc(HOLD_REVIEWED_DEPLOYMENT_RPC, { p_request: request });
    // PostgREST uses this code when the function is missing from the schema
    // cache, before any SQL ran. All other errors may have followed a commit.
    if (error?.code === "PGRST202") return { outcome: "unavailable" };
    if (error) throw new Error("Reviewed deployment receipt unconfirmed.");
    return data;
  });
}
