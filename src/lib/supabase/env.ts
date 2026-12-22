/**
 * Supabase configuration, read once. With no keys present Zenith FAILS CLOSED
 * (D1): the middleware answers 503, the actor resolver throws, and a
 * production server refuses to boot. Local demo mode (a single local "You"
 * who is admin everywhere, no sign-in) is an explicit opt-in:
 * `ZENITH_DEMO_MODE=1`. See `authMode()` below.
 *
 * Supports both the current publishable-key variable and the legacy anon-key
 * name so a cloud project or `supabase start` output can be pasted as-is.
 */
import { awsPrivateBetaEnabled } from "@/lib/beta/profile";

export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() || "";
// `||`, not `??`: an empty NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY= line (as in
// .env.local.example) must fall through to the legacy anon key, not win as "".
export const SUPABASE_PUBLIC_KEY =
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
  "";

/** True when the public client can be constructed. Safe to call anywhere. */
export const isSupabaseConfigured = (): boolean =>
  Boolean(SUPABASE_URL && SUPABASE_PUBLIC_KEY);

/* ------------------------------- Auth mode -------------------------------- */

type EnvLike = Readonly<Record<string, string | undefined>>;

/**
 * THE one reading of `ZENITH_DEMO_MODE` (integration item 4): the fail-closed
 * boot and request path (`isDemoMode`, `authMode`), the ephemeral demo signing
 * key (`src/lib/capabilities/demo-signing-key.ts`) and the compute snapshot
 * fallback all go through here, so they can never disagree about the flag.
 *
 * Exactly `"1"` → `on`, exactly `"0"` → `off`, anything else (including
 * "true"/"yes") → `unset`: a fail-closed switch takes one spelling only.
 * Edge-safe (no Node API) and read on every call, never captured at module
 * load: it is a server-only variable, so Next does not inline it.
 */
export function demoModeFlag(env: EnvLike = process.env): "on" | "off" | "unset" {
  const flag = env.ZENITH_DEMO_MODE?.trim();
  if (flag === "1") return "on";
  if (flag === "0") return "off";
  return "unset";
}

/**
 * Whether the auth-off demo is on.
 *
 * Under vitest (`NODE_ENV === "test"`) an unset flag counts as demo. Thousands
 * of existing route and store tests were written against the auth-off local
 * admin (they call handlers with a bare `NextRequest` and no session), and
 * NODE_ENV=test is never a deployed server: `next start` forces production and
 * `next dev` forces development, so this cannot open a real install. A test
 * that wants to prove the fail-closed path sets `ZENITH_DEMO_MODE=0`, which
 * wins over the test default (see tests/auth/demo-mode.test.ts).
 */
export function isDemoMode(env: EnvLike = process.env): boolean {
  if (awsPrivateBetaEnabled(env)) return false;
  const flag = demoModeFlag(env);
  if (flag === "on") return true;
  if (flag === "off") return false;
  return env.NODE_ENV === "test";
}

/**
 * Whether ANY public Supabase variable is set (URL, publishable key or legacy
 * anon key). Stricter than `isSupabaseConfigured` (which needs a usable pair):
 * a half-configured deployment is still a deployment, so the ephemeral demo
 * signing key refuses it.
 */
export function anySupabaseVariableSet(env: EnvLike = process.env): boolean {
  return [env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, env.NEXT_PUBLIC_SUPABASE_ANON_KEY].some((v) => Boolean(v?.trim()));
}

export type AuthMode = "supabase" | "demo" | "unconfigured";

/**
 * The one answer to "how does this server authenticate people":
 * - `supabase`: keys are present; every caller is a verified session (or a
 *   credential the route checks itself). The demo flag is ignored.
 * - `demo`: no keys and `ZENITH_DEMO_MODE=1`; every visitor is the local admin.
 * - `unconfigured`: no keys and no flag; nothing is served (fail closed).
 *
 * Consumers that tests mock (`vi.mock("@/lib/supabase/env", … isSupabaseConfigured)`)
 * should combine the two exported predicates themselves rather than call this,
 * because a module-internal call does not see a mocked export.
 */
export function authMode(): AuthMode {
  if (isSupabaseConfigured()) return "supabase";
  return isDemoMode() ? "demo" : "unconfigured";
}

/** The sentence every fail-closed surface uses, so the fix reads the same everywhere. */
export const AUTH_NOT_CONFIGURED_MESSAGE =
  "Authentication is not configured on this server, so it serves nobody.";
export const AUTH_NOT_CONFIGURED_FIX =
  "Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to turn sign-in on, " +
  "or set ZENITH_DEMO_MODE=1 for a local demo with no sign-in where every visitor is an admin (never in production).";

/* ---------------------------- OAuth providers ----------------------------- */

/** The providers Zenith knows how to label. A name outside this list gets no button. */
export const KNOWN_OAUTH_PROVIDERS = ["github", "google"] as const;
export type OAuthProvider = (typeof KNOWN_OAUTH_PROVIDERS)[number];

/** Button copy, so no provider name is ever built by string-casing. */
export const OAUTH_PROVIDER_LABEL: Record<OAuthProvider, string> = {
  github: "GitHub",
  google: "Google",
};

/**
 * Which OAuth buttons to render — configuration, never a guess. Enabling a
 * provider is a Supabase dashboard action (Authentication → Providers), so a
 * button the operator has not listed here would open a provider the project
 * cannot complete. Unknown names are dropped with a warning rather than
 * rendered: a typo should be visible in the console, not a dead button.
 */
export function parseOAuthProviders(raw: string | undefined | null): OAuthProvider[] {
  const known: readonly string[] = KNOWN_OAUTH_PROVIDERS;
  const out = new Set<OAuthProvider>();
  for (const part of (raw ?? "").split(",")) {
    const name = part.trim().toLowerCase();
    if (!name) continue;
    if (!known.includes(name)) {
      console.warn(
        `Ignoring unknown OAuth provider "${name}" in NEXT_PUBLIC_SUPABASE_OAUTH_PROVIDERS. ` +
          `Known providers: ${known.join(", ")}. Fix the spelling or drop the name.`
      );
      continue;
    }
    out.add(name as OAuthProvider);
  }
  return [...out];
}

/** Read once. The literal `process.env.NEXT_PUBLIC_…` is what Next inlines. */
export const SUPABASE_OAUTH_PROVIDERS = parseOAuthProviders(
  process.env.NEXT_PUBLIC_SUPABASE_OAUTH_PROVIDERS
);

/** Public routes that never require a session. Everything else does. */
export const PUBLIC_PATHS = [
  "/",
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/auth",
  // The landing call to action asks who is here; it must answer signed-out too.
  "/api/me",
  // The hosted edge worker's admission call: authenticated by a shared
  // bearer secret inside the handler, never by a browser session.
  "/api/hosted/policy",
] as const;

/** Local file demos alone may open a recorded preview without a signed-in member. */
export function publicDemoPreviewsEnabled(): boolean {
  return authMode() === "demo" && (!process.env.ZENITH_STORE || process.env.ZENITH_STORE === "file") &&
    (!process.env.ZENITH_HOSTED_MODE || process.env.ZENITH_HOSTED_MODE === "0");
}
const PREVIEW_PAGE = /^\/preview\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+$/;

/**
 * Background-work routes authenticate with a bearer secret, not a session:
 * the scheduler that calls them has no cookie. They check the secret before
 * touching anything, so letting them past the session gate exposes nothing.
 */
const INTERNAL_PREFIX = "/api/internal/";

export function isPublicPath(pathname: string): boolean {
  return (
    // Only the owner sign-in page is public; admin children and APIs stay protected.
    pathname === "/admin" ||
    // Only the exact public waitlist page and intake endpoint bypass the session gate.
    pathname === "/waitlist" ||
    pathname === "/api/waitlist" ||
    // Public policy access must not expose any future nested routes.
    pathname === "/privacy" ||
    pathname === "/terms" ||
    PUBLIC_PATHS.some((p) => pathname === p || (p !== "/" && pathname.startsWith(`${p}/`))) ||
    (PREVIEW_PAGE.test(pathname) && publicDemoPreviewsEnabled()) ||
    pathname.startsWith(INTERNAL_PREFIX)
  );
}
