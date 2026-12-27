/**
 * The operations ledger: the canonical durable record of every capability
 * execution (`OperationRecord`, `controlplane/types.ts`).
 *
 * Every rule that matters is a database fact, not a convention:
 *  - **Tenancy**: every read/write names `workspace_id` in SQL. A wrong-tenant
 *    id is indistinguishable from a missing one (`null`/`operation_not_found`).
 *  - **Digests are computed here**, from the proposal, so no caller can store a
 *    `proposalDigest` that disagrees with the proposal it claims to describe.
 *  - **Idempotency** is reserved in the same transaction as the insert.
 *  - **Transitions are conditional UPDATEs** (`WHERE status = ANY(from)`): of two
 *    racing writers exactly one gets a row back; the other gets `null` and must
 *    treat that as "someone else moved it".
 *  - **Approval cannot be skipped.** `transition()` refuses to set `running`
 *    (only `claimForExecution` may — it verifies digest, expiry and consumes the
 *    approval) and refuses to set `approved` on an operation that requires
 *    approval (only `approvals.record` may). The database enforces the latter in
 *    the UPDATE's WHERE clause, not just in TypeScript.
 *  - **Terminal is terminal.** No edge leaves `succeeded`, `failed`,
 *    `uncertain`, `rejected`, `denied`, `cancelled`, `expired`.
 *  - **Nothing re-dispatches `uncertain`.** `markUncertainExpired` resolves
 *    running operations whose execution lease lapsed or whose environment lease
 *    was lost; it never queues anything.
 */
import { digest } from "@/lib/controlplane/digest";
import {
  TERMINAL_OPERATION_STATUSES,
  type Lease,
  type OperationProposal,
  type OperationRecord,
  type OperationStatus,
  type Principal,
  type Sql,
} from "@/lib/controlplane/types";
import { ControlStoreError, optionalText, requireText } from "../errors";
import { assertNoSecretValues } from "../secrets";
import { boundedMs, clampLimit, decodeCursor, encodeCursor, json, jsonOrNull, newId, opt, requireDigest, textArray } from "../sql";
import { consumeApprovals, countUnconsumedApprovals, requiredApprovalCount } from "./approval-core";
import { reserve } from "./idempotency";
import { acquire as acquireLease, assertFence, current as currentLease, renew as renewLease, type AcquireLeaseInput } from "./leases";
import { withPlanReview, type ReviewedOperation } from "./operation-review";
import { lockForOperation } from "./ownership-transfers";

/* --------------------------------- rows ------------------------------------ */

export interface OperationRow {
  seq: number;
  id: string;
  workspace_id: string;
  project_id: string | null;
  environment_id: string | null;
  resource_id: string | null;
  capability: string;
  principal: Principal;
  status: OperationStatus;
  proposal: OperationProposal;
  proposal_digest: string;
  input_digest: string;
  plan_digest: string | null;
  policy_decision_id: string | null;
  approval_required: boolean;
  approval_round: number;
  idempotency_key: string | null;
  workflow_id: string | null;
  runner_job_id: string | null;
  lease_scope: string | null;
  fence_token: number | null;
  correlation_id: string;
  result: unknown;
  error: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
  expires_at: string;
}

export const OPERATION_COLUMNS =
  "seq, id, workspace_id, project_id, environment_id, resource_id, capability, principal, status, proposal, proposal_digest, input_digest, plan_digest, policy_decision_id, approval_required, approval_round, idempotency_key, workflow_id, runner_job_id, lease_scope, fence_token, correlation_id, result, error, created_at, updated_at, started_at, finished_at, expires_at";

// Creation also supports pre-round schemas; only this constant enters SQL text.
const OPERATION_CREATE_COLUMNS = OPERATION_COLUMNS.replace(", approval_round", "");

export function toOperation(row: OperationRow): ReviewedOperation {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    projectId: opt(row.project_id),
    environmentId: opt(row.environment_id),
    resourceId: opt(row.resource_id),
    capability: row.capability,
    principal: row.principal,
    status: row.status,
    proposal: row.proposal,
    proposalDigest: row.proposal_digest,
    inputDigest: row.input_digest,
    planDigest: opt(row.plan_digest),
    policyDecisionId: opt(row.policy_decision_id),
    approvalRequired: row.approval_required,
    approvalRound: row.approval_round,
    idempotencyKey: opt(row.idempotency_key),
    workflowId: opt(row.workflow_id),
    runnerJobId: opt(row.runner_job_id),
    leaseScope: opt(row.lease_scope),
    fenceToken: opt(row.fence_token),
    correlationId: row.correlation_id,
    result: opt(row.result),
    error: opt(row.error),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    startedAt: opt(row.started_at),
    finishedAt: opt(row.finished_at),
    expiresAt: row.expires_at,
  };
}

/* ---------------------------- what last ran there --------------------------- */

/**
 * A restore had to judge the operation `alias`: the time that was lost may hold its claim, its start or its end, so what the
 * ledger lacks about it proves nothing. `alias` is an SQL alias the caller wrote, never a value.
 */
export const judgedByRestoreSql = (alias: string): string =>
  `exists (select 1 from platform.recovery_items judged where judged.workspace_id = ${alias}.workspace_id and judged.kind = 'operation' and judged.ref = ${alias}.id)`;

/**
 * The revision of the latest deployment that ran in an environment, or may have in time that a restore lost, whatever its outcome, as one scalar subquery over SQL
 * expressions the caller wrote (never values). One that recorded resources wins over a later one that recorded none: only
 * the first can have made anything. Rows count when `deleted` too, so the answer holds while a teardown is being confirmed.
 */
export const attemptedRevisionSql = (workspace: string, environment: string): string => `(select attempt.proposal->'input'->>'revisionId' from platform.operations attempt
  where attempt.workspace_id = ${workspace} and attempt.environment_id = ${environment} and (attempt.started_at is not null or ${judgedByRestoreSql("attempt")})
    and attempt.capability in ('infrastructure.apply', 'deployment.deploy', 'deployment.rollback') and attempt.proposal->'input'->>'revisionId' <> ''
  order by exists (select 1 from platform.resources made where made.workspace_id = attempt.workspace_id
      and made.environment_id = attempt.environment_id and made.revision_id = attempt.proposal->'input'->>'revisionId') desc,
    coalesce(attempt.started_at, attempt.created_at) desc, attempt.seq desc limit 1)`;

const ATTEMPTED_REVISION = attemptedRevisionSql("$1", "$2");

/** Null when no deployment ever ran there. Read from the ledger alone; the revision is the caller's to load and to check. */
export async function latestAttemptedRevision(sql: Sql, workspaceId: string, environmentId: string): Promise<string | null> {
  const rows = await sql.query<{ revision_id: string | null }>(`select ${ATTEMPTED_REVISION} as revision_id`,
    [requireText("workspaceId", workspaceId), requireText("environmentId", environmentId)]);
  return rows[0]?.revision_id ?? null;
}

/* ------------------------- teardowns of an environment ------------------------- */

/** What the ledger says about the teardowns of one environment. Operation ids, so a caller can compare them without comparing clocks. */
export interface EnvironmentTeardown {
  /** One that a person approved, or that runs. It ends by itself: an approval that nobody used expires. */
  active: string | null;
  /** The latest one that ever began, however it ended. Whatever was read before it may no longer be there. */
  lastBegan: string | null;
  /** One whose result nobody could confirm, with no change confirmed since. One that provably was never sent changed nothing and is not among them. */
  unconfirmed: string | null;
}
const TEARDOWN_JUDGED_BY_RESTORE = judgedByRestoreSql("t");
export async function environmentTeardown(sql: Sql, workspaceId: string, environmentId: string): Promise<EnvironmentTeardown> {
  const rows = await sql.query<{ active: string | null; last_began: string | null; unconfirmed: string | null }>(
    `with teardown as (select * from platform.operations where workspace_id = $1 and environment_id = $2 and capability = 'infrastructure.destroy')
     select (select t.id from teardown t where t.status = 'running' or (t.expires_at > clock_timestamp()
                and (t.status in ('approved','queued') or (t.status = 'awaiting_approval' and t.started_at is not null))) order by t.seq limit 1) as active,
            (select t.id from teardown t where t.started_at is not null order by t.started_at desc, t.seq desc limit 1) as last_began,
            (select t.id from teardown t where t.status = 'uncertain'
              and (${TEARDOWN_JUDGED_BY_RESTORE} or not exists (select 1 from platform.workflow_start_intents s where s.workspace_id = t.workspace_id and s.operation_id = t.id and s.phase = 'prepared'))
              and not exists (select 1 from platform.operations later
                where later.workspace_id = $1 and later.environment_id = $2 and later.status = 'succeeded' and later.started_at > t.started_at
                  and later.capability in ('infrastructure.destroy', 'infrastructure.apply', 'deployment.deploy', 'deployment.rollback')) order by t.seq desc limit 1) as unconfirmed`,
    [requireText("workspaceId", workspaceId), requireText("environmentId", environmentId)]);
  return { active: rows[0].active, lastBegan: rows[0].last_began, unconfirmed: rows[0].unconfirmed };
}

/**
 * Refuses a claim once a teardown of its environment is approved or began after the one the caller knows of. The teardowns that
 * could still be approved or claimed are locked first, so whichever of the two commits first is seen by the other.
 */
async function assertNoTeardownSince(tx: Sql, workspaceId: string, id: string, last: string | null): Promise<void> {
  const target = await tx.query<{ environment_id: string | null }>("select environment_id from platform.operations where workspace_id = $1 and id = $2", [workspaceId, id]);
  const environmentId = target[0]?.environment_id;
  if (!environmentId) throw new ControlStoreError("invalid_state", "This operation names no environment whose teardowns could be checked.", { id });
  await tx.query(`select id from platform.operations where workspace_id = $1 and environment_id = $2 and capability = 'infrastructure.destroy'
    and status in ('awaiting_approval','approved','queued') order by seq for share`, [workspaceId, environmentId]);
  const found = await environmentTeardown(tx, workspaceId, environmentId);
  if (found.active || found.lastBegan !== last)
    throw new ControlStoreError("conflict", "A teardown of this environment was approved or began after this change was reviewed.", { id, reason: "environment_teardown" });
}

/* ------------------------------ state machine ------------------------------ */

/**
 * Legal edges. `running` is reachable only through `claimForExecution`;
 * `approved` from `awaiting_approval` only through `approvals.record`; both are
 * enforced below. Running suspension is owned by `operations-execution` so it
 * cannot omit the new approval round or claim cleanup. Terminal statuses have
 * no outgoing edge.
 */
export const ALLOWED_TRANSITIONS: Readonly<Record<OperationStatus, readonly OperationStatus[]>> = {
  proposed: ["awaiting_approval", "approved", "denied", "cancelled", "expired"],
  awaiting_approval: ["approved", "rejected", "cancelled", "expired"],
  approved: ["queued", "running", "denied", "cancelled", "expired"],
  queued: ["running", "cancelled", "expired"],
  running: ["awaiting_approval", "succeeded", "failed", "uncertain", "cancelled"],
  rejected: [],
  denied: [],
  succeeded: [],
  failed: [],
  uncertain: [],
  cancelled: [],
  expired: [],
};

const isTerminal = (status: OperationStatus): boolean => TERMINAL_OPERATION_STATUSES.includes(status);

/* --------------------------------- create ---------------------------------- */

export const DEFAULT_OPERATION_TTL_MS = 24 * 60 * 60 * 1000;

export interface CreateOperationInput {
  workspaceId: string;
  principal: Principal;
  proposal: OperationProposal;
  /** initial status; the policy decision usually decides it (default `proposed`) */
  status?: "proposed" | "awaiting_approval" | "approved" | "denied";
  approvalRequired?: boolean;
  policyDecisionId?: string;
  correlationId?: string;
  workflowId?: string;
  /** how long the proposal (and any approval of it) stays valid; default 24 h, 1 min – 7 days */
  ttlMs?: number;
  /** supply to make the create idempotent (per workspace) */
  idempotencyKey?: string;
  /** default: digest of { capability, scope, input, principal id } */
  requestHash?: string;
  /** default: `op_<uuid>` */
  id?: string;
}

export interface CreateOperationResult {
  operation: OperationRecord;
  /** false when an earlier request with the same idempotency key + hash already created it */
  created: boolean;
}

export async function create(sql: Sql, input: CreateOperationInput): Promise<CreateOperationResult> {
  const workspaceId = requireText("workspaceId", input.workspaceId);
  const { proposal, principal } = input;
  if (proposal.scope.workspaceId !== workspaceId)
    throw new ControlStoreError("tenant_mismatch", "The proposal's scope names a different workspace than the operation.", { field: "scope.workspaceId" });
  requireText("principal.id", principal.id);
  const capability = requireText("capability", proposal.capability, 128);
  const status = input.status ?? "proposed";
  const approvalRequired = input.approvalRequired ?? status === "awaiting_approval";
  if (status === "approved" && approvalRequired)
    throw new ControlStoreError("invalid_state", "An operation that requires approval cannot be created already approved.");
  assertNoSecretValues(proposal, "proposal");

  const proposalDigest = digest(proposal);
  const inputDigest = digest(proposal.input ?? null);
  const id = input.id ?? newId("op");
  const correlationId = input.correlationId ?? newId("corr");
  const ttl = boundedMs("ttlMs", input.ttlMs ?? DEFAULT_OPERATION_TTL_MS, 60_000, 7 * 24 * 60 * 60 * 1000);
  const idempotencyKey = optionalText("idempotencyKey", input.idempotencyKey, 200);

  return sql.tx(async (tx) => {
    if (idempotencyKey) {
      const reservation = await reserve(tx, {
        workspaceId,
        key: idempotencyKey,
        requestHash: input.requestHash ?? digest({ capability, scope: proposal.scope, input: proposal.input ?? null, principal: principal.id }),
        operationId: id,
      });
      if (reservation.state === "replay") {
        const existing = reservation.operationId ? await get(tx, workspaceId, reservation.operationId) : null;
        if (!existing) throw new ControlStoreError("conflict", "The idempotency key is bound to an operation that no longer exists.", { key: idempotencyKey });
        return { operation: existing, created: false };
      }
    }
    const rows = await tx.query<OperationRow>(
      `insert into platform.operations (
         id, workspace_id, project_id, environment_id, resource_id, capability, principal, status,
         proposal, proposal_digest, input_digest, plan_digest, policy_decision_id, approval_required,
         idempotency_key, workflow_id, correlation_id, expires_at, finished_at)
       values ($1, $2, $3, $4, $5, $6, $7::text::jsonb, $8::text, $9::text::jsonb, $10, $11, $12, $13, $14::boolean, $15, $16, $17,
         clock_timestamp() + ($18::bigint * interval '1 millisecond'),
         case when $8::text = 'denied' then clock_timestamp() else null end)
       returning ${OPERATION_CREATE_COLUMNS},
         coalesce((to_jsonb(operations)->>'approval_round')::integer, 0) as approval_round`,
      [
        id,
        workspaceId,
        proposal.scope.projectId ?? null,
        proposal.scope.environmentId ?? null,
        proposal.scope.resourceId ?? null,
        capability,
        json(principal),
        status,
        json(proposal),
        proposalDigest,
        inputDigest,
        proposal.planDigest ?? null,
        input.policyDecisionId ?? null,
        approvalRequired,
        idempotencyKey ?? null,
        input.workflowId ?? null,
        correlationId,
        ttl,
      ]
    );
    return { operation: toOperation(rows[0]), created: true };
  });
}

/* ---------------------------------- reads ---------------------------------- */

export async function get(sql: Sql, workspaceId: string, id: string): Promise<OperationRecord | null> {
  const rows = await sql.query<OperationRow>(
    `select ${OPERATION_COLUMNS} from platform.operations where workspace_id = $1 and id = $2`,
    [requireText("workspaceId", workspaceId), requireText("id", id)]
  );
  return rows.length ? withPlanReview(sql, toOperation(rows[0])) : null;
}

/**
 * Trusted worker/system lookup only. Never expose this on a tenant request
 * path: unlike `get`, it deliberately crosses workspaces because workflow
 * activities receive only an operation id. All subsequent calls must use the
 * returned record's workspaceId.
 */
export async function getForSystem(sql: Sql, id: string): Promise<OperationRecord | null> {
  const rows = await sql.query<OperationRow>(
    `select ${OPERATION_COLUMNS} from platform.operations where id = $1`,
    [requireText("id", id)]
  );
  return rows.length ? toOperation(rows[0]) : null;
}

export interface OperationFilters {
  status?: OperationStatus | readonly OperationStatus[];
  projectId?: string;
  environmentId?: string;
  resourceId?: string;
  capability?: string;
  correlationId?: string;
  /** the requesting principal's id */
  principalId?: string;
}

export interface Page {
  limit?: number;
  /** opaque; from a previous page's `nextCursor` */
  cursor?: string;
}

export interface OperationPage {
  items: OperationRecord[];
  nextCursor?: string;
}

/** Newest first. Bounded (default 50, max 500). Always filtered by workspace in SQL. */
export async function list(sql: Sql, workspaceId: string, filters: OperationFilters = {}, page: Page = {}): Promise<OperationPage> {
  const limit = clampLimit(page.limit);
  const params: unknown[] = [requireText("workspaceId", workspaceId)];
  const where: string[] = ["workspace_id = $1"];
  const add = (clause: (n: number) => string, value: unknown): void => {
    params.push(value);
    where.push(clause(params.length));
  };
  if (filters.status !== undefined) {
    const statuses = Array.isArray(filters.status) ? filters.status : [filters.status];
    add((n) => `status = any($${n}::text[])`, textArray(statuses as readonly string[]));
  }
  if (filters.projectId) add((n) => `project_id = $${n}`, filters.projectId);
  if (filters.environmentId) add((n) => `environment_id = $${n}`, filters.environmentId);
  if (filters.resourceId) add((n) => `resource_id = $${n}`, filters.resourceId);
  if (filters.capability) add((n) => `capability = $${n}`, filters.capability);
  if (filters.correlationId) add((n) => `correlation_id = $${n}`, filters.correlationId);
  if (filters.principalId) add((n) => `principal ->> 'id' = $${n}`, filters.principalId);
  const after = decodeCursor(page.cursor);
  if (after !== undefined) add((n) => `seq < $${n}::bigint`, after);
  params.push(limit + 1);
  const rows = await sql.query<OperationRow>(
    `select ${OPERATION_COLUMNS} from platform.operations
      where ${where.join(" and ")} order by seq desc limit $${params.length}::bigint`,
    params
  );
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit);
  return { items: items.map(toOperation), nextCursor: hasMore ? encodeCursor(items[items.length - 1].seq) : undefined };
}

/* ------------------------------- transitions -------------------------------- */

export interface OperationPatch {
  /** may only be set while leaving `proposed` */
  policyDecisionId?: string;
  /** may only be raised (false to true), and only while leaving `proposed` */
  approvalRequired?: boolean;
  workflowId?: string;
  runnerJobId?: string;
  /** set once: an existing plan digest is never replaced */
  planDigest?: string;
  result?: unknown;
  error?: string;
}

export interface TransitionInput {
  workspaceId: string;
  id: string;
  from: readonly OperationStatus[];
  to: OperationStatus;
  patch?: OperationPatch;
  /**
   * The environment-lease fence of the writer. When given, the lease is asserted
   * live in the same transaction (`LeaseLostError` otherwise) and the row's
   * recorded fence must equal it, so a writer that lost the lease — or never
   * held the one the operation was claimed under — changes nothing.
   */
  fence?: { scope: string; fenceToken: number };
}

/**
 * Conditional status change. Returns the updated row, or `null` when the
 * operation is missing, belongs to another workspace, is not in one of the
 * `from` statuses (someone else moved it), or is expired and `to` is not a
 * terminal status.
 */
export async function transition(sql: Sql, input: TransitionInput): Promise<OperationRecord | null> {
  const workspaceId = requireText("workspaceId", input.workspaceId);
  const id = requireText("id", input.id);
  if (input.from.length === 0) throw new ControlStoreError("invalid_input", "transition needs at least one `from` status.");
  for (const f of input.from)
    if (!ALLOWED_TRANSITIONS[f].includes(input.to))
      throw new ControlStoreError("invalid_state", `Illegal operation transition ${f} to ${input.to}.`, { from: f, to: input.to });
  if (input.to === "running")
    throw new ControlStoreError("invalid_state", "An operation becomes running only through claimForExecution (it verifies the digest and consumes the approval).");
  if (input.to === "awaiting_approval" && input.from.includes("running"))
    throw new ControlStoreError("invalid_state", "A running operation is suspended only through suspendForApproval (it opens a fresh approval round and clears the claim).");
  if (input.to === "approved" && input.from.includes("awaiting_approval"))
    throw new ControlStoreError("invalid_state", "An operation awaiting approval is approved only by approvals.record.");
  const patch = input.patch ?? {};
  if ((patch.policyDecisionId !== undefined || patch.approvalRequired !== undefined) && input.from.some((f) => f !== "proposed"))
    throw new ControlStoreError("invalid_input", "policyDecisionId and approvalRequired may only be set while leaving `proposed`.");
  if (patch.result !== undefined) assertNoSecretValues(patch.result, "result");
  if (patch.error !== undefined) {
    if (patch.error.length > 4000) throw new ControlStoreError("invalid_input", "error is too long (max 4000 characters).");
    assertNoSecretValues(patch.error, "error");
  }
  if (patch.planDigest !== undefined) requireDigest("planDigest", patch.planDigest);

  const run = async (tx: Sql): Promise<OperationRecord | null> => {
    if (input.fence) await assertFence(tx, input.fence.scope, input.fence.fenceToken);
    const terminal = isTerminal(input.to);
    const rows = await tx.query<OperationRow>(
      `update platform.operations set
         status             = $4::text,
         updated_at         = clock_timestamp(),
         policy_decision_id = coalesce($5::text, policy_decision_id),
         workflow_id        = coalesce($6::text, workflow_id),
         runner_job_id      = coalesce($7::text, runner_job_id),
         plan_digest        = coalesce(plan_digest, $8::text),
         result             = coalesce($9::text::jsonb, result),
         error              = coalesce($10::text, error),
         approval_required  = approval_required or $11::boolean,
         finished_at        = case when $12::boolean then clock_timestamp() else finished_at end,
         lease_holder       = case when $12::boolean then null else lease_holder end,
         lease_until        = case when $12::boolean then null else lease_until end
       where workspace_id = $1 and id = $2
         and status = any($3::text[])
         and ($4::text <> 'approved' or approval_required = false)
         and ($12::boolean or expires_at > clock_timestamp())
         and ($13::text is null or (lease_scope = $13::text and fence_token = $14::bigint))
       returning ${OPERATION_COLUMNS}`,
      [
        workspaceId,
        id,
        textArray(input.from as readonly string[]),
        input.to,
        patch.policyDecisionId ?? null,
        patch.workflowId ?? null,
        patch.runnerJobId ?? null,
        patch.planDigest ?? null,
        jsonOrNull(patch.result),
        patch.error ?? null,
        patch.approvalRequired ?? false,
        terminal,
        input.fence?.scope ?? null,
        input.fence?.fenceToken ?? null,
      ]
    );
    return rows.length ? toOperation(rows[0]) : null;
  };
  return input.fence ? sql.tx(run) : run(sql);
}

/* --------------------------- claim for execution ---------------------------- */

export interface ClaimInput {
  workspaceId: string;
  id: string;
  /** the digest the executor was told to run; must equal the stored proposal digest */
  expectedDigest: string;
  /** the worker/process claiming it (recorded as the execution lease holder) */
  holder: string;
  /** execution heartbeat window (default 60 s); renew with `heartbeat` */
  leaseMs?: number;
  /** the environment lease this execution runs under; asserted live in the same transaction */
  lease?: { scope: string; fenceToken: number };
  /** a second lease that decides who may claim, asserted live in the same transaction and not recorded on the operation */
  guard?: { scope: string; fenceToken: number };
  /** the latest teardown of this environment that the caller knows of (null: none). Any other one, begun or approved, refuses the claim in the same transaction */
  lastTeardown?: string | null;
  /** when given, the approval(s) must have been granted under exactly this policy bundle */
  expectedPolicyVersion?: string;
}

/**
 * The single-use gate to execution. In ONE transaction: lock the operation,
 * require `approved` (or `queued`), require the stored digest to equal
 * `expectedDigest`, require it not expired, assert the environment lease (when
 * given), consume the approval(s) if approval was required — each approval row
 * exactly once — and set `running` with the execution lease.
 *
 * Any failed check throws a typed `ControlStoreError` and changes nothing (the
 * approval stays unconsumed). Of two concurrent claimants, the second finds the
 * operation `running` and gets `invalid_state`.
 */
export async function claimForExecution(sql: Sql, input: ClaimInput): Promise<OperationRecord> {
  const workspaceId = requireText("workspaceId", input.workspaceId);
  const id = requireText("id", input.id);
  const expectedDigest = requireDigest("expectedDigest", input.expectedDigest);
  const holder = requireText("holder", input.holder);
  const leaseMs = boundedMs("leaseMs", input.leaseMs ?? 60_000, 1000, 24 * 60 * 60 * 1000);
  const lease = input.lease ? { scope: input.lease.scope, fenceToken: input.lease.fenceToken } : undefined;
  const guard = input.guard ? { scope: input.guard.scope, fenceToken: input.guard.fenceToken } : undefined;
  const lastTeardown = input.lastTeardown;
  const expectedPolicyVersion = input.expectedPolicyVersion;

  return sql.tx(async (tx) => {
    if (guard) await assertFence(tx, guard.scope, guard.fenceToken);
    // Before this operation's own row, so that a teardown being claimed at the same time never waits for this claim while this one waits for it.
    if (lastTeardown !== undefined) await assertNoTeardownSince(tx, workspaceId, id, lastTeardown);
    // Live fence first: all fenced writers retain the same lock order. A stale fence takes failure priority.
    if (lease) await assertFence(tx, lease.scope, lease.fenceToken);
    const locked = await tx.query<OperationRow & { is_expired: boolean; is_stale: boolean }>(
      `select ${OPERATION_COLUMNS}, (expires_at <= clock_timestamp()) as is_expired, (recovery_epoch < platform.current_recovery_epoch()) as is_stale
         from platform.operations where workspace_id = $1 and id = $2 for update`,
      [workspaceId, id]
    );
    if (locked.length === 0) throw new ControlStoreError("operation_not_found", "Operation not found.", { id });
    const op = locked[0];
    if (op.status !== "approved" && op.status !== "queued")
      throw new ControlStoreError("invalid_state", `Operation is ${op.status}; only an approved or queued operation can be claimed for execution.`, { id, status: op.status });
    if (op.proposal_digest !== expectedDigest)
      throw new ControlStoreError("digest_mismatch", "The digest to execute does not match the reviewed proposal digest.", { id });
    if (op.is_expired) throw new ControlStoreError("operation_expired", "The operation expired before it could be executed.", { id });
    // PROD-OPS-04: a row written before the latest restore is not authority to run. An operator reopens it
    // (recovery decision `resume`), which opens a fresh approval round in the current epoch.
    if (op.is_stale)
      throw new ControlStoreError("invalid_state", "This operation predates a restore (the recovery epoch changed) and needs an operator decision before it can run.", { id, reason: "recovery_epoch_stale" });

    const ownershipRows = await lockForOperation(tx, workspaceId, id);

    if (op.approval_required) {
      const required = await requiredApprovalCount(tx, workspaceId, op.policy_decision_id);
      const consumed = await consumeApprovals(tx, {
        workspaceId,
        operationId: id,
        proposalDigest: expectedDigest,
        expectedPolicyVersion: expectedPolicyVersion,
      });
      if (consumed.length < required) {
        // A wrong policy bundle is a different remedy (re-approve) from no approval at all.
        const others = expectedPolicyVersion ? await countUnconsumedApprovals(tx, { workspaceId, operationId: id, proposalDigest: expectedDigest }) : 0;
        if (others > 0)
          throw new ControlStoreError("policy_changed", "The approval was granted under a different policy bundle; the operation must be re-approved.", { id, required });
        throw new ControlStoreError("approval_required", "No unconsumed, unexpired approval covers this operation.", { id, required, available: consumed.length });
      }
    }

    // An absent ownership guard retains the original fixed claim SQL: older
    // supported schema fixtures do not contain the later transfer relation.
    // Every non-null result, including [], keeps the complete guarded query.
    const rows = ownershipRows === null
      ? await tx.query<OperationRow>(
      `update platform.operations set
         status = 'running', started_at = clock_timestamp(), updated_at = clock_timestamp(),
         lease_holder = $3, lease_until = clock_timestamp() + ($4::bigint * interval '1 millisecond'),
         lease_scope = $5::text, fence_token = $6::bigint
       where workspace_id = $1 and id = $2 and status in ('approved','queued')
       returning ${OPERATION_COLUMNS}`,
      [workspaceId, id, holder, leaseMs, lease?.scope ?? null, lease?.fenceToken ?? null]
    )
      : await tx.query<OperationRow>(
      `update platform.operations set
         status = 'running', started_at = clock_timestamp(), updated_at = clock_timestamp(),
         lease_holder = $3, lease_until = clock_timestamp() + ($4::bigint * interval '1 millisecond'),
         lease_scope = $5::text, fence_token = $6::bigint
       where workspace_id = $1 and id = $2 and status in ('approved','queued')
         and ($7::text[] is null or (expires_at > clock_timestamp()
           and ($5::text is null or exists (select 1 from platform.leases l
             where l.scope=$5 and l.fence_token=$6 and l.expires_at>clock_timestamp() and l.released_at is null))))
         and not exists (select 1 from unnest($7::text[]) selected(id) where not exists (
           select 1 from platform.ownership_transfers t where t.id=selected.id
             and t.workspace_id=$1 and t.environment_id=platform.operations.environment_id
             and t.revoked_at is null and (t.expires_at is null or t.expires_at>clock_timestamp())))
       returning ${OPERATION_COLUMNS}`,
      [workspaceId, id, holder, leaseMs, lease?.scope ?? null, lease?.fenceToken ?? null, textArray(ownershipRows)]
    );
    if (rows.length === 0) {
      if (ownershipRows !== null) throw new ControlStoreError("conflict", "Current field ownership or execution validity changed before claim.", { reason: "field_ownership_conflict" });
      throw new ControlStoreError("invalid_state", "Operation changed while being claimed.", { id });
    }
    return toOperation(rows[0]);
  });
}

/** Acquire and bind a running worker's environment lease in the same transaction. */
export async function acquireExecutionLease(sql: Sql, input: AcquireLeaseInput & { operation: { id: string; proposalDigest: string } }): Promise<Lease | null> {
  const requested={...input,workspaceId:requireText("workspaceId",input.workspaceId),scope:requireText("scope",input.scope,256),
    holder:requireText("holder",input.holder,256),ttlMs:boundedMs("ttlMs",input.ttlMs,1,24*60*60*1000),operation:Object.freeze({...input.operation})};
  return sql.tx(async tx=>{
    const lockOwned=()=>tx.query("select scope from platform.leases where workspace_id=$1 and scope=$2 for update",[requested.workspaceId,requested.scope]);
    if(!(await lockOwned()).length) {
      // Reserve only a new scope. A NULL/foreign tenant row cannot be adopted;
      // a concurrent owning insert is locked and revalidated before any retry.
      const fresh=await tx.query<{scope:string;holder:string;fence_token:number;acquired_at:string;expires_at:string}>(
        `insert into platform.leases (scope,workspace_id,holder,fence_token,acquired_at,renewed_at,expires_at,released_at)
          values ($2,$1,$3,platform.recovery_fence_floor(),clock_timestamp(),clock_timestamp(),clock_timestamp()+($4::bigint * interval '1 millisecond'),null)
          on conflict (scope) do nothing returning scope,holder,fence_token,acquired_at,expires_at`,
        [requested.workspaceId,requested.scope,requested.holder,requested.ttlMs]);
      if(fresh[0]) {
        const row=fresh[0],lease:Lease={scope:row.scope,holder:row.holder,fenceToken:row.fence_token,acquiredAt:row.acquired_at,expiresAt:row.expires_at};
        await bindExecutionLease(tx,{workspaceId:requested.workspaceId,id:requested.operation.id,
          expectedDigest:requested.operation.proposalDigest,lease});
        return lease;
      }
      if(!(await lockOwned()).length)throw new ControlStoreError("tenant_mismatch","The environment lease is unavailable for this workspace.");
    }
    const current=await currentLease(tx,requested.scope);
    // A lost acknowledgement must not replace the fence already bound
    // to this exact worker/operation. Plain and reconcile leases still increment.
    const lease=current?.holder===requested.holder
      ? await renewLease(tx,current,requested.ttlMs)
      : await acquireLease(tx,requested);
    if(!lease)return null;
    await bindExecutionLease(tx,{workspaceId:requested.workspaceId,id:requested.operation.id,
      expectedDigest:requested.operation.proposalDigest,lease});
    return lease;
  });
}

/** Attach a real worker's live environment fence once; this neither claims nor consumes approvals. */
export async function bindExecutionLease(sql: Sql, input: { workspaceId: string; id: string; expectedDigest: string; lease: { scope: string; holder: string; fenceToken: number } }): Promise<void> {
  const workspaceId=requireText("workspaceId",input.workspaceId),id=requireText("id",input.id),expectedDigest=requireDigest("expectedDigest",input.expectedDigest);
  const lease=Object.freeze({scope:requireText("scope",input.lease.scope,256),holder:requireText("holder",input.lease.holder,256),fenceToken:input.lease.fenceToken});
  const refuse=():never=>{throw new ControlStoreError("invalid_state","The running workflow claim cannot bind this environment lease.");};
  if(!Number.isSafeInteger(lease.fenceToken) || lease.fenceToken<1 || !lease.holder.endsWith(`:${id}`)
    || !/^worker:[A-Za-z0-9._-]{1,64}$/.test(lease.holder.slice(0,-id.length-1)))refuse();
  await sql.tx(async tx=>{
    // The acquisition transaction already holds this row; direct calls retain
    // the same fence -> operation lock order as every fenced writer.
    await assertFence(tx,lease.scope,lease.fenceToken);
    await tx.query("select id from platform.operations where workspace_id=$1 and id=$2 for update",[workspaceId,id]);
    const bound=await tx.query(`update platform.operations o set lease_scope=$4,fence_token=$5,updated_at=clock_timestamp()
      where o.workspace_id=$1 and o.id=$2 and o.status='running' and o.proposal_digest=$3
        and o.environment_id is not null and $4='env:' || o.environment_id
        and o.lease_holder='workflow:' || o.id and o.lease_until>clock_timestamp() and o.expires_at>clock_timestamp()
        and ((o.lease_scope is null and o.fence_token is null) or (o.lease_scope=$4 and o.fence_token=$5))
        and exists(select 1 from platform.leases l where l.scope=$4 and l.workspace_id=$1 and l.holder=$6 and l.fence_token=$5
          and l.expires_at>clock_timestamp() and l.released_at is null)
      returning o.id`,[workspaceId,id,expectedDigest,lease.scope,lease.fenceToken,lease.holder]);
    if(bound.length!==1)refuse();
  });
}

/** Extend a running operation's execution lease. False when it is no longer running under `holder` (or the lease already lapsed). */
export async function heartbeat(sql: Sql, input: { workspaceId: string; id: string; holder: string; leaseMs?: number }): Promise<boolean> {
  const leaseMs = boundedMs("leaseMs", input.leaseMs ?? 60_000, 1000, 24 * 60 * 60 * 1000);
  const rows = await sql.query<{ id: string }>(
    `update platform.operations
        set lease_until = clock_timestamp() + ($4::bigint * interval '1 millisecond'), updated_at = clock_timestamp()
      where workspace_id = $1 and id = $2 and status = 'running' and lease_holder = $3 and lease_until > clock_timestamp()
      returning id`,
    [requireText("workspaceId", input.workspaceId), requireText("id", input.id), requireText("holder", input.holder), leaseMs]
  );
  return rows.length > 0;
}

/* ------------------------------ reconciliation ------------------------------ */

/**
 * Resolve running operations whose execution lease lapsed, or whose recorded
 * environment lease is gone (expired, released or taken over): outcome unknown,
 * so `uncertain` — terminal for automation, never re-dispatched. Cross-tenant by
 * design (a system reconciler); every returned record carries its workspace.
 */
export async function markUncertainExpired(sql: Sql, limit = 100): Promise<OperationRecord[]> {
  const rows = await sql.query<OperationRow>(
    `update platform.operations set
       status = 'uncertain', finished_at = clock_timestamp(), updated_at = clock_timestamp(),
       error = coalesce(error, 'The executor stopped reporting (execution or environment lease lost); whether the change was applied is unknown.'),
       lease_holder = null, lease_until = null
     where id in (
       select o.id from platform.operations o
        where o.status = 'running'
          and (o.lease_until is null or o.lease_until <= clock_timestamp()
               or (o.lease_scope is not null and not exists (
                     select 1 from platform.leases l
                      where l.scope = o.lease_scope and l.fence_token = o.fence_token
                        and l.expires_at > clock_timestamp() and l.released_at is null)))
        order by o.seq
        limit $1::bigint
        for update skip locked)
     returning ${OPERATION_COLUMNS}`,
    [clampLimit(limit, 100, 1000)]
  );
  return rows.map(toOperation);
}

/** Expire proposals nobody acted on in time (pre-execution statuses past `expires_at`). */
export async function expireOverdue(sql: Sql, limit = 100): Promise<OperationRecord[]> {
  const rows = await sql.query<OperationRow>(
    `update platform.operations set status = 'expired', finished_at = clock_timestamp(), updated_at = clock_timestamp()
     where id in (
       select id from platform.operations
        where status in ('proposed','awaiting_approval','approved','queued') and expires_at <= clock_timestamp()
        order by expires_at limit $1::bigint for update skip locked)
     returning ${OPERATION_COLUMNS}`,
    [clampLimit(limit, 100, 1000)]
  );
  return rows.map(toOperation);
}
