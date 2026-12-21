/**
 * Who a link-surface request is throttled as, and against which buckets.
 *
 * The three unauthenticated agent endpoints (`/link/start`, `/link/token`,
 * OAuth revoke) used to key one limiter on `clientAddress()`, which off Vercel
 * was the constant `"shared"`: one global bucket, so five `/link/start` calls
 * from anyone locked everyone out (auth audit C3). The rule now is:
 *
 *  - **A trusted address** (`ZENITH_TRUSTED_IP_HEADER`, or Vercel's own
 *    header): one bucket per address, at the limits the endpoint always had.
 *  - **The request's own handle** where it has one that only its owner can
 *    produce — the device code being polled, the token being revoked — gets a
 *    bucket of its own *as well*, checked whatever the address. A stranger
 *    cannot spend it, because naming it takes possession of a 256-bit secret.
 *  - **No trusted address**: one anonymous ceiling, many times larger than any
 *    per-client limit, plus the handle's bucket. One abuser can still exhaust a
 *    ceiling — nothing can stop that on a deployment that cannot tell callers
 *    apart — but it now takes hundreds of requests a minute instead of five,
 *    and the per-handle bucket still caps what any one code or token can do.
 *
 * Deliberately *not* a handle: the `clientName` a `/start` body carries. It is
 * free text the caller chooses, so a bucket keyed on it bounds nothing (rotate
 * the name) and adds a lockout (send five requests as "Claude Code" and every
 * real Claude Code user waits a minute). Without a trusted address, `/start` is
 * held by the anonymous ceiling alone.
 *
 * Every bucket goes through `linkRateLimit`, so on Postgres it is the shared
 * `agent.agent_rate_limits` table and every instance sees the same counts; the
 * file store keeps its process-local SQLite limiter, which is all a one-host
 * install has. Keys are `limitKey()` digests, never an address or a code.
 */
import { linkRateLimit } from "@/lib/agent-access/authority";
import { clientAddress, limitKey, trustedIpConfig } from "./protocol";

export interface LinkWindow {
  /** The bucket's scope in the limiter table, e.g. `link.start.hour`. */
  scope: string;
  limit: number;
  windowMs: number;
}

export interface LinkThrottleRule {
  /** Buckets per trusted client address. */
  perClient: LinkWindow[];
  /** Buckets shared by every caller this server cannot tell apart. */
  anonymousCeiling: LinkWindow[];
  /** The request's own secret handle (already a digest), when it has one. */
  identity?: string;
  perIdentity?: LinkWindow[];
}

export async function throttleLink(request: Request, rule: LinkThrottleRule): Promise<void> {
  const address = clientAddress(request);
  if (address) {
    for (const window of rule.perClient) await check(window, `ip:${address}`);
  } else {
    warnUnconfiguredOnce();
    for (const window of rule.anonymousCeiling) await check(window, "anonymous");
  }
  if (rule.identity)
    for (const window of rule.perIdentity ?? []) await check(window, `id:${rule.identity}`);
}

const check = (window: LinkWindow, key: string): Promise<void> =>
  linkRateLimit(window.scope, limitKey(key), { limit: window.limit, windowMs: window.windowMs });

/** `/link/start`: five a minute and forty an hour per address, as before. */
export const START_RULE: LinkThrottleRule = {
  perClient: [
    { scope: "link.start", limit: 5, windowMs: 60_000 },
    { scope: "link.start.hour", limit: 40, windowMs: 3_600_000 },
  ],
  anonymousCeiling: [
    { scope: "link.start.anonymous", limit: 60, windowMs: 60_000 },
    { scope: "link.start.anonymous.hour", limit: 600, windowMs: 3_600_000 },
  ],
};

/**
 * `/link/token`. A well-behaved poller asks every 5 s (12 a minute) and backs
 * off on `slow_down`, so 20 a minute per device code leaves room for a retry.
 * Per address it is generous, because one office NAT can hold many terminals
 * polling at once.
 */
export const pollRule = (deviceCodeHash: string): LinkThrottleRule => ({
  perClient: [{ scope: "link.poll", limit: 120, windowMs: 60_000 }],
  anonymousCeiling: [{ scope: "link.poll.anonymous", limit: 1_000, windowMs: 60_000 }],
  identity: deviceCodeHash,
  perIdentity: [{ scope: "link.poll.code", limit: 20, windowMs: 60_000 }],
});

/** OAuth revoke: thirty a minute per address, ten per token. */
export const revokeRule = (tokenHash: string | undefined): LinkThrottleRule => ({
  perClient: [{ scope: "oauth.revoke", limit: 30, windowMs: 60_000 }],
  anonymousCeiling: [{ scope: "oauth.revoke.anonymous", limit: 300, windowMs: 60_000 }],
  ...(tokenHash ? { identity: tokenHash, perIdentity: [{ scope: "oauth.revoke.token", limit: 10, windowMs: 60_000 }] } : {}),
});

let warned = false;

/**
 * Say once, in production, that callers are not being told apart. Not an
 * error: a single-host install behind no proxy is legitimate, and the ceiling
 * still holds. It is the operator's cue that one noisy client can fill it.
 */
function warnUnconfiguredOnce(): void {
  if (warned || process.env.NODE_ENV !== "production" || trustedIpConfig()) return;
  warned = true;
  console.warn(
    "[agent-link] ZENITH_TRUSTED_IP_HEADER is not set, so link and revoke requests cannot be told apart by address; they share an anonymous ceiling. Set it to the header your proxy overwrites (x-real-ip, cf-connecting-ip, or x-forwarded-for with ZENITH_TRUSTED_PROXY_HOPS)."
  );
}
