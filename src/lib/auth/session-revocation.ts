/**
 * Signed-out sessions stay signed out (auth.md §3 H4).
 *
 * Every server-side identity read verifies the Supabase JWT with `getClaims()`:
 * a signature check, no round trip. That is the right default — but it means a
 * token copied before sign-out kept working until its `exp` (an hour), because
 * nothing on the token changes when GoTrue deletes the session. The audit
 * replayed a pre-sign-out cookie and got `signedIn: true` and project data.
 *
 * Two layers close that, cheap first:
 *
 *  1. A revocation store (this file). Sign-out records the JWT's `session_id`
 *     until the token's `exp`, plus — because `signOut()` defaults to the
 *     GLOBAL scope, and "sign out everywhere" is global by definition — a
 *     per-user cutoff: tokens of that user issued at or before the sign-out
 *     second are refused, which covers the other devices' sessions whose ids
 *     this server never saw. `sessionUserFromRequest()` asks `isRevoked()` on
 *     every /api request, so a revoked token reads as signed out everywhere
 *     that uses it: `route()`'s actor, the waitlist gate, `/api/me`.
 *  2. Liveness with GoTrue on privileged routes and every /api mutation
 *     (`requireLiveSession`, called by `route()`): `auth.getUser()` sends the
 *     access token to GoTrue, which looks the JWT's `session_id` up in
 *     `auth.sessions`; a deleted session answers `session_not_found`, which
 *     auth-js surfaces as `AuthSessionMissingError` (auth-js 2.112
 *     lib/fetch.js `handleError`). That catches sessions ended where this app
 *     never heard about it: a Supabase dashboard sign-out, a password reset, an
 *     admin `signOut`, a deleted user. It costs one GoTrue round trip, so reads
 *     do not pay it — they rely on layer 1.
 *
 * Where the store lives — the least invasive durable place per store kind:
 *  * `ZENITH_STORE=postgres`: `public.revoked_sessions` (migration 0031), read
 *    and written straight through the service-role client, NOT through the
 *    request snapshot. The check runs inside `prefetch()`, before the snapshot
 *    exists, and a revocation must be visible to every instance at once, not
 *    at the next snapshot load.
 *  * file store: `<ZENITH_DATA>/revoked-sessions.json`, next to `state.json`.
 *    The file store is one process (or one shared volume), so a file there is
 *    exactly as durable and as shared as the store itself, and it keeps the
 *    `Database` shape — and the ~113 files that read it — unchanged.
 *
 * Caching: a hit is cached until its row expires (a revocation never un-does).
 * A miss is cached for MISS_TTL_MS per instance, so a busy session costs one
 * lookup per few seconds rather than two per request (`prefetch` and
 * `resolveRequest` both resolve the user). The price: a sign-out recorded on
 * ANOTHER instance reaches this one up to MISS_TTL_MS later; one recorded here
 * is visible at once. Mutations do not depend on that window — layer 2 asks
 * GoTrue directly.
 *
 * Failure: a store that cannot be read FAILS CLOSED (the token reads as
 * revoked, so the caller is signed out and logged). On Postgres a store that is
 * down has already taken the product with it, so refusing costs nothing; on the
 * file store an unreadable file is a broken install, not a reason to honour
 * tokens it may have revoked. Recording failures are logged loudly and never
 * block sign-out — GoTrue has still deleted the session, and layer 2 refuses
 * mutations on its own.
 *
 * What this does NOT cover: the middleware runs on the edge runtime, which can
 * reach neither the database nor the data directory. A page navigation with a
 * replayed cookie therefore still passes the edge gate and renders its shell
 * until the token's `exp`; every /api call that page makes is refused (it reads
 * as signed out), and `getSessionUser()` (server components, node runtime)
 * applies the same check. `/api/me` — the landing page's "who is here" probe —
 * is a `route()` handler and refuses too.
 */
import { createServerClient } from "@supabase/ssr";
import { isAuthRetryableFetchError, isAuthSessionMissingError } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";
import { env } from "@/lib/env";
import { log } from "@/lib/log";
import { ApiError } from "@/lib/server/errors";
import { SUPABASE_PUBLIC_KEY, SUPABASE_URL, isSupabaseConfigured } from "@/lib/supabase/env";

/** The verified claims this module reads. All optional: test doubles and odd tokens lack some. */
export interface RevocableClaims {
  sub?: unknown;
  session_id?: unknown;
  iat?: unknown;
  exp?: unknown;
}

/** One stored revocation. Times are unix seconds. */
export interface RevocationRow {
  /** `session:<session_id>` or `user:<user_id>` */
  id: string;
  /** user rows only: tokens with `iat <= notBefore` are refused */
  notBefore: number | null;
  /** after this the row covers no token that could still verify */
  expiresAt: number;
}

/** How a store kind keeps rows. Exported for tests; production picks one by ZENITH_STORE. */
export interface RevocationBackend {
  record(rows: RevocationRow[]): Promise<void>;
  /** Unexpired rows among `ids`. Throws when the store cannot answer. */
  lookup(ids: string[], nowSec: number): Promise<RevocationRow[]>;
}

const MISS_TTL_MS = 5_000;
const CACHE_LIMIT = 10_000;
/** Floor for the per-user cutoff's lifetime when the token does not say (Supabase's default jwt_expiry). */
const DEFAULT_TOKEN_LIFETIME = 3600;
/** Ceiling: Supabase refuses a jwt_expiry above a week. */
const MAX_TOKEN_LIFETIME = 7 * 24 * 3600;
const ID = /^[A-Za-z0-9-]{1,64}$/;

const nowSec = (): number => Math.floor(Date.now() / 1000);
const num = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const str = (value: unknown): string | undefined => (typeof value === "string" && ID.test(value) ? value : undefined);

/* ------------------------------ the backends ------------------------------ */

const fileBackend: RevocationBackend = (() => {
  // One writer at a time inside this process: read-modify-write of one file.
  let chain: Promise<unknown> = Promise.resolve();
  const file = async () => (await import("node:path")).join(env().ZENITH_DATA, "revoked-sessions.json");

  async function readAll(): Promise<Record<string, Omit<RevocationRow, "id">>> {
    const fs = await import("node:fs/promises");
    let text: string;
    try {
      text = await fs.readFile(await file(), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
      throw error;
    }
    const parsed: unknown = JSON.parse(text); // a corrupt file throws → fail closed
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("revoked-sessions.json is not an object");
    return parsed as Record<string, Omit<RevocationRow, "id">>;
  }

  return {
    async lookup(ids, now) {
      const all = await readAll();
      return ids.flatMap((id) => {
        const row = all[id];
        return row && num(row.expiresAt) !== undefined && row.expiresAt > now
          ? [{ id, notBefore: num(row.notBefore) ?? null, expiresAt: row.expiresAt }] : [];
      });
    },
    record(rows) {
      const run = chain.then(async () => {
        const fs = await import("node:fs/promises");
        const target = await file();
        const all = await readAll().catch(() => ({} as Record<string, Omit<RevocationRow, "id">>));
        const now = nowSec();
        for (const [id, row] of Object.entries(all)) if (!(num(row?.expiresAt) && row.expiresAt > now)) delete all[id];
        for (const row of rows) {
          const prior = all[row.id];
          all[row.id] = {
            notBefore: row.notBefore === null ? null : Math.max(row.notBefore, num(prior?.notBefore) ?? 0),
            expiresAt: Math.max(row.expiresAt, num(prior?.expiresAt) ?? 0),
          };
        }
        await fs.mkdir((await import("node:path")).dirname(target), { recursive: true });
        // Write-then-rename: a reader never sees half a file (which would fail closed).
        const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
        await fs.writeFile(temp, JSON.stringify(all), { mode: 0o600 });
        await fs.rename(temp, target);
      });
      chain = run.catch(() => undefined);
      return run;
    },
  };
})();

const postgresBackend: RevocationBackend = {
  async lookup(ids, now) {
    const { pgClient } = await import("@/lib/db/postgres-store");
    const { data, error } = await pgClient()
      .from("revoked_sessions")
      .select("id,not_before,expires_at")
      .in("id", ids)
      .gt("expires_at", new Date(now * 1000).toISOString());
    if (error) throw new Error(`revoked_sessions lookup failed: ${error.message}`);
    return ((data ?? []) as { id: string; not_before: number | string | null; expires_at: string }[]).map((row) => ({
      id: row.id,
      notBefore: row.not_before === null ? null : Number(row.not_before),
      expiresAt: Math.floor(Date.parse(row.expires_at) / 1000),
    }));
  },
  async record(rows) {
    const { pgClient } = await import("@/lib/db/postgres-store");
    const client = pgClient();
    const { error } = await client.from("revoked_sessions").upsert(
      rows.map((row) => ({ id: row.id, not_before: row.notBefore, expires_at: new Date(row.expiresAt * 1000).toISOString() })),
      { onConflict: "id" }
    );
    if (error) throw new Error(`revoked_sessions write failed: ${error.message}`);
    // Best-effort pruning on the (rare) write path; reads ignore expired rows anyway.
    await client.from("revoked_sessions").delete().lt("expires_at", new Date().toISOString()).then(() => undefined, () => undefined);
  },
};

type GRevocation = typeof globalThis & { __zenithRevocationBackend?: RevocationBackend };

function backend(): RevocationBackend {
  const override = (globalThis as GRevocation).__zenithRevocationBackend;
  if (override) return override;
  return env().ZENITH_STORE === "postgres" ? postgresBackend : fileBackend;
}

/** Test seam: substitute a backend (undefined restores the real one) and drop the cache. */
export function setRevocationBackendForTests(next?: RevocationBackend): void {
  (globalThis as GRevocation).__zenithRevocationBackend = next;
  cache.clear();
}

/* --------------------------------- the cache -------------------------------- */

/** id → the row (a hit, kept until it expires) or the time a miss was seen. */
const cache = new Map<string, { row: RevocationRow } | { missAt: number }>();

function remember(id: string, entry: { row: RevocationRow } | { missAt: number }): void {
  if (cache.size >= CACHE_LIMIT) cache.clear(); // bounded; a cold cache only costs lookups
  cache.set(id, entry);
}

async function rowsFor(ids: string[]): Promise<RevocationRow[]> {
  const now = nowSec();
  const found: RevocationRow[] = [];
  const unknown: string[] = [];
  for (const id of ids) {
    const entry = cache.get(id);
    if (entry && "row" in entry && entry.row.expiresAt > now) found.push(entry.row);
    else if (entry && "missAt" in entry && Date.now() - entry.missAt < MISS_TTL_MS) continue;
    else unknown.push(id);
  }
  if (unknown.length) {
    const rows = await backend().lookup(unknown, now);
    for (const id of unknown) {
      const row = rows.find((r) => r.id === id);
      remember(id, row ? { row } : { missAt: Date.now() });
      if (row) found.push(row);
    }
  }
  return found;
}

/* ------------------------------- the questions ------------------------------ */

/**
 * Has this verified token been signed out? Claims without a `session_id` or
 * `sub` (never the case for a real Supabase access token) have nothing to look
 * up and are not refused here. Fails closed — see the header.
 */
export async function isRevoked(claims: RevocableClaims): Promise<boolean> {
  const sessionId = str(claims.session_id);
  const userId = str(claims.sub);
  const ids = [...(sessionId ? [`session:${sessionId}`] : []), ...(userId ? [`user:${userId}`] : [])];
  if (!ids.length) return false;
  let rows: RevocationRow[];
  try {
    rows = await rowsFor(ids);
  } catch (error) {
    log.error("session revocation store unreadable; treating the session as signed out", { scope: "auth.revocation", error });
    return true;
  }
  const iat = num(claims.iat);
  return rows.some((row) =>
    row.id.startsWith("session:") || (row.notBefore !== null && (iat === undefined || iat <= row.notBefore))
  );
}

/**
 * Record that the session behind these claims is over. `everySession` adds the
 * per-user cutoff — pass it whenever GoTrue was asked to sign out globally
 * (the default `signOut()` scope), and call this AFTER that call returns, so a
 * token another device refreshed while it was in flight is still covered.
 * Never throws: sign-out must always complete.
 */
export async function recordSignOut(claims: RevocableClaims, options: { everySession: boolean }): Promise<void> {
  const now = nowSec();
  const exp = num(claims.exp);
  const iat = num(claims.iat);
  const sessionId = str(claims.session_id);
  const userId = str(claims.sub);
  const lifetime = Math.min(MAX_TOKEN_LIFETIME, Math.max(DEFAULT_TOKEN_LIFETIME, exp !== undefined && iat !== undefined ? exp - iat : 0));
  const rows: RevocationRow[] = [];
  if (sessionId) rows.push({ id: `session:${sessionId}`, notBefore: null, expiresAt: Math.max(exp ?? now + lifetime, now + 1) });
  if (options.everySession && userId) rows.push({ id: `user:${userId}`, notBefore: now, expiresAt: now + lifetime });
  if (!rows.length) return;
  // Visible on this instance at once, whatever the store says next.
  for (const row of rows) remember(row.id, { row });
  try {
    await backend().record(rows);
  } catch (error) {
    log.error("signed-out session was not recorded as revoked; its access token is refused by this instance only", {
      scope: "auth.revocation", error,
    });
  }
}

/** Which /api requests confirm the session with GoTrue (layer 2 in the header). */
export function needsLiveSession(pathname: string, method: string, privileged: boolean): boolean {
  if (privileged) return true;
  return pathname.startsWith("/api/") && !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase());
}

/**
 * Ask GoTrue whether this request's session still exists. Throws 401 when it
 * does not (or belongs to someone else), 503 when GoTrue cannot be reached —
 * a privileged call is refused, never waved through, when liveness is unknown.
 * Callers skip it in demo mode (no Supabase) and for verified bearer callers.
 */
export async function requireLiveSession(req: NextRequest, userId: string): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const ended = () => new ApiError("Your session has ended. Sign in again.", 401, { fix: "Open /login, sign in, then retry." });
  let result: Awaited<ReturnType<ReturnType<typeof createServerClient>["auth"]["getUser"]>>;
  try {
    const client = createServerClient(SUPABASE_URL, SUPABASE_PUBLIC_KEY, {
      cookies: { getAll: () => req.cookies.getAll(), setAll: () => { /* middleware owns refresh writes */ } },
    });
    result = await client.auth.getUser();
  } catch {
    throw new ApiError("Your session could not be verified. This request was refused.", 503, { fix: "Retry in a moment." });
  }
  const { data, error } = result;
  if (error) {
    if (isAuthSessionMissingError(error)) throw ended();
    const status = (error as { status?: number }).status;
    if (!isAuthRetryableFetchError(error) && status !== undefined && status >= 400 && status < 500 && status !== 429) throw ended();
    throw new ApiError("Your session could not be verified. This request was refused.", 503, { fix: "Retry in a moment." });
  }
  if (!data.user || data.user.id !== userId) throw ended();
}
