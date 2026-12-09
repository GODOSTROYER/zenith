/**
 * The one definition of how Zenith's `sb-*` auth cookies are written — for the
 * browser client, the Server Component/Route Handler client, the per-request
 * /api client and the middleware refresh alike. Four writers with four ideas
 * of the flags is how the audit found `httpOnly=false`, no `Secure` and a
 * 400-day lifetime (auth.md §3 C2): nothing here was ever configured.
 *
 * Imported by a "use client" module, so this file must stay free of Node and
 * `next/headers` imports.
 *
 * ── How @supabase/ssr 0.12.5 applies options (read from its dist/main/cookies.js)
 *
 *   * `cookieOptions` is spread over `DEFAULT_COOKIE_OPTIONS` (path "/",
 *     sameSite "lax", httpOnly false, maxAge 400 days) for every write, so
 *     `secure`, `sameSite`, `path` and `domain` passed here ARE honoured.
 *   * `maxAge` is NOT: after the spread the library re-assigns
 *     `maxAge: DEFAULT_COOKIE_OPTIONS.maxAge` (400 days) on every set, and
 *     `maxAge: 0` on every removal. Passing `cookieOptions.maxAge` is a silent
 *     no-op. The only place a shorter lifetime can be imposed is the `setAll`
 *     we hand the library, which is why every writer funnels its batch through
 *     `sessionCookieWrite()` below — and why the browser client gets an
 *     explicit document.cookie adapter instead of the library's built-in one.
 *
 * ── Lifetime: SESSION_COOKIE_MAX_AGE (7 days), sliding
 *
 * The cookie carries the access token (1 h) and the refresh token. Every token
 * refresh — middleware `getClaims()` on the first request after the access
 * token expires, or the browser client's auto-refresh while a tab is open —
 * re-writes the cookie, which re-issues the 7-day max-age. So an active user is
 * never signed out by this, and a stolen-then-idle cookie (or an abandoned
 * shared machine) stops working a week after last use instead of 400 days.
 * Removals keep the library's `maxAge: 0`.
 *
 * ── Secure: production AND an https origin (see `cookieSecure`)
 *
 * `Secure` everywhere in production would be wrong in one real case: a
 * production build served over plain http://localhost (the local e2e run,
 * `docker compose up` on a laptop). Safari, and any browser addressed by a LAN
 * IP, drops a Secure cookie set over http — sign-in would "succeed" and the next
 * request would be signed out. So the flag follows the origin the browser
 * actually uses:
 *   1. not NODE_ENV=production → never Secure (next dev on http);
 *   2. in the browser → `location.protocol` (the ground truth: it is the origin
 *      document.cookie writes for);
 *   3. on the server → the configured public origin (NEXT_PUBLIC_SITE_URL, else
 *      ZENITH_PLATFORM_ORIGIN / ZENITH_AGENT_ORIGIN, as `publicOrigin()` reads
 *      it), because behind a TLS-terminating proxy the request itself is http;
 *   4. else the request's protocol, when the caller knows it;
 *   5. else Secure — an unknown production origin fails safe.
 * Secure only stops the cookie leaving over plain http; it is not an XSS
 * defence. HSTS (agent 2's headers) is what keeps the browser on https.
 *
 * ── httpOnly: not possible for the session cookie. The trade-off, stated.
 *
 * The browser client (`createBrowserClient`, used by the sign-in/sign-up form,
 * MFA enrol/challenge, account profile and identities pages and the owner
 * console entry) keeps its session in cookies and reads it with
 * `document.cookie`: `auth.mfa.*`, `updateUser`, `getUserIdentities`,
 * `unlinkIdentity`, `signOut({ scope: "local" })` and auto-refresh all need the
 * access/refresh token in page JavaScript. An httpOnly `sb-*-auth-token` is
 * invisible to it (the browser client would believe it is signed out) and,
 * worse, cannot be overwritten from JavaScript, so the next client-side
 * refresh or sign-out would silently fail to replace the server-written cookie.
 * httpOnly sessions need every one of those calls moved behind server routes
 * first; that is a product change, not a flag. Until then the session cookie
 * stays `httpOnly: false`, and the exposure is: script injected into a Zenith
 * page (XSS) can read the refresh token. It is bounded by
 *   * the nonce-based CSP (agent 2), which is what stops the script running;
 *   * this file's 7-day sliding max-age instead of 400 days;
 *   * server-side revocation (`src/lib/auth/session-revocation.ts`): sign-out
 *     deletes the session in GoTrue (the refresh token dies) and records the
 *     JWT's `session_id`, so a copied access token is refused by every /api
 *     route at once rather than for the rest of its hour;
 *   * MFA step-up on privileged routes, which a copied aal1 token cannot pass.
 *
 * ── httpOnly where it IS possible: server-written PKCE flow slots
 *
 * auth-js stores each PKCE flow's verifier in its own slot,
 * `<storageKey>-flow-<flowId>-code-verifier`. A slot written by the SERVER
 * client (today: `POST /api/account/identities/link`, which calls
 * `linkIdentity`) is read back only by the server (`/auth/callback`'s
 * `exchangeCodeForSession(code, { flowId })`), and its name is unique to that
 * flow, so no browser-side write ever needs to replace it: it is written
 * httpOnly. A browser-started flow (sign-in with OAuth, sign-up, password
 * reset) writes its own slot through document.cookie, where httpOnly cannot be
 * set at all, and is unaffected.
 * The two SHARED PKCE keys — the fixed `<storageKey>-code-verifier` and the
 * `<storageKey>-flows-code-verifier` index — stay readable: browser flows
 * read-modify-write them, and an httpOnly copy left by a server flow would make
 * those writes fail silently (a stale verifier would then burn the next
 * browser flow's auth code). The one cost of an httpOnly slot: the browser
 * client cannot delete it on sign-out or ring eviction, so an abandoned
 * server-started flow's slot lives until its max-age. It holds a verifier that
 * is useless without that flow's single-use auth code.
 */

/** Seven days, re-issued on every token refresh (see the header). */
export const SESSION_COOKIE_MAX_AGE = 7 * 24 * 60 * 60;

/** The cookie flags @supabase/ssr honours, for the `cookieOptions` client option. */
export interface SessionCookieOptions {
  path: "/";
  sameSite: "lax";
  secure: boolean;
  httpOnly: false;
}

/** What a `setAll` batch entry's options look like (a superset is fine). */
export interface CookieWriteOptions {
  path?: string;
  domain?: string;
  sameSite?: boolean | "lax" | "strict" | "none";
  secure?: boolean;
  httpOnly?: boolean;
  maxAge?: number;
  expires?: Date;
  priority?: "low" | "medium" | "high";
  partitioned?: boolean;
  [key: string]: unknown;
}

const isProduction = (): boolean => process.env.NODE_ENV === "production";

/**
 * The configured public origin's protocol, if one is configured and valid.
 * `NEXT_PUBLIC_SITE_URL` is spelled literally so Next inlines it; the two
 * server-only names are undefined in the browser, which is fine because the
 * browser never gets this far (`location` answers first).
 */
function configuredProtocol(): string | undefined {
  for (const raw of [
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.ZENITH_PLATFORM_ORIGIN,
    process.env.ZENITH_AGENT_ORIGIN,
  ]) {
    const value = raw?.trim();
    if (!value) continue;
    try {
      return new URL(value).protocol;
    } catch {
      /* malformed: try the next name */
    }
  }
  return undefined;
}

/**
 * Whether `sb-*` cookies get the Secure flag. The decision order is in the
 * header; `requestProtocol` is `"https:"`/`"http:"` (a URL's `.protocol`) or a
 * bare `x-forwarded-proto` value.
 */
export function cookieSecure(requestProtocol?: string | null): boolean {
  if (!isProduction()) return false;
  if (typeof location !== "undefined" && typeof location.protocol === "string")
    return location.protocol === "https:";
  const configured = configuredProtocol();
  if (configured) return configured === "https:";
  if (requestProtocol) return requestProtocol.replace(/:$/, "").split(",")[0].trim().toLowerCase() === "https";
  return true;
}

/** The `cookieOptions` every Supabase client in this app is built with. */
export function sessionCookieOptions(requestProtocol?: string | null): SessionCookieOptions {
  return { path: "/", sameSite: "lax", secure: cookieSecure(requestProtocol), httpOnly: false };
}

/** A per-flow PKCE verifier slot (possibly a chunk of one), never the shared keys. */
const PKCE_FLOW_SLOT = /-flow-[A-Za-z0-9_-]{8,64}-code-verifier(?:\.\d+)?$/;

/**
 * One cookie write as it should leave this app: the library's options with the
 * Secure decision applied and the 400-day max-age replaced by ours. Deletions
 * (`maxAge: 0`, or an `expires` in the past) are left as deletions. `server`
 * says whether the writer is a server client, which may set httpOnly on a
 * PKCE flow slot (see the header); document.cookie cannot, so the browser
 * adapter passes false.
 */
export function sessionCookieWrite(
  name: string,
  options: CookieWriteOptions | undefined,
  context: { secure: boolean; server: boolean }
): CookieWriteOptions {
  const out: CookieWriteOptions = { ...(options ?? {}), path: options?.path ?? "/", sameSite: "lax", secure: context.secure };
  const deleting = options?.maxAge === 0 || (options?.expires instanceof Date && options.expires.getTime() <= Date.now());
  if (!deleting) {
    out.maxAge = SESSION_COOKIE_MAX_AGE;
    delete out.expires;
  }
  out.httpOnly = context.server && PKCE_FLOW_SLOT.test(name);
  return out;
}

/* --------------------------- browser cookie adapter --------------------------- */

function serializeCookie(name: string, value: string, options: CookieWriteOptions): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  if (options.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
  if (options.domain) parts.push(`Domain=${options.domain}`);
  parts.push(`Path=${options.path ?? "/"}`);
  if (options.expires) parts.push(`Expires=${options.expires.toUTCString()}`);
  parts.push("SameSite=Lax");
  if (options.secure) parts.push("Secure");
  return parts.join("; ");
}

function parseDocumentCookies(source: string): { name: string; value: string }[] {
  const out: { name: string; value: string }[] = [];
  for (const pair of source.split(";")) {
    const eq = pair.indexOf("=");
    if (eq < 0) continue;
    const name = pair.slice(0, eq).trim();
    if (!name) continue;
    const raw = pair.slice(eq + 1).trim().replace(/^"(.*)"$/, "$1");
    let value = raw;
    try {
      value = decodeURIComponent(raw);
    } catch {
      /* not percent-encoded by us: keep it as is */
    }
    out.push({ name, value });
  }
  return out;
}

/**
 * The browser client's cookie methods: the same document.cookie read/write the
 * library does by default (percent-encoded values, the encoding the library's
 * `cookie` dependency uses, so cookies written by either side read back), but
 * with every write passed through `sessionCookieWrite()` — the only way to give
 * a browser-side token refresh the 7-day max-age instead of 400 days.
 */
export function browserCookieMethods(): {
  getAll: () => { name: string; value: string }[];
  setAll: (cookies: { name: string; value: string; options: CookieWriteOptions }[]) => void;
} {
  return {
    getAll: () => (typeof document === "undefined" ? [] : parseDocumentCookies(document.cookie)),
    setAll: (cookies) => {
      if (typeof document === "undefined") return;
      const secure = cookieSecure();
      for (const { name, value, options } of cookies)
        document.cookie = serializeCookie(name, value, sessionCookieWrite(name, options, { secure, server: false }));
    },
  };
}
