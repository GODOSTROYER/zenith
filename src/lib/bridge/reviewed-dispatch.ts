/**
 * The one consumer of reviewed deployment reservations (migration 0034).
 *
 * A reservation is claimed under a lease, handed to the existing pipeline
 * (broker proposal → approval → `beginReservedWorkflow` → durable start intent)
 * and followed until the platform operation ends. Nothing here is a second
 * pipeline, and nothing here decides from memory: each step reads the operation,
 * then records what it proves through the fenced SQL function.
 *
 *   the operation is …                      the reservation becomes …
 *   absent, waiting for an approval         held again, with the reason
 *   not started, a teardown is under way    held; released once that teardown began, whatever its result
 *   approved, never claimed                 started, once `authorize` agrees; held while something temporary stops it
 *   approved, but the approval lapsed       released
 *   claimed, start acknowledged             dispatched
 *   claimed, start not acknowledged         uncertain: read back, never sent again here
 *   ended before anyone claimed it          released or cancelled
 *   ended after it ran                      settled with its outcome
 *
 * A process may stop between any two lines. The lease lapses, the next claim
 * reads the same operation (its idempotency key derives from the deployment id)
 * and continues. A lost start acknowledgement is recovered by the durable intent
 * relay, which owns the only permitted resend.
 */
import { randomUUID } from "node:crypto";
import type { ActionContext } from "@/lib/actions/core";
import { cloudDispatchBlock } from "@/lib/beta/profile";
import { bridgeDeps } from "@/lib/bridge/deps";
import { beginReservedWorkflow } from "@/lib/bridge/lifecycle";
import { plannedWorkflowSteps } from "@/lib/bridge/steps";
import { principalFromAction } from "@/lib/capabilities/action-bridge";
import { isBrokerError, type BrokerErrorCode } from "@/lib/capabilities/errors";
import { scrubSecrets } from "@/lib/capabilities/secret-guard";
import { environmentTeardown, type EnvironmentTeardown } from "@/lib/controlplane/db/repos/operations";
import { digest } from "@/lib/controlplane/digest";
import type { OperationRecord, OperationStatus, Principal } from "@/lib/controlplane/types";
import { advanceReviewedDeployment, claimReviewedDeployments, controlReviewedDeployment, readReviewedDeployments, reservationIds,
  type AdvanceStep, type ClaimedReservation, type ReviewedReservation } from "@/lib/db/pg/reviewed-deployment";
import { isPostgres, q } from "@/lib/db/store";
import { log } from "@/lib/log";

/** Longer than one start: a 10 s RPC, a readback, and the broker's own checks. */
const LEASE_SECONDS = 120;
/** The worker writes its own projection right after the operation ends. Settle over it only when it did not. */
const PROJECTION_GRACE_MS = 60_000;
const RETRY = { soon: 5, poll: 15, approval: 60, held: 60, uncertain: 120 } as const;

const TERMINAL: ReadonlySet<OperationStatus> = new Set(["succeeded", "failed", "cancelled", "denied", "rejected", "expired"]);
/** Refusals that a later attempt of the same proposal cannot change. */
const FINAL_REFUSALS: ReadonlySet<BrokerErrorCode> = new Set(["invalid_request", "scope_incomplete", "secret_material", "not_found",
  "role_insufficient", "policy_denied", "plan_feature_unavailable", "idempotency_conflict"]);

/** What stops a start for now and clears without changing what was reviewed. The reservation waits, and starts once it has passed. */
const WAITS: ReadonlySet<string> = new Set(["lifetime_missing", "environment_expired", "inventory_missing", "inventory_unreadable", "inventory_stale", "permissions_expired", "size_limits"]);
/** The operation was approved, but not by anyone or anything that counts now. Its ledger takes no second approval, so it can never start. */
const APPROVAL_LAPSED: ReadonlySet<string> = new Set(["approval_required", "reapproval_required", "standing_grant_lapsed"]);

const SYSTEM: Principal = { kind: "system", id: "reviewed-dispatch", name: "Reviewed deployment dispatcher" };

export interface ReviewedDispatchDeps {
  /** The operation an idempotency key created, if any. Read-only: looking never proposes. */
  findOperation(workspaceId: string, idempotencyKey: string): Promise<string | undefined>;
  /** What the durable start intent proves. `never_sent`: no attempt was ever committed, so nothing reached Temporal. */
  startEvidence(workspaceId: string, operationId: string): Promise<{ state: "never_sent" | "unconfirmed" } | { state: "acknowledged"; startedAt?: string }>;
  /** Take the newest fence for this reservation in the platform store. From then on no earlier consumer can claim its operation. */
  takeGuard(row: { workspaceId: string; deploymentId: string }): Promise<{ scope: string; fenceToken: number }>;
  /** What the ledger says about teardowns of this environment. Throws when it cannot be read, so nothing starts. */
  teardown(row: { workspaceId: string; environmentId: string }): Promise<EnvironmentTeardown>;
}
const defaults: ReviewedDispatchDeps = {
  async findOperation(workspaceId, idempotencyKey) {
    const { platformDb } = await import("@/lib/controlplane/db");
    const rows = await (await platformDb()).query<{ id: string }>(
      "select id from platform.operations where workspace_id = $1 and idempotency_key = $2 order by created_at limit 1", [workspaceId, idempotencyKey]);
    return rows[0]?.id;
  },
  async startEvidence(workspaceId, operationId) {
    const [{ platformDb }, intents] = await Promise.all([import("@/lib/controlplane/db"), import("@/lib/controlplane/db/repos/workflow-start-intents")]);
    const intent = await intents.get(await platformDb(), workspaceId, operationId);
    if (!intent || intent.phase === "prepared") return { state: "never_sent" };
    if (intent.phase !== "acknowledged") return { state: "unconfirmed" };
    return { state: "acknowledged", ...(intent.observed_start_at ? { startedAt: new Date(intent.observed_start_at).toISOString() } : {}) };
  },
  async takeGuard({ workspaceId, deploymentId }) {
    const { platformDb, repos } = await import("@/lib/controlplane/db");
    const scope = `reviewed-deployment:${deploymentId}`;
    // One holder name for every consumer: the reservation's lease decides who works on it, and this lease only orders them.
    const lease = await repos.leases.acquire(await platformDb(), { scope, holder: scope, workspaceId, ttlMs: LEASE_SECONDS * 1000 });
    if (!lease) throw new Error("The reservation's fence was not granted.");
    return { scope, fenceToken: lease.fenceToken };
  },
  async teardown({ workspaceId, environmentId }) {
    const { platformDb } = await import("@/lib/controlplane/db");
    return environmentTeardown(await platformDb(), workspaceId, environmentId);
  },
};
type G = typeof globalThis & { __zenithReviewedDispatchDeps?: Partial<ReviewedDispatchDeps> };
const deps = (): ReviewedDispatchDeps => ({ ...defaults, ...(globalThis as G).__zenithReviewedDispatchDeps });
export function setReviewedDispatchDepsForTests(value: Partial<ReviewedDispatchDeps> | null): void {
  (globalThis as G).__zenithReviewedDispatchDeps = value ?? undefined;
}

/** A restore had to judge this operation. The time that was lost may hold its start, so a ledger without one proves nothing. */
async function judgedByRestore(workspaceId: string, operationId: string): Promise<boolean> {
  const { platformDb } = await import("@/lib/controlplane/db");
  return (await (await platformDb()).query("select 1 from platform.recovery_items where workspace_id = $1 and kind = 'operation' and ref = $2 limit 1", [workspaceId, operationId])).length > 0;
}
/** Only for an operation that ended: then no attempt until now means there can never be one. */
export const startNeverSent = async (workspaceId: string, operationId: string): Promise<boolean> =>
  (await deps().startEvidence(workspaceId, operationId)).state === "never_sent" && !(await judgedByRestore(workspaceId, operationId));

/* ------------------------------ small pieces ------------------------------ */

type Row = ClaimedReservation;
const capabilityOf = (row: ReviewedReservation) => row.kind === "rollback" ? "deployment.rollback" as const : "deployment.deploy" as const;
const proposalKey = (row: ReviewedReservation): string => `reviewed-deploy-${row.deploymentId}`;
/** The broker's own stored form of that key, for this requester. */
const storedKey = (row: ReviewedReservation): string =>
  `idem_${digest({ k: "user", p: row.requestedBy, c: capabilityOf(row), key: proposalKey(row) })}`;
const contextOf = (row: ReviewedReservation, name = row.requestedBy): ActionContext =>
  ({ workspaceId: row.workspaceId, projectId: row.projectId, environmentId: row.environmentId, actor: { type: "user", id: row.requestedBy, name } });
const safe = (text: string | undefined): string | undefined => text ? scrubSecrets(text.replace(/\s+/g, " ")).slice(0, 1000) : undefined;

async function readOperation(row: ReviewedReservation, operationId: string): Promise<OperationRecord | null> {
  return (await bridgeDeps().broker()).deps.store.getOperation(row.workspaceId, operationId);
}

/** End an operation nobody claimed. True means it can never run. The compare-and-set in the ledger is the proof. */
async function closeOperation(row: ReviewedReservation, operationId: string, reason: string): Promise<boolean> {
  const { store } = (await bridgeDeps().broker()).deps;
  if ((await store.getOperation(row.workspaceId, operationId))?.startedAt) return false;
  if (await store.cancelOperation({ workspaceId: row.workspaceId, id: operationId, reason, actor: SYSTEM })) return true;
  const op = await store.getOperation(row.workspaceId, operationId);
  return !op || TERMINAL.has(op.status) && !op.startedAt;
}

/** The requester's own slice of the product store, loaded now and never written back. */
async function asRequester<T>(row: ReviewedReservation, body: (ctx: ActionContext | undefined) => Promise<T>): Promise<T> {
  const [pg, { runWithSnapshot }] = await Promise.all([import("@/lib/db/postgres-store"), import("@/lib/db/request-snapshot")]);
  const snapshot = await pg.loadSnapshot(pg.pgClient(), { id: row.requestedBy, email: "" });
  return runWithSnapshot(snapshot, () => {
    const member = snapshot.data.members.find((m) => m.workspaceId === row.workspaceId && m.id === row.requestedBy);
    return body(member && member.role !== "viewer" ? contextOf(row, member.name) : undefined);
  });
}

/* ---------------------------------- steps --------------------------------- */

export type ReviewedStep = "bound" | "started" | "waiting" | "dispatched" | "uncertain" | "settled" | "released" | "cancelled" | "lost" | "failed";
const advance = async (row: Row, step: AdvanceStep): Promise<ReviewedStep> => {
  const result = await advanceReviewedDeployment(row, step);
  if (result.outcome === "refused") throw new Error(`The reservation refused "${step.step}" (${result.reason ?? "unknown"}).`);
  return result.outcome === "authorized" ? "started" : result.outcome;
};
const wait = (row: Row, reason: string, retrySeconds: number, notStarted = true) => advance(row, { step: "wait", reason, retrySeconds, notStarted });

const REFUSED = {
  authority_revoked: "The person who confirmed this deployment can no longer deploy in this workspace. Nothing was started; review it again.",
  target_changed: "The environment or its AWS connection changed after the review. Nothing was started; review the change again.",
  approval_lapsed: "The approval recorded on this deployment's platform operation no longer counts. Nothing was started; review the change again.",
  torn_down: "A teardown of this environment began after the review, so what the review compared with may be gone. Nothing was started; review the change again.",
  hold_expired: "This reservation was not started within its time limit. Nothing was started; review the change again.",
} as const;

/** Give the environment back because nothing will start. Closes the operation first, and starts nothing if somebody already did. */
async function abandon(row: Row, reason: string, message: string, op?: OperationRecord | null): Promise<ReviewedStep> {
  if (op && !(await closeOperation(row, op.id, message))) return follow(row, await readOperation(row, op.id));
  return advance(row, { step: "release", reason, message, notStarted: true });
}

const ENDED: Partial<Record<OperationStatus, { reason: string; message: string }>> = {
  denied: { reason: "operation_denied", message: "Platform policy refused this deployment. Nothing was started." },
  rejected: { reason: "operation_rejected", message: "An approver rejected this deployment. Nothing was started." },
  expired: { reason: "operation_expired", message: "Nobody approved this deployment in time. Nothing was started." },
  failed: { reason: "operation_failed", message: "This deployment ended before it started." },
};

/** Record what the operation proves about a deployment that may have started. Never starts anything. */
async function follow(row: Row, op: OperationRecord | null, acknowledged = false): Promise<ReviewedStep> {
  if (op?.startedAt && row.state === "claimed") {
    const adopted = await advance(row, { step: "adopt" });
    if (adopted !== "started") return adopted;
  }
  if (!op) {
    if (row.state !== "claimed") return advance(row, { step: "uncertain", reason: "operation_missing", message: "The platform operation of this deployment could not be found. Ask an operator to inspect it.", retrySeconds: RETRY.uncertain });
    return wait(row, "operation_missing", RETRY.approval);
  }
  if (TERMINAL.has(op.status)) {
    if (!op.startedAt) {
      if (row.state !== "claimed") return advance(row, { step: "settle", result: op.status === "cancelled" ? "cancelled" : "failed", reason: `operation_${op.status}`, message: safe(op.error) ?? ENDED[op.status]?.message, notStarted: !(await judgedByRestore(row.workspaceId, op.id)) });
      if (op.status === "cancelled") return advance(row, { step: "release", result: "cancelled", reason: "operation_cancelled", notStarted: true });
      return advance(row, { step: "release", ...(ENDED[op.status] ?? ENDED.failed!), notStarted: true });
    }
    const projected = row.deploymentStatus !== null && ["succeeded", "failed", "cancelled", "rolled_back"].includes(row.deploymentStatus);
    const age = Date.now() - Date.parse(op.finishedAt ?? op.updatedAt);
    // The worker's record carries the steps and outputs, so let it land first.
    if (!projected && age < PROJECTION_GRACE_MS) {
      if (row.state === "claimed") return advance(row, { step: "dispatched", retrySeconds: RETRY.poll });
      return wait(row, "projection_pending", RETRY.poll, false);
    }
    const result = op.status === "succeeded" ? "succeeded" : op.status === "cancelled" ? "cancelled" : "failed";
    // Claimed, then refused before the first attempt: nothing ran, and an ended operation takes no later attempt.
    const notStarted = result !== "succeeded" && await startNeverSent(row.workspaceId, op.id);
    return advance(row, { step: "settle", result, reason: `operation_${op.status}`, message: safe(op.error), notStarted });
  }
  const evidence = acknowledged ? { state: "acknowledged" as const, startedAt: undefined } : await deps().startEvidence(row.workspaceId, op.id);
  if (op.status === "uncertain") {
    // `uncertain` is final in the ledger and an attempt needs a running operation, so
    // no attempt now means there can never be one: this deployment did not start.
    if (evidence.state === "never_sent" && !(await judgedByRestore(row.workspaceId, op.id))) return advance(row, { step: "settle", result: "failed", reason: "start_never_sent", message: "The deployment was interrupted before its workflow was sent. Nothing was started; review the change again.", notStarted: true });
    return advance(row, { step: "uncertain", reason: "operation_uncertain", message: safe(op.error) ?? UNCONFIRMED, retrySeconds: RETRY.uncertain });
  }
  if (evidence.state === "acknowledged") return advance(row, { step: "dispatched", startedAt: evidence.startedAt, retrySeconds: RETRY.poll });
  return advance(row, { step: "uncertain", reason: "start_unconfirmed", message: UNCONFIRMED, retrySeconds: RETRY.poll });
}
const UNCONFIRMED = "The workflow start could not be confirmed. It may be running, so it is only being read back and will not be sent again. Ask an operator if this does not clear.";

/** Propose, or find the proposal an interrupted attempt already made, and bind it to the reservation. */
async function bindOperation(row: Row): Promise<{ op: OperationRecord } | { done: ReviewedStep }> {
  let operationId = row.operationId ?? await deps().findOperation(row.workspaceId, storedKey(row));
  let denied: string | undefined;
  if (!operationId) {
    const outcome = await asRequester(row, async (ctx) => {
      if (!ctx) return { refused: "authority_revoked" as const, message: REFUSED.authority_revoked };
      try {
        const broker = await bridgeDeps().broker();
        const proposed = await broker.propose({
          capability: capabilityOf(row),
          scope: { workspaceId: row.workspaceId, projectId: row.projectId, environmentId: row.environmentId },
          input: { revisionId: row.revisionId, deploymentId: row.deploymentId },
          idempotencyKey: proposalKey(row),
        }, principalFromAction(ctx), { via: "ui", cost: { deltaUsdMonthly: row.costDeltaUsd, ...(row.projectedMonthlyUsd === null ? {} : { projectedUsdMonthly: row.projectedMonthlyUsd }) } });
        return { id: proposed.operation.id, denied: proposed.operation.status === "denied" ? proposed.decision.reasons.map((r) => r.message).join(" ") : undefined };
      } catch (error) {
        if (isBrokerError(error) && FINAL_REFUSALS.has(error.code)) return { refused: `proposal_${error.code}`, message: `${error.message}${error.fix ? ` ${error.fix}` : ""}` };
        throw error;
      }
    });
    if ("refused" in outcome) return { done: await advance(row, { step: "release", reason: outcome.refused!, message: safe(outcome.message) }) };
    operationId = outcome.id;
    denied = outcome.denied;
  }
  const bound = await advance(row, { step: "bind", operationId, steps: plannedWorkflowSteps() });
  if (bound !== "bound") return { done: bound };
  if (denied) return { done: await advance(row, { step: "release", reason: "operation_denied", message: safe(denied) }) };
  const op = await readOperation(row, operationId);
  return op ? { op } : { done: await wait(row, "operation_missing", RETRY.approval) };
}

async function dispatchClaimed(row: Row, held: boolean): Promise<ReviewedStep> {
  // First, so that whatever is read below stays true: a consumer whose lease lapsed can no longer claim the operation.
  const guard = await deps().takeGuard(row);
  const known = async () => { const id = row.operationId ?? await deps().findOperation(row.workspaceId, storedKey(row)); return id ? readOperation(row, id) : null; };
  if (row.startAuthorized && row.operationId) {
    // An earlier process got as far as authorizing the start. Only an operation that
    // is still approved proves it never claimed; everything else is read back.
    const op = await readOperation(row, row.operationId);
    if (!op || op.startedAt || !["approved", "queued"].includes(op.status)) return follow(row, op);
    if (row.expired || held) return row.expired ? abandon(row, "hold_expired", REFUSED.hold_expired, op) : wait(row, "dispatch_held", RETRY.held);
  } else if (row.expired) return abandon(row, "hold_expired", REFUSED.hold_expired, await known());
  else if (held) return wait(row, "dispatch_held", RETRY.held);

  // An approved teardown goes first and never waits for a reservation. Once one began, whatever its result, the review no longer holds.
  const teardown = await deps().teardown(row);
  if (teardown.lastBegan !== row.lastTeardown && teardown.lastBegan !== teardown.active) return abandon(row, "target_changed", REFUSED.torn_down, await known());
  if (teardown.active) return wait(row, "teardown_active", RETRY.approval);

  const bound = await bindOperation(row);
  if ("done" in bound) return bound.done;
  const { op } = bound;
  if (op.startedAt || !["approved", "queued", "awaiting_approval", "proposed"].includes(op.status)) return follow(row, op);
  // Both gates are people: the platform operation's own approval, and the environment's approval policy.
  if (op.status === "awaiting_approval" || op.status === "proposed" || (row.requiresApproval && !row.approvedBy)) {
    // Also an operation that was reopened after a restore: it never started, and its new round waits for a person like the first one.
    return wait(row, "awaiting_approval", RETRY.approval);
  }

  let refusal: string | undefined, changed: string | undefined;
  const result = await asRequester(row, async (ctx) => {
    const d = ctx && q.deployment(row.deploymentId);
    if (!ctx || !d) { refusal = ctx ? "target_changed" : "authority_revoked"; return undefined; }
    // The platform's side of the reviewed target: account, binding version and what the connection may do now.
    const env = q.environment(row.environmentId), connectionId = env && q.connection(env.connectionId)?.platformConnectionId;
    if (!env || !connectionId) { refusal = "target_changed"; return undefined; }
    const target = await bridgeDeps().releaseTarget.recheck({ workspaceId: row.workspaceId, projectId: row.projectId, environmentId: row.environmentId, connectionId, region: env.region }, row.reviewedTarget);
    // Only the age of the last permission check: the target is still the reviewed one, and the next check clears it.
    if (!target.ok && target.reason === "permissions_expired") { refusal = target.reason; return undefined; }
    if (!target.ok) { refusal = "target_changed"; changed = `${target.message} Nothing was started.`; return undefined; }
    return beginReservedWorkflow(ctx, d, {
      reservation: reservationIds(row),
      guard, lastTeardown: row.lastTeardown,
      authorize: async () => {
        const verdict = await advanceReviewedDeployment(row, { step: "authorize" });
        if (verdict.outcome === "authorized") return undefined;
        refusal = verdict.outcome === "lost" ? "lost" : verdict.reason ?? "refused";
        return "The deployment reservation no longer allows this start.";
      },
      refused: (code) => { refusal ??= APPROVAL_LAPSED.has(code) ? "approval_lapsed" : code; },
      started: () => undefined, unconfirmed: () => undefined, failed: () => undefined,
    });
  });
  if (refusal === "lost") return "lost";
  // It was approved after the check above. The next pass reads it and decides.
  if (refusal === "environment_teardown") return wait(row, "teardown_active", RETRY.soon);
  if (refusal === "awaiting_approval" || refusal && WAITS.has(refusal)) return wait(row, refusal, RETRY.approval);
  if (refusal === "environment_missing") refusal = "target_changed";
  if (refusal === "authority_revoked" || refusal === "target_changed" || refusal === "approval_lapsed") return abandon(row, refusal, changed ?? REFUSED[refusal], op);
  const after = await readOperation(row, op.id);
  // Refused or deferred before the claim (pause, quota, an unreadable authority): nothing started, try again later.
  if (after && !after.startedAt && ["approved", "queued"].includes(after.status)) {
    log.warn("reviewed deployment start deferred", { scope: "reviewed-dispatch", deploymentId: row.deploymentId, reason: safe(result?.error) });
    return wait(row, (result?.data as { waitReason?: string } | undefined)?.waitReason ?? "start_deferred", RETRY.approval);
  }
  return follow(row, after, result?.ok === true);
}

/* ---------------------------------- pass ---------------------------------- */

export interface ReviewedDispatchResult { claimed: number; dispatched: number; settled: number; released: number; uncertain: number; waiting: number; failed: number; closed: number }
const idle = (): ReviewedDispatchResult => ({ claimed: 0, dispatched: 0, settled: 0, released: 0, uncertain: 0, waiting: 0, failed: 0, closed: 0 });

/**
 * One bounded pass: claim what is due, move each reservation as far as its
 * operation allows, and close operations left behind by a cancellation. Safe to
 * run from any number of processes at once. With `deploymentId`, just that one.
 */
export async function runReviewedDispatch(options: { limit?: number; deploymentId?: string } = {}): Promise<ReviewedDispatchResult> {
  const result = idle();
  if (!isPostgres()) return result;
  const held = cloudDispatchBlock() !== undefined;
  // One at a time, so a lease covers one deployment's work and not a queue in front of it.
  let again: string | undefined;
  const lost = new Set<string>();
  for (let taken = 0; taken < (options.limit ?? 10); taken++) {
    const wanted = again ?? options.deploymentId;
    const [row] = await claimReviewedDeployments({ holder: `reviewed:${randomUUID()}`, dispatch: !held, limit: 1, leaseSeconds: LEASE_SECONDS, ...(wanted ? { deploymentId: wanted } : {}) });
    if (!row) {
      if (!again || options.deploymentId) break;
      again = undefined;
      continue;
    }
    again = undefined;
    result.claimed++;
    let step: ReviewedStep;
    try {
      step = row.state === "claimed" ? await dispatchClaimed(row, held)
        : await follow(row, row.operationId ? await readOperation(row, row.operationId) : null);
    } catch (error) {
      // Unknown progress. Leave the lease to lapse; the next claim reads the operation again.
      step = "failed";
      log.warn("reviewed deployment step did not finish", { scope: "reviewed-dispatch", deploymentId: row.deploymentId, state: row.state, error: error instanceof Error ? error.name : "unknown" });
    }
    if (step === "dispatched" || step === "settled" || step === "released" || step === "uncertain" || step === "waiting" || step === "failed") result[step]++;
    else if (step === "cancelled") result.released++;
    // This process outlived its lease. What the next consumer put off may be possible now, so look once more with a new claim.
    if (step === "lost" && !lost.has(row.deploymentId)) { lost.add(row.deploymentId); again = row.deploymentId; }
    else if (options.deploymentId) break;
  }
  if (!options.deploymentId) result.closed = await closeLeftovers().catch(() => 0);
  return result;
}

/** `uncertain` is final in the ledger as well: nothing claims it again. */
const ended = (status: OperationStatus | undefined): boolean => !status || status === "uncertain" || TERMINAL.has(status);
/** A cancelled or released reservation may leave an unclaimed operation behind. It can never start; end it so nobody approves it. */
async function closeLeftovers(): Promise<number> {
  let closed = 0;
  for (const row of (await readReviewedDeployments({ unclosed: true, limit: 20 })).reservations) {
    try {
      const id = row.operationId ?? await deps().findOperation(row.workspaceId, storedKey(row));
      // An operation that ran and ended is closed too. Anything else is not, and is looked at again.
      if (id && !(await closeOperation(row, id, "The deployment reservation ended before this operation started.")) && !ended((await readOperation(row, id))?.status)) {
        log.warn("an ended reservation still has an open operation", { scope: "reviewed-dispatch", deploymentId: row.deploymentId, operationId: id });
        continue;
      }
      await controlReviewedDeployment({ workspaceId: row.workspaceId, deploymentId: row.deploymentId, actorId: SYSTEM.id }, { command: "operation_closed" });
      closed++;
    } catch (error) {
      log.warn("an ended reservation's operation could not be closed", { scope: "reviewed-dispatch", deploymentId: row.deploymentId, error: error instanceof Error ? error.name : "unknown" });
    }
  }
  return closed;
}

/**
 * Cancel one reservation. A bound operation is ended first, by a compare-and-set
 * that fails once anybody claimed it; only then is the environment given back.
 */
export async function cancelReservation(target: { workspaceId: string; deploymentId: string; actorId: string }): Promise<"cancelled" | "running" | "finished" | "denied"> {
  // Twice, because a consumer can bind the operation between the check and the cancellation.
  for (let attempt = 0; attempt < 2; attempt++) {
    const may = await controlReviewedDeployment(target, { command: "cancel", check: true });
    if (may.outcome === "finished") return "finished";
    if (may.outcome === "started") return "running";
    if (may.outcome !== "allowed") return "denied";
    if (may.operationId) {
      const row = (await readReviewedDeployments({ workspaceId: target.workspaceId, deploymentId: target.deploymentId, limit: 1 })).reservations[0];
      if (!row || !(await closeOperation(row, may.operationId, "Cancelled from deployment controls."))) return "running";
    }
    const done = await controlReviewedDeployment(target, { command: "cancel", ...(may.operationId ? { operationSettled: true } : {}) });
    if (done.outcome === "cancelled") return "cancelled";
    // A consumer saw the ended operation first and recorded the cancellation itself.
    if (done.outcome === "finished") return done.state === "cancelled" ? "cancelled" : "finished";
    if (done.outcome !== "started") return "denied";
  }
  return "running";
}
