/**
 * The typed action registry — Zenith's backbone.
 *
 * Every meaningful mutation in the product is an Action: the UI calls
 * actions, the REST API calls actions, and the Navigator agent calls the
 * SAME actions. Each action supports plan (readable preview + cost/risk),
 * execute (idempotent, audited), and optional undo.
 *
 * Agentic control is therefore architected from day one; the agent surface
 * ships last, but it will have nothing to learn that the UI doesn't already do.
 *
 * Concrete actions live in src/lib/actions/defs/.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { z } from "zod";
import { withMutationGate } from "./mutation-gate";
import { appendAuditAsync, db, flushPendingAsync, isPostgres, save } from "@/lib/db/store";
import { id, type Actor, type AutonomyLevel } from "@/lib/domain/types";
import { membershipPolicy } from "@/lib/auth/policy";
import { WORKSPACE_ROLE_RANK, type WorkspaceRole } from "@/lib/domain/roles";
import { redactAuditText } from "@/lib/audit/redact";

export interface ActionContext {
  workspaceId: string;
  projectId?: string;
  environmentId?: string;
  actor: Actor;
  /** Set by the authenticated integration coordinator, never read from action input. */
  integration?: { operationId: string; clientId: string; proposalDigest: string };
  /** effective autonomy level when actor.type === "navigator" */
  autonomy?: AutonomyLevel;
}

export type Risk = "low" | "medium" | "high";
/** Re-exported from the shared, browser-safe rank table. */
export type Role = WorkspaceRole;
export { WORKSPACE_ROLE_RANK, roleReaches, roleShortfall } from "@/lib/domain/roles";

export interface ActionPlan {
  /** one-sentence, human-readable statement of what will happen */
  summary: string;
  /** bullet-level detail lines */
  details: string[];
  costDeltaUsd: number;
  risk: Risk;
  /** advisory only — things worth knowing that do NOT stop the action */
  warnings: string[];
  /** true when policy requires a human to approve before execute */
  requiresApproval: boolean;
  /**
   * Set when `execute` would refuse this exact input: the reason AND the fix,
   * in prose. A surface that renders a plan MUST disable its confirm control
   * when this is present and show this string — that is what stops a button
   * from being a dead control. Absent means execute is expected to run.
   */
  blocked?: string;
  /** Opaque snapshot the guided deployment reviewed; not a grant or proof of application. */
  reviewedDeployment?: { token: string };
  /** Environment record intent only. Does not grant placement, provider access, or deployment. */
  reviewedTargetChange?: { token: string; current?: {label:string;region?:string}; proposed: {label:string;region?:string} };
  reviewedEnvironmentCreate?: { name: string; token: string; targetLabel: string; region: string };
  /** Safe structured consequences for the draft-variable review. Never contains a value,
   * reference locator, consumer identity, actor or arbitrary server prose. */
  variableViewPrepared?: true;
  variableReview?: { workspaceId:string; projectId:string; draftVersion:string; storedVersion?:number; storedObservedAt?:string; serviceId:string; key:string; operation:"set-literal"|"remove-literal"|"store-secret"|"record-reference"|"rotate-secret"|"remove-secret";
    stored?:"new"|"replaced"|"kept"|"deleted"|"absent"|"external"; shared?:boolean; replacesLiteral?:boolean; coveredWarnings:number };
  /** the role execute demands, so a refusal can be explained before it happens */
  requiredRole?: Role;
}

export interface ActionResult {
  ok: boolean;
  summary: string;
  /** structured payload for the caller (ids, urls, …) */
  data?: unknown;
  error?: string;
  /** opaque token execute() can hand to undo() */
  undoToken?: unknown;
}

export interface ActionDef<I = unknown> {
  id: string;
  title: string;
  category:
    | "project"
    | "system" // manifest edits
    | "deploy"
    | "environment"
    | "connection"
    | "secrets"
    | "operations"
    | "navigator"
    | "hosted";
  risk: Risk;
  requiredRole: Role;
  /** true when the action mutates cloud/system state (vs. read-only helpers) */
  mutates: boolean;
  input: z.ZodType<I>;
  plan(ctx: ActionContext, input: I): Promise<ActionPlan> | ActionPlan;
  execute(ctx: ActionContext, input: I): Promise<ActionResult> | ActionResult;
  undo?(ctx: ActionContext, undoToken: unknown): Promise<ActionResult> | ActionResult;
}

/* -------------------------------- registry -------------------------------- */

type G = typeof globalThis & { __zenithActions?: Map<string, ActionDef<unknown>> };

export function actionRegistry(): Map<string, ActionDef<unknown>> {
  const g = globalThis as G;
  if (!g.__zenithActions) g.__zenithActions = new Map();
  return g.__zenithActions;
}

export function defineAction<I>(def: ActionDef<I>): ActionDef<I> {
  actionRegistry().set(def.id, def as unknown as ActionDef<unknown>);
  return def;
}

export function getAction(actionId: string): ActionDef<unknown> {
  const a = actionRegistry().get(actionId);
  if (!a) throw new Error(`Unknown action "${actionId}".`);
  return a;
}

/* ---------------------------------- roles --------------------------------- */


/**
 * The acting user's role in this workspace. The member record is the authority;
 * the local demo actor (and any caller in a store with no members at all — the
 * seed script, the smoke run, tests) is admin because there is nobody else.
 * A user who is not a member gets the lowest role rather than the highest.
 */
/**
 * The caller's role in ONE workspace. Membership is per workspace, so an
 * admin of A is whatever their row in B says — or a viewer if they have none.
 * The workspace is required: every enforcement path has one, and a lookup that
 * spanned all of them would answer with whichever workspace sorted first.
 */
export function roleOf(actor: Actor, workspaceId: string): Role {
  const members = db().members.filter((m) => m.workspaceId === workspaceId);
  const member = members.find((m) => m.id === actor.id);
  if (member) return member.role;
  // An empty member table means "nobody to defer to" only where the
  // membership policy says so; hosted workspaces always have the admin who
  // created them.
  if (actor.id === "local" || (members.length === 0 && membershipPolicy().emptyWorkspaceGrantsAdmin))
    return "admin";
  return "viewer";
}

/* ------------------------------- idempotency ------------------------------- */

/**
 * Bounded replay cache: a retried request inside the window gets the original
 * result, and the map can never grow without limit.
 *
 * One contract, the same one `agent-access/control/journal.ts:119` and
 * `hosted/authority/jobs.ts` implement durably: a key is scoped by **tenant +
 * principal + operation** — workspace, actor and action id — and bound to a
 * **canonical hash of the request**. Same key + same request returns the
 * retained outcome; same key + a *different* request is an `idempotency_conflict`,
 * never the first request's answer wearing the second one's name.
 *
 * An entry is **pending** until the request that produced it has durably
 * committed, and only then **retained**. That distinction is the whole reason
 * this section is more than a Map: `save()` on the Postgres store merely
 * schedules a coalesced network write, and the write itself is awaited by
 * `flushMutation()` in `server/request.ts` *after* `runAction` has returned. An
 * entry written before that flush would answer a retry with `ok: true` for a
 * mutation that never landed — so a pending entry is promoted by
 * `withActionOutcomes()` when the flush succeeds. A mutating outcome whose
 * persistence fails is held unconfirmed, because a native or provider effect
 * cannot be assumed to have rolled back with the product write, and
 * a retry that arrives while it is still pending is refused rather than
 * answered with an outcome nobody has committed yet. On the file store, where
 * `save()` needs no network round trip and `route()` flushes nothing on a
 * long-lived host, an outcome is retained immediately, exactly as before.
 *
 * TODO(ceiling): in-process only, and deliberately still so in this change.
 * Unconfirmed mutations stay pinned for this process; when all slots are
 * pinned, new keyed mutations refuse before effects. A restart clears the
 * window, so a retry that crosses a restart can apply twice,
 * and two instances share no window at all. `IDEM_WINDOW_NOTE` and the
 * `idempotency` block on every execute response state that out loud; bounding
 * it durably is a storage decision, not a rename of this map.
 */
const IDEM_MAX = 500;
const IDEM_TTL_MS = 10 * 60_000;

/** The honest description of the replay guarantee, for API docs and plan copy. */
export const IDEM_WINDOW_NOTE =
  "Retries with the same idempotencyKey return the first request's retained outcome for 10 minutes, per workspace, actor and action, and only when the request body hashes the same; a different body under the same key is refused as idempotency_conflict. An outcome is retained only once that request's own durable write has succeeded, so a replayed response is evidence the change was committed; a retry that arrives while the first request is still committing is refused as idempotency_in_flight rather than answered early. A returned mutating outcome with unconfirmed persistence blocks re-execution under that same key for the lifetime of this process and is never reported as a successful replay; bounded capacity may refuse new keyed mutations. The window lives in this server process: if the server restarts, or the retry reaches another instance, a retry runs the action again.";

/**
 * What the response says about the replay guarantee that answered it.
 *
 * Returned on every execute so a caller can reason about its own retries
 * instead of reading the source: `scope: "process"` is the load-bearing word —
 * this window is not shared with any other instance and does not survive a
 * restart. The API route serialises the whole `runAction` return value, so this
 * reaches clients without the route knowing anything about it.
 */
export interface IdempotencyReport {
  /** Whether the caller supplied a key at all. */
  applied: boolean;
  /** Where the window lives. Only ever `"process"` today — say so, don't imply more. */
  scope: "process";
  /** True when it is best-effort: lost on restart, not shared across instances. */
  bestEffort: true;
  /**
   * True when this response is the **retained** outcome of an earlier identical
   * request — one whose durable write had already succeeded when it was
   * retained. It is never true for an outcome that is still awaiting its
   * request's flush: that case is refused as `idempotency_in_flight`.
   */
  replayed: boolean;
  windowMs: number;
  note: string;
}

const idempotencyReport = (applied: boolean, replayed: boolean): IdempotencyReport => ({
  applied,
  scope: "process",
  bestEffort: true,
  replayed,
  windowMs: IDEM_TTL_MS,
  note: IDEM_WINDOW_NOTE,
});

interface IdemEntry {
  at: number;
  /** Canonical hash of the request this key was first used for. */
  requestHash: string;
  result: ActionResult;
  /**
   * `executing`: capacity is reserved before an awaited mutation.
   * `pending` — the action ran, but the request that ran it has not yet
   * committed durably. Mutating outcomes become unconfirmed on failure.
   * `retained` — the durable write succeeded and a retry may be answered.
   * `unconfirmed` — a mutating outcome cannot safely execute again here.
   */
  state: "executing" | "pending" | "retained" | "unconfirmed";
  /** Derived from the registered action, never from request input. */
  mutates: boolean;
}

type GI = typeof globalThis & { __zenithIdem?: Map<string, IdemEntry> };

function idemCache(): Map<string, IdemEntry> {
  const g = globalThis as GI;
  if (!g.__zenithIdem) g.__zenithIdem = new Map();
  return g.__zenithIdem;
}

function idemGet(key: string): IdemEntry | undefined {
  const cache = idemCache();
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (hit.state !== "unconfirmed" && hit.state !== "executing" && Date.now() - hit.at > IDEM_TTL_MS) {
    if (hit.state === "pending" && hit.mutates) { idemUnconfirm(key); return hit; }
    cache.delete(key);
    return undefined;
  }
  return hit;
}

function idemSet(
  key: string,
  requestHash: string,
  result: ActionResult,
  state: IdemEntry["state"],
  mutates: boolean
): void {
  const cache = idemCache();
  cache.delete(key); // re-insert so Map iteration order is oldest-first
  cache.set(key, { at: Date.now(), requestHash, result, state, mutates });
  for (const [k, v] of cache) {
    if (v.state === "unconfirmed" || v.state === "executing" || (v.state === "pending" && v.mutates)) continue;
    if (cache.size > IDEM_MAX || Date.now() - v.at > IDEM_TTL_MS) cache.delete(k);
  }
}

/** The request's durable write landed: this outcome may now answer a retry. */
function idemRetain(key: string): void {
  const entry = idemCache().get(key);
  if (entry?.state === "pending") entry.state = "retained";
}

const unconfirmedOutcomes = new WeakSet<object>();
/** Restrictive outcome bookkeeping only; this cannot authorize an action or native write. */
export function actionPersistenceUnconfirmed(result: ActionResult): ActionResult {
  const refusal: ActionResult = Object.freeze({
    ok: false,
    summary: "Action persistence is unconfirmed.",
    data: result.data,
    error: "persistence_unconfirmed: The action returned an outcome, but its product persistence could not be confirmed. Native or provider effects may already exist. Inspect the owning records before any new request; the same key will not execute this mutation again in this process.",
  });
  unconfirmedOutcomes.add(refusal);
  return refusal;
}

/** A failed product write cannot prove an already returned mutation rolled back. */
function idemUnconfirm(key: string): void {
  const entry = idemCache().get(key);
  if (!entry || entry.state !== "pending") return;
  if (!entry.mutates) { idemCache().delete(key); return; }
  entry.result = actionPersistenceUnconfirmed(entry.result);
  entry.state = "unconfirmed";
}

/* --------------------- committing an outcome, once ------------------------ */

/**
 * True when the store's `save()` only *schedules* the durable write, so the
 * commit happens after `runAction` returns.
 *
 * Only Postgres: there `save()` queues a PostgREST round trip that
 * `flushMutation()` awaits at the edge of the request. The file store writes
 * from its own timer with an exit hook behind it and `route()` awaits nothing
 * on a long-lived host, so deferring retention there would invent a pending
 * state with nothing to resolve it.
 */
const commitIsDeferred = (): boolean => isPostgres();

interface OutcomeScope {
  keys: Set<string>;
  settled: boolean;
}

/** What `route()` (or any caller that owns the flush) settles a request with. */
export interface ActionOutcomeScope {
  /** The durable write succeeded: promote this request's outcomes to retained. */
  commit(): void;
  /** It did not: hold mutating outcomes unconfirmed rather than executing twice. */
  abandon(): void;
}

const outcomeScope = new AsyncLocalStorage<OutcomeScope>();

/**
 * Run one request's handler inside a commit scope.
 *
 * Every idempotent outcome `runAction` produces inside `body` is held *pending*
 * until the caller — which is the only code that knows whether the durable
 * flush succeeded — calls `commit()`. A body that throws, or that returns
 * without committing, marks mutating outcomes unconfirmed: no success is retained
 * for a write that was not confirmed.
 *
 * `server/request.ts` wraps every API request in this and commits immediately
 * after `await flushMutation(req)`. Any other owner of a flush should do the
 * same; a caller that opens no scope at all still gets flush-or-refuse, because
 * `runAction` then flushes for itself (see `retainOutcome`).
 */
export async function withActionOutcomes<T>(
  body: (scope: ActionOutcomeScope) => Promise<T>
): Promise<T> {
  const scope: OutcomeScope = { keys: new Set(), settled: false };
  const handle: ActionOutcomeScope = {
    commit() {
      if (scope.settled) return;
      scope.settled = true;
      for (const key of scope.keys) idemRetain(key);
    },
    abandon() {
      if (scope.settled) return;
      scope.settled = true;
      for (const key of scope.keys) idemUnconfirm(key);
    },
  };
  try {
    return await outcomeScope.run(scope, () => body(handle));
  } finally {
    // Default to abandoning: a body that threw, or one that simply forgot to
    // commit, must not leave an outcome behind that nobody confirmed.
    handle.abandon();
  }
}

/**
 * Retain `result` under `key` — but never before the write that backs it.
 *
 * Returns the result to answer with: the same one when it is safe to retain,
 * and a sanitized unconfirmed refusal when this call owned the flush and the flush
 * did not land.
 */
async function retainOutcome(
  action: ActionDef<unknown>,
  key: string,
  requestHash: string,
  result: ActionResult
): Promise<ActionResult> {
  if (unconfirmedOutcomes.has(result) && action.mutates) {
    idemSet(key, requestHash, result, "unconfirmed", true);
    if (commitIsDeferred() && !outcomeScope.getStore()) {
      try { await flushPendingAsync(); } catch { /* The fixed failure remains unconfirmed. */ }
    }
    return result;
  }
  if (!commitIsDeferred()) {
    idemSet(key, requestHash, result, "retained", action.mutates);
    return result;
  }
  idemSet(key, requestHash, result, "pending", action.mutates);
  const scope = outcomeScope.getStore();
  if (scope) {
    // Somebody else owns the flush and will settle this key either way.
    scope.keys.add(key);
    return result;
  }
  // Nobody does — a server action, the agent-control gateway or a background
  // pass, none of which go through `route()`. Own it here rather than retain an
  // outcome no request will ever confirm.
  try {
    await flushPendingAsync();
    idemRetain(key);
    return result;
  } catch {
    idemUnconfirm(key);
    return actionPersistenceUnconfirmed(result);
  }
}

/**
 * A stable JSON form for hashing. Mirrors `hashIntent` in
 * `hosted/authority/jobs.ts` — sorted keys, ISO dates, `undefined` dropped —
 * with one deliberate difference: it never throws. A value that has no natural
 * JSON form is hashed as a tagged string rather than turned into a 500, because
 * this runs *after* the action's own schema has accepted the input and a
 * refusal here would fail a request the action itself considers valid.
 */
function canonicalForHash(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonicalForHash);
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const inner = (value as Record<string, unknown>)[key];
      if (inner === undefined) continue;
      out[key] = canonicalForHash(inner);
    }
    return out;
  }
  if (typeof value === "number") return Number.isFinite(value) ? value : `number:${String(value)}`;
  if (typeof value === "string" || typeof value === "boolean") return value;
  return `${typeof value}:${String(value)}`;
}

/**
 * The request identity a key is bound to: the validated input plus the scope it
 * was aimed at. Two requests that differ only in their project or environment
 * are two different requests, even under one key.
 */
function requestHashOf(ctx: ActionContext, input: unknown): string {
  return createHash("sha256")
    .update(
      JSON.stringify(
        canonicalForHash({
          input,
          projectId: ctx.projectId,
          environmentId: ctx.environmentId,
        })
      )
    )
    .digest("hex");
}

/* -------------------------------- executor -------------------------------- */

export interface RunOptions {
  /** Scoped drawer may demand that the consequences still equal the reviewed ones. Checked only before a fresh execute, under the normal mutation gate. */
  checkVariableEffect?: (plan:ActionPlan)=>boolean;
  mode: "plan" | "execute";
  idempotencyKey?: string;
}

/** What one `runAction` call answers with. `plan` for plans, `result` for executes. */
export interface ActionRun {
  plan?: ActionPlan;
  result?: ActionResult;
  /**
   * Present on every execute: what the replay window did, and what it is worth.
   * Absent on plans, which change nothing and are never replayed.
   */
  idempotency?: IdempotencyReport;
}

/**
 * The single entry point used by API routes, server components and the
 * Navigator. Validates input, enforces role/autonomy, audits every execute.
 */
export async function runAction(
  actionId: string,
  ctx: ActionContext,
  rawInput: unknown,
  opts: RunOptions
): Promise<ActionRun> {
  const action = getAction(actionId);
  if (opts.mode === "execute" && action.mutates) return withMutationGate(() => runActionInsideGate(actionId, ctx, rawInput, opts));
  return runActionInsideGate(actionId, ctx, rawInput, opts);
}
async function runActionInsideGate(
  actionId: string, ctx: ActionContext, rawInput: unknown, opts: RunOptions
): Promise<ActionRun> {
  const action = getAction(actionId);
  const parsed = action.input.safeParse(rawInput ?? {});
  if (!parsed.success) {
    const msg = parsed.error.issues
      .map((i) => `${i.path.join(".") || "input"}: ${i.message}`)
      .join("; ");
    if (opts.mode === "plan") {
      // Not a plannable plan: execute would reject this input, so the preview
      // says so rather than rendering an enabled confirm button.
      return {
        plan: {
          // Summary text is load-bearing: components/inspector/logic.ts
          // reads `blocked` and shows the schema errors as the reason.
          summary: "Invalid input.",
          details: [msg],
          costDeltaUsd: 0,
          risk: "low",
          warnings: [],
          requiresApproval: false,
          requiredRole: action.requiredRole,
          blocked: `${msg}. Correct the highlighted field, then try again.`,
        },
      };
    }
    return { result: { ok: false, summary: "Invalid input.", error: msg } };
  }
  const input = parsed.data;

  if (opts.mode === "plan") {
    // A plan that cannot even be computed (a stale project id, an environment
    // that no longer exists) is a refusal, not a server error: the require*
    // helpers throw messages that already carry their fix, and the caller
    // needs that sentence on a disabled button, not a generic 500.
    let planned;
    try {
      planned = await action.plan(ctx, input);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        plan: {
          summary: "This cannot be planned as things stand.",
          details: [message],
          costDeltaUsd: 0,
          risk: "low",
          warnings: [],
          requiresApproval: false,
          requiredRole: action.requiredRole,
          blocked: message,
        },
      };
    }
    return { plan: withRoleBlock(ctx, action, planned) };
  }

  // Role enforcement: a human may only execute up to their workspace role.
  // (Planning is read-only and stays open — you can always see what an action
  // would do before asking someone who is allowed to run it.)
  if (ctx.actor.type === "user") {
    const role = roleOf(ctx.actor, ctx.workspaceId);
    if (WORKSPACE_ROLE_RANK[role] < WORKSPACE_ROLE_RANK[action.requiredRole]) {
      const denied: ActionResult = {
        ok: false,
        summary: `"${action.title}" needs the ${action.requiredRole} role and you are ${role} in this workspace.`,
        error: `role_denied: ask a workspace admin to give ${ctx.actor.name} the ${action.requiredRole} role in Settings → Members, or have them run this action.`,
      };
      await audit(ctx, action, input, "denied", denied.summary, denied.error);
      return { result: denied };
    }
  }

  // Navigator autonomy enforcement: below "approve", the agent may never execute.
  if (ctx.actor.type === "navigator") {
    const level = ctx.autonomy ?? "observe";
    if (level === "observe" || level === "plan") {
      const denied: ActionResult = {
        ok: false,
        summary: `Navigator is in ${level} mode and may not execute actions.`,
        error: "autonomy_denied",
      };
      await audit(ctx, action, input, "denied", denied.summary);
      return { result: denied };
    }
    if (level === "bounded" && action.risk !== "low") {
      const denied: ActionResult = {
        ok: false,
        summary: `Bounded autonomy only permits low-risk actions; "${action.title}" is ${action.risk} risk and needs approval.`,
        error: "autonomy_denied",
      };
      await audit(ctx, action, input, "denied", denied.summary);
      return { result: denied };
    }
  }

  // Tenant + principal + operation: the same key in another workspace, from
  // another actor, or against another action is another request entirely.
  const idemKey = opts.idempotencyKey
    ? `${ctx.workspaceId}:${ctx.actor.id}:${actionId}:${opts.idempotencyKey}`
    : undefined;
  const requestHash = idemKey ? requestHashOf(ctx, input) : "";
  if (idemKey) {
    const cached = idemGet(idemKey);
    if (cached && cached.requestHash !== requestHash)
      return {
        result: {
          ok: false,
          summary: `Idempotency key "${opts.idempotencyKey}" was already used for a different ${action.title} request.`,
          // Same contract as control/journal.ts:119 and hosted/authority/jobs.ts:
          // a reused key with different inputs is a conflict, never a silent
          // replay of somebody else's request.
          error:
            "idempotency_conflict: this key belongs to different inputs. Send a new idempotency key for a new request, or resend the original request unchanged to receive its retained outcome.",
        },
        idempotency: idempotencyReport(true, false),
      };
    if (cached && (cached.state === "pending" || cached.state === "executing"))
      return {
        result: {
          ok: false,
          summary: `An earlier ${action.title} request with idempotency key "${opts.idempotencyKey}" is still running or being committed.`,
          // Never the third answer: not a replay (the outcome is unconfirmed),
          // not a second execution (it may yet commit). The caller retries and
          // gets whichever of those two the first request turns out to be.
          error:
            "idempotency_in_flight: the first request under this key has not finished committing. Retry in a moment: you will receive its retained outcome if it committed, or an unconfirmed persistence refusal if it did not.",
        },
        idempotency: idempotencyReport(true, false),
      };
    if (cached?.state === "unconfirmed")
      return { result: cached.result, idempotency: idempotencyReport(true, false) };
    if (cached) return { result: cached.result, idempotency: idempotencyReport(true, true) };
    if (action.mutates && [...idemCache().values()].filter(entry => entry.state === "unconfirmed" || entry.state === "executing" || (entry.state === "pending" && entry.mutates)).length >= IDEM_MAX)
      return {
        result: { ok: false, summary: "Action replay protection is at capacity.",
          error: "idempotency_capacity: Pending or unconfirmed mutations occupy this process's bounded replay protection. Reconcile their owning records before admitting another keyed mutation." },
        idempotency: idempotencyReport(true, false),
      };
  }

  if(opts.checkVariableEffect) {
    try {
      const plan=withRoleBlock(ctx,action,await action.plan(ctx,input));
      if(plan.blocked||plan.requiresApproval||!opts.checkVariableEffect(plan))return {result:{ok:false,summary:"The reviewed configuration changed. Reload the draft and review it again."}};
    } catch {return {result:{ok:false,summary:"Configuration could not be verified. Review it again before applying."}};}
  }

  // Reserve replay capacity before an awaited effect, including reentrant actions.
  if (idemKey && action.mutates) idemSet(idemKey, requestHash,
    { ok: false, summary: "An earlier mutation is still running.", error: "idempotency_in_flight" }, "executing", true);
  try {
    const result = await action.execute(ctx, input);
    const internallyUnconfirmed = action.mutates && unconfirmedOutcomes.has(result);
    if (internallyUnconfirmed && idemKey) idemSet(idemKey, requestHash, result, "unconfirmed", true);
    // Business state BEFORE the audit await, and deliberately.
    //
    // `execute()` has already mutated the live in-memory `db()` object, so the
    // only two orderings available are "persist it" and "leave it dangling for
    // an unrelated later save() to flush". There is no transaction spanning the
    // product store and the audit log (ADR D-4), so this persists first and then
    // reports an audit failure honestly, rather than skipping the save and
    // leaving a half-applied mutation that the next action's save() commits
    // behind a request that was told it failed.
    if (action.mutates) {
      try { save(); }
      catch {
        const unconfirmed = actionPersistenceUnconfirmed(result);
        if (idemKey) idemSet(idemKey, requestHash, unconfirmed, "unconfirmed", true);
        try { await audit(ctx, action, input, "error", unconfirmed.summary, unconfirmed.error); }
        catch { console.error("Zenith could not write the persistence failure audit row."); }
        return { result: unconfirmed, idempotency: idempotencyReport(Boolean(idemKey), false) };
      }
    }
    try {
      await audit(ctx, action, input, result.ok ? "ok" : "error", result.summary, result.error);
    } catch (auditError) {
      if (internallyUnconfirmed) {
        console.error("Zenith could not write the unconfirmed action audit row.");
        const answer = idemKey ? await retainOutcome(action, idemKey, requestHash, result) : result;
        return { result: answer, idempotency: idempotencyReport(Boolean(idemKey), false) };
      }
      // The effect happened and is persisted; its audit row is not. Neither
      // "success" nor "nothing happened" is true, so say exactly that — an
      // action never reports ok when a record it is required to write is
      // missing. Retained under the key so a retry does not apply it twice.
      const message = auditError instanceof Error ? auditError.message : String(auditError);
      console.error(`Zenith could not write the audit row for ${action.id}: ${message}`);
      const unaudited: ActionResult = {
        ok: false,
        summary: `${action.title} was applied, but its audit record could not be written.`,
        data: result.data,
        error: `audit_write_failed: ${message}. The change itself is saved; re-run nothing until the audit log is readable again, and reconcile from the object's own history.`,
      };
      const answer = idemKey
        ? await retainOutcome(action, idemKey, requestHash, unaudited)
        : unaudited;
      return { result: answer, idempotency: idempotencyReport(Boolean(idemKey), false) };
    }
    const answer = idemKey ? await retainOutcome(action, idemKey, requestHash, result) : result;
    return { result: answer, idempotency: idempotencyReport(Boolean(idemKey), false) };
  } catch (err) {
    if (idemKey && idemCache().get(idemKey)?.state === "executing") idemCache().delete(idemKey);
    const message = err instanceof Error ? err.message : String(err);
    const result: ActionResult = {
      ok: false,
      summary: `${action.title} failed.`,
      error: message,
    };
    try {
      await audit(ctx, action, input, "error", result.summary, message);
    } catch (auditError) {
      // A failed action must still be returned as an error when the secondary
      // failure audit cannot be persisted; never turn it into an unhandled
      // request exception or claim that the mutation succeeded.
      console.error(`Zenith could not write the failure audit row: ${(auditError as Error).message}`);
    }
    // Deliberately not cached under the idempotency key: a request that threw
    // may be retried, and retaining the throw would make a transient failure
    // permanent for that key.
    //
    // TODO(ceiling): an `execute()` that throws half-way may leave its partial
    // mutation in the in-memory `db()` object, which a later unrelated `save()`
    // would flush. The store has no rollback primitive to undo it with — the
    // fix is a real transaction boundary (ADR D-4), not a `save()` here, which
    // would persist exactly the half-applied state this comment warns about.
    return { result, idempotency: idempotencyReport(Boolean(idemKey), false) };
  }
}

/**
 * Every plan carries the role its execute demands, and says so up front when
 * the caller does not have it. One place, so no action can forget — and so a
 * confirm button is never enabled for something that will be refused.
 */
function withRoleBlock(
  ctx: ActionContext,
  action: ActionDef<unknown>,
  plan: ActionPlan
): ActionPlan {
  // A plan may declare its own requiredRole when it previews a *different*
  // action's execution — deploy.plan is read-only but describes deploy.apply,
  // and the button the user will press is the one that must not be dead.
  const out: ActionPlan = { requiredRole: action.requiredRole, ...plan };
  const needed = out.requiredRole ?? action.requiredRole;
  if (out.blocked || ctx.actor.type !== "user") return out;
  const role = roleOf(ctx.actor, ctx.workspaceId);
  if (WORKSPACE_ROLE_RANK[role] >= WORKSPACE_ROLE_RANK[needed]) return out;
  out.blocked =
    `"${action.title}" needs the ${needed} role and you are ${role} in this workspace. ` +
    `Ask a workspace admin to raise your role in Settings → Members, or have them run it.`;
  return out;
}

async function audit(
  ctx: ActionContext,
  action: ActionDef<unknown>,
  input: unknown,
  result: "ok" | "error" | "denied",
  summary: string,
  error?: string
) {
  if (!action.mutates && result === "ok") return; // don't audit reads
  const compose = action.id === "project.importCompose";
  const fields = input && typeof input === "object" ? input as Record<string, unknown> : {};
  // Compose is a source blob, including arbitrary plaintext env values. Its
  // contents and parser diagnostics cannot be made safe by key heuristics.
  const auditInput = compose ? {
    projectId: fields.projectId,
    name: fields.name,
    connectionId: fields.connectionId,
    composeYaml: { omitted: true, characters: typeof fields.composeYaml === "string" ? fields.composeYaml.length : 0 },
  } : input;
  await appendAuditAsync({
    ts: new Date().toISOString(),
    id: id(),
    workspaceId: ctx.workspaceId,
    projectId: ctx.projectId,
    environmentId: ctx.environmentId,
    actor: ctx.actor,
    actionId: action.id,
    input: capSnapshot(redact(ctx.integration ? { integration: ctx.integration, inputStoredInReceipt: true } : auditInput)),
    result,
    summary: compose ? `Compose import: ${result}. Source text omitted.` : redactAuditText(summary, input),
    error: error === undefined ? undefined : compose ? "Compose import diagnostic omitted because source text may contain secrets." : redactAuditText(error, input),
  });
}

/* -------------------------------- redaction ------------------------------- */

const MASK = "•••";
/** Field names that hold a credential. `key` is NOT one — it names a variable. */
const SECRET_FIELD = /secret|password|passwd|token|credential|apikey|api_key|accesskey/i;
/** Variable NAMES whose value is probably a credential (the { key, value } shape). */
const SECRET_VAR_NAME = /key|secret|token|password|passwd|credential/i;

/**
 * Strip anything that looks like a secret before it reaches the audit log.
 *
 * Direction matters: a field literally called `key` holds the NAME of a
 * variable, which is never sensitive and is the only thing that makes the row
 * readable. The `value` beside it is what can be a credential — so for the
 * `{ key, value }` shape the value is masked when the name looks secret-ish.
 */
function redact(input: unknown): unknown {
  if (input === null || typeof input !== "object") return input;
  const clone: Record<string, unknown> = Array.isArray(input)
    ? ({ ...input } as unknown as Record<string, unknown>)
    : { ...(input as Record<string, unknown>) };
  for (const k of Object.keys(clone)) {
    if (SECRET_FIELD.test(k) && typeof clone[k] === "string") clone[k] = MASK;
    else if (typeof clone[k] === "object") clone[k] = redact(clone[k]);
  }
  if (
    typeof clone.key === "string" &&
    typeof clone.value === "string" &&
    SECRET_VAR_NAME.test(clone.key)
  )
    clone.value = MASK;
  return Array.isArray(input) ? Object.values(clone) : clone;
}

/* ---------------------------- audit input budget --------------------------- */

/**
 * The audit log is scanned backwards under a byte budget, so one whole-manifest
 * snapshot per Source save is enough to swallow a page of history. Keep the
 * shape (which keys were sent) and lose the bulk, saying so where it was cut.
 */
const AUDIT_INPUT_MAX = 4096;
const AUDIT_STRING_MAX = 200;
const AUDIT_ARRAY_MAX = 20;

const bytes = (v: unknown) => JSON.stringify(v)?.length ?? 0;

function shrink(v: unknown): unknown {
  if (typeof v === "string")
    return v.length <= AUDIT_STRING_MAX
      ? v
      : `${v.slice(0, AUDIT_STRING_MAX)}… (truncated, ${v.length} chars)`;
  if (Array.isArray(v))
    return v.length <= AUDIT_ARRAY_MAX
      ? v.map(shrink)
      : [...v.slice(0, AUDIT_ARRAY_MAX).map(shrink), `… (truncated, ${v.length} items)`];
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, shrink(x)])
    );
  return v;
}

function capSnapshot(input: unknown): unknown {
  if (bytes(input) <= AUDIT_INPUT_MAX) return input;
  const small = shrink(input);
  if (bytes(small) <= AUDIT_INPUT_MAX) return small;
  return {
    truncated: `Input was ${bytes(input)} bytes; only its shape is recorded. The full value is in the revision or the working copy it produced.`,
    keys: input && typeof input === "object" ? Object.keys(input) : undefined,
  };
}
