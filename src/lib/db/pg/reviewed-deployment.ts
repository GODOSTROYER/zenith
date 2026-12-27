/**
 * Product Postgres reservation of one reviewed deployment (migrations 0032 and 0034).
 *
 * The SQL functions own every rule: who may reserve, the quotas, the lease and
 * fence, which step may follow which, and what a finished reservation frees.
 * This module only calls them and refuses to guess: a malformed, lost or
 * ambiguous answer is `unconfirmed`, never "started" and never a new identity.
 * The consumer is `src/lib/bridge/reviewed-dispatch.ts`.
 */
import { z } from "zod";
import type { AwsBetaTarget } from "@/lib/beta/aws-target";
import { awsPrivateBetaEnabled, type DeploymentReservation } from "@/lib/beta/profile";
import type { ActionContext } from "@/lib/actions/core";
import { reviewToken, rollbackToken } from "@/lib/actions/defs/reviewed-deploy";
import { loadedProductRowVersion, pgClient } from "@/lib/db/postgres-store";
import { isPostgres, q } from "@/lib/db/store";

export const HOLD_REVIEWED_DEPLOYMENT_RPC = "zenith_hold_reviewed_deployment";
export const CLAIM_REVIEWED_DEPLOYMENTS_RPC = "zenith_claim_reviewed_deployments";
export const ADVANCE_REVIEWED_DEPLOYMENT_RPC = "zenith_advance_reviewed_deployment";
export const CONTROL_REVIEWED_DEPLOYMENT_RPC = "zenith_control_reviewed_deployment";
export const READ_REVIEWED_DEPLOYMENTS_RPC = "zenith_read_reviewed_deployments";
export const SET_REVIEWED_DEPLOYMENT_LIMITS_RPC = "zenith_set_reviewed_deployment_limits";
export const READ_DEPLOYMENT_PLACES_RPC = "zenith_read_deployment_places";
export const FREE_DEPLOYMENT_PLACE_RPC = "zenith_free_deployment_place";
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
  projectedMonthlyUsd: z.number().min(-1_000_000_000).max(1_000_000_000).optional(),
});
const HoldRequest = z.strictObject({
  workspaceId: Id,
  projectId: Id,
  environmentId: Id,
  actorId: Id,
  reviewedToken: ReviewToken,
  /** Null is an exact-identity lookup; SQL must never reserve from it. */
  witness: Witness.nullable(),
  /** The exact cloud target of this review (`reviewAwsRelease`), stored unchanged and compared again before the start. */
  reviewedTarget: z.record(z.string(), z.union([z.string().max(200), z.number()])).optional(),
  /** The latest teardown that ever began there, from the platform ledger; null for none. Compared again before the start. */
  lastTeardown: Id.nullable().optional(),
  kind: z.enum(["deploy", "rollback"]).optional(),
  /** Rollback only: the existing revision to return to. */
  revisionId: Id.optional(),
  changeSummary: z.string().max(300).optional(),
  message: z.string().max(500).optional(),
});
const State = z.enum(["held", "claimed", "dispatched", "uncertain", "settled", "cancelled", "released"]);
export type ReviewedDeploymentState = z.infer<typeof State>;
const QuotaLimit = z.enum(["workspaces", "workspace_environments", "environments", "workspace_deployments", "deployments", "workspace_builds", "builds"]);
export type ReviewedDeploymentQuota = z.infer<typeof QuotaLimit>;
const StartBlock = z.enum(["environment_missing", "lifetime_missing", "environment_expired", "inventory_missing", "inventory_unreadable", "inventory_stale"]);
export type EnvironmentStartBlock = z.infer<typeof StartBlock>;
const HoldResponse = z.discriminatedUnion("outcome", [
  z.strictObject({ outcome: z.literal("held"), state: State, replayed: z.boolean(), deploymentId: Id, revisionId: Id, revisionNumber: z.number().int().positive() }),
  z.strictObject({ outcome: z.literal("quota_exceeded"), limit: QuotaLimit, maximum: z.number().int().nonnegative() }),
  z.strictObject({ outcome: z.literal("start_blocked"), reason: StartBlock }),
  z.strictObject({ outcome: z.enum(["denied", "invalid_input", "stale_review", "environment_busy", "target_unavailable", "unavailable"]) }),
]);

export type ReviewedDeployHoldRequest = z.infer<typeof HoldRequest>;
export type ReviewedDeployHoldReceipt = z.infer<typeof HoldResponse>
  | { outcome: "unconfirmed" };
type HoldRpc = (request: ReviewedDeployHoldRequest) => Promise<unknown>;

/** Malformed, lost and ambiguous responses never say "started" or get a new identity. */
export async function writeReviewedDeployHold(request: ReviewedDeployHoldRequest, rpc: HoldRpc): Promise<ReviewedDeployHoldReceipt> {
  const input = HoldRequest.safeParse(request);
  if (!input.success) return { outcome: "invalid_input" };
  try {
    const response = HoldResponse.safeParse(await rpc(input.data));
    return response.success ? response.data : { outcome: "unconfirmed" };
  } catch {
    return { outcome: "unconfirmed" };
  }
}

/** One RPC, or null when the function is not installed (PostgREST answers PGRST202 before any SQL runs). */
async function call(name: string, request: unknown): Promise<unknown> {
  const { data, error } = await pgClient().rpc(name, { p_request: request });
  if (error?.code === "PGRST202") return null;
  if (error) throw new Error("The deployment reservation store did not confirm this request.");
  return data;
}

function witnessed(
  ctx: ActionContext & { projectId: string; environmentId: string },
  current: (project: NonNullable<ReturnType<typeof q.project>>, env: NonNullable<ReturnType<typeof q.environment>>) => boolean,
  cost: ReservationCost,
): ReviewedDeployHoldRequest["witness"] {
  const project = q.project(ctx.projectId);
  const env = q.environment(ctx.environmentId);
  const connection = env && q.connection(env.connectionId);
  if (!project || project.id !== ctx.projectId || project.workspaceId !== ctx.workspaceId ||
      !env || env.projectId !== project.id || !connection || connection.workspaceId !== ctx.workspaceId ||
      !current(project, env)) return null;

  const projectVersion = loadedProductRowVersion("projects", project.id, ctx.workspaceId);
  const environmentVersion = loadedProductRowVersion("environments", env.id, ctx.workspaceId);
  const connectionVersion = loadedProductRowVersion("connections", connection.id, ctx.workspaceId);
  if (projectVersion === undefined || environmentVersion === undefined || connectionVersion === undefined) return null;

  return { projectVersion, environmentVersion, connectionVersion, connectionId: connection.id,
    previousRevisionId: env.deployedRevisionId ?? null, estimatedCostDeltaUsd: cost.deltaUsd,
    ...(cost.projectedMonthlyUsd === undefined ? {} : { projectedMonthlyUsd: cost.projectedMonthlyUsd }) };
}

/** Advisory cost of the reviewed plan. Stored, so every retry proposes the same operation. */
export interface ReservationCost { deltaUsd: number; projectedMonthlyUsd?: number }
export interface ReservationText { changeSummary?: string; message?: string; reviewedTarget?: Readonly<AwsBetaTarget>; lastTeardown?: string | null }

async function reserve(
  ctx: ActionContext, reviewedToken: string, cost: ReservationCost, text: ReservationText,
  current: Parameters<typeof witnessed>[1], rollbackTo?: string,
): Promise<ReviewedDeployHoldReceipt> {
  if (!awsPrivateBetaEnabled() || !isPostgres()) return { outcome: "unavailable" };
  if (ctx.actor.type !== "user" || ctx.integration || !ctx.projectId || !ctx.environmentId) return { outcome: "denied" };
  if (!ReviewToken.safeParse(reviewedToken).success) return { outcome: "invalid_input" };

  const { workspaceId, projectId, environmentId, actor } = ctx;
  let witness: ReviewedDeployHoldRequest["witness"];
  try {
    witness = witnessed({ ...ctx, projectId, environmentId }, current, cost);
  } catch {
    // No qualifying request-scoped/shared snapshot. This try block has no writes.
    return { outcome: "unavailable" };
  }
  return writeReviewedDeployHold({ workspaceId, projectId, environmentId, actorId: actor.id, reviewedToken, witness,
    ...(rollbackTo ? { kind: "rollback" as const, revisionId: rollbackTo } : {}),
    ...(text.changeSummary ? { changeSummary: text.changeSummary.slice(0, 300) } : {}),
    ...(text.message ? { message: text.message.slice(0, 500) } : {}),
    ...(text.lastTeardown !== undefined ? { lastTeardown: text.lastTeardown } : {}),
    ...(text.reviewedTarget ? { reviewedTarget: { ...text.reviewedTarget } } : {}),
  }, async request => (await call(HOLD_REVIEWED_DEPLOYMENT_RPC, request)) ?? { outcome: "unavailable" });
}

/**
 * Reserve the reviewed deployment, or read back the reservation this review
 * already has. Actor and scope come from the authenticated action context. An
 * existing reservation is readable even when there is no longer a current review
 * to witness; it is never replaced by a second one.
 */
export function holdReviewedAwsDeployment(
  ctx: ActionContext, reviewedToken: string, estimate: number | ReservationCost, text: ReservationText = {},
): Promise<ReviewedDeployHoldReceipt> {
  return reserve(ctx, reviewedToken, typeof estimate === "number" ? { deltaUsd: estimate } : estimate, text,
    (project, env) => reviewToken(project, env) === reviewedToken);
}

/** Reserve a return to `revisionId`. Two clicks on the same state of the environment are one rollback. */
export async function holdReviewedRollback(
  ctx: ActionContext, revisionId: string, cost: ReservationCost, text: ReservationText = {},
): Promise<ReviewedDeployHoldReceipt> {
  const project = ctx.projectId ? q.project(ctx.projectId) : undefined;
  const env = ctx.environmentId ? q.environment(ctx.environmentId) : undefined;
  if (!project || !env) return { outcome: "denied" };
  const token = rollbackToken(project, env, revisionId);
  return reserve(ctx, token, cost, text, (p, e) => rollbackToken(p, e, revisionId) === token, revisionId);
}

/* -------------------------------- the row --------------------------------- */

const View = z.object({
  workspaceId: Id, projectId: Id, environmentId: Id, deploymentId: Id, revisionId: Id,
  revisionNumber: z.number().int().positive(), previousRevisionId: Id.nullable(), kind: z.enum(["deploy", "rollback"]), state: State,
  fence: z.number().int().nonnegative(), attempts: z.number().int().nonnegative(), requestedBy: Id, connectionId: Id, operationId: Id.nullable(),
  requiresApproval: z.boolean(), approvedBy: Id.nullable(), requiresBuild: z.boolean(),
  costDeltaUsd: z.number(), projectedMonthlyUsd: z.number().nullable(), startAuthorized: z.boolean(),
  waitReason: z.string().nullable(), reviewedTarget: z.record(z.string(), z.unknown()).nullable(), lastTeardown: Id.nullable(), outcome: z.enum(["succeeded", "failed", "cancelled"]).nullable(), reason: z.string().nullable(), endedBy: z.string().nullable(),
  operationClosed: z.boolean(), resourcesCleared: z.enum(["not_started", "teardown"]).nullable(), deploymentStatus: z.string().nullable(), createdAt: z.string(), endedAt: z.string().nullable(),
});
export type ReviewedReservation = z.infer<typeof View>;
const Claimed = View.extend({ expired: z.boolean() });
export type ClaimedReservation = z.infer<typeof Claimed>;

export interface ClaimOptions { holder: string; dispatch: boolean; limit?: number; leaseSeconds?: number; deploymentId?: string }
/** Lease due reservations. An install without migration 0034 has none. */
export async function claimReviewedDeployments(options: ClaimOptions): Promise<ClaimedReservation[]> {
  return z.array(Claimed).parse((await call(CLAIM_REVIEWED_DEPLOYMENTS_RPC, options)) ?? []);
}

export type AdvanceStep =
  | { step: "bind"; operationId: string; steps?: unknown[] }
  | { step: "authorize" }
  | { step: "adopt" }
  | { step: "dispatched"; startedAt?: string; retrySeconds?: number }
  | { step: "uncertain"; reason: string; message?: string; retrySeconds?: number }
  | { step: "wait"; reason?: string; retrySeconds?: number; notStarted?: boolean }
  /** `notStarted`: the workflow service was never asked to start it, so it left nothing behind and gives its place back. */
  | { step: "settle"; result: "succeeded" | "failed" | "cancelled"; reason: string; message?: string; notStarted?: boolean }
  | { step: "release"; reason: string; message?: string; notStarted?: boolean; result?: "cancelled" };
const Advanced = z.object({
  outcome: z.enum(["lost", "refused", "bound", "authorized", "dispatched", "uncertain", "waiting", "settled", "released", "cancelled"]),
  reason: z.string().optional(), state: State.nullish(),
});
export type AdvanceResult = z.infer<typeof Advanced>;
/** One step under the fence this claim was given. Throws when the store did not confirm it; the lease then lapses. */
export async function advanceReviewedDeployment(row: Pick<ClaimedReservation, "deploymentId" | "fence">, step: AdvanceStep): Promise<AdvanceResult> {
  return Advanced.parse(await call(ADVANCE_REVIEWED_DEPLOYMENT_RPC, { deploymentId: row.deploymentId, fence: row.fence, ...step }));
}

export type ControlCommand =
  | { command: "cancel"; operationSettled?: boolean; check?: boolean }
  | { command: "approve" }
  | { command: "operation_closed" }
  | { command: "operator_release"; note: string };
const Controlled = z.object({
  outcome: z.enum(["denied", "not_found", "finished", "started", "allowed", "cancelled", "approved", "separation_required", "refused", "released", "recorded"]),
  state: State.nullish(), result: z.string().nullish(), reason: z.string().nullish(), operationId: Id.nullish(),
});
export type ControlResult = z.infer<typeof Controlled>;
export async function controlReviewedDeployment(target: { workspaceId: string; deploymentId: string; actorId: string }, command: ControlCommand): Promise<ControlResult> {
  return Controlled.parse(await call(CONTROL_REVIEWED_DEPLOYMENT_RPC, { ...target, ...command }));
}

const Limits = z.object({
  max_workspaces: z.number(), max_running_environments: z.number(), max_running_environments_per_workspace: z.number(),
  max_active_deployments: z.number(), max_active_deployments_per_workspace: z.number(), max_builds: z.number(), max_builds_per_workspace: z.number(),
  hold_ttl_seconds: z.number(), version: z.number(), updated_by: z.string(), updated_at: z.string(),
});
export type ReviewedDeploymentLimits = z.infer<typeof Limits>;
export const REVIEWED_DEPLOYMENT_LIMIT_KEYS = ["max_workspaces", "max_running_environments", "max_running_environments_per_workspace",
  "max_active_deployments", "max_active_deployments_per_workspace", "max_builds", "max_builds_per_workspace", "hold_ttl_seconds"] as const;

export interface ReadFilter { workspaceId?: string; deploymentId?: string; environmentId?: string; operationId?: string; open?: boolean; unclosed?: boolean; limit?: number }
export async function readReviewedDeployments(filter: ReadFilter): Promise<{ limits: ReviewedDeploymentLimits | null; reservations: ReviewedReservation[] }> {
  if (!isPostgres()) return { limits: null, reservations: [] };
  return z.object({ limits: Limits.nullable(), reservations: z.array(View) })
    .parse((await call(READ_REVIEWED_DEPLOYMENTS_RPC, filter)) ?? { limits: null, reservations: [] });
}
export async function reviewedReservation(workspaceId: string, deploymentId: string): Promise<ReviewedReservation | undefined> {
  return (await readReviewedDeployments({ workspaceId, deploymentId, limit: 1 })).reservations[0];
}

export async function setReviewedDeploymentLimits(
  change: Partial<Record<(typeof REVIEWED_DEPLOYMENT_LIMIT_KEYS)[number], number>> & { expectedVersion: number; actorId: string },
): Promise<{ outcome: "updated"; limits: ReviewedDeploymentLimits } | { outcome: "conflict" }> {
  return z.discriminatedUnion("outcome", [
    z.object({ outcome: z.literal("updated"), limits: Limits }), z.object({ outcome: z.literal("conflict") }),
  ]).parse(await call(SET_REVIEWED_DEPLOYMENT_LIMITS_RPC, change));
}

const Place = z.object({ workspaceId: Id, environmentId: Id, environmentVersion: Version });
/** An environment that counts in the limits, as it was when it was read. */
export type DeploymentPlace = z.infer<typeof Place>;
/** One page of the environments that count in the limits and have nothing in progress, by id. */
export async function readDeploymentPlaces(page: { after?: string; limit?: number } = {}): Promise<DeploymentPlace[]> {
  if (!isPostgres()) return [];
  return z.array(Place).parse((await call(READ_DEPLOYMENT_PLACES_RPC, page)) ?? []);
}
/** Give a place back after a confirmed teardown. `changed`: something happened there since the read, so nothing was freed. */
export async function freeDeploymentPlace(place: DeploymentPlace): Promise<"freed" | "changed"> {
  return z.object({ outcome: z.enum(["freed", "changed"]) }).parse(await call(FREE_DEPLOYMENT_PLACE_RPC, place)).outcome;
}

const idsOf = (row: ReviewedReservation): DeploymentReservation =>
  ({ workspaceId: row.workspaceId, projectId: row.projectId, environmentId: row.environmentId, deploymentId: row.deploymentId, revisionId: row.revisionId });

/**
 * The durable proof that one exact deployment start was reserved and authorized,
 * read back from the store now. Undefined when there is none: finished, never
 * authorized, bound to another operation, or not on this store at all.
 */
export async function deploymentReservation(args: Readonly<Record<string, unknown>>): Promise<DeploymentReservation | undefined> {
  if (typeof args.workspaceId !== "string" || typeof args.deploymentId !== "string") return undefined;
  const row = await reviewedReservation(args.workspaceId, args.deploymentId);
  if (!row || !row.startAuthorized || row.endedAt || (args.operationId !== undefined && row.operationId !== args.operationId)) return undefined;
  return idsOf(row);
}
export { idsOf as reservationIds };
