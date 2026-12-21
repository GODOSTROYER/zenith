/**
 * The server-side half of D1 (fail closed without an identity provider).
 *
 * The middleware already refuses every browser request when Supabase is
 * unconfigured and `ZENITH_DEMO_MODE` is not `1`. These helpers are the second
 * line, for every place that used to read "no Supabase keys" as "the caller is
 * the local admin": a request that reaches a handler some other way (a route
 * the middleware lets through, a server component, a script, a future matcher
 * change) still cannot become that admin unless demo mode was asked for.
 *
 * Both predicates come from `@/lib/supabase/env` as imports, not through
 * `authMode()`, so a test that mocks `isSupabaseConfigured` sees its mock here.
 */
import { ApiError } from "@/lib/server/errors";
import {
  AUTH_NOT_CONFIGURED_FIX,
  AUTH_NOT_CONFIGURED_MESSAGE,
  isDemoMode,
  isSupabaseConfigured,
} from "@/lib/supabase/env";

/** True only for the explicit auth-off demo: no keys AND the demo flag. */
export const demoAuthActive = (): boolean => !isSupabaseConfigured() && isDemoMode();

/** The 503 every fail-closed server path throws; the middleware's body says the same. */
export const authNotConfigured = (): ApiError =>
  new ApiError(AUTH_NOT_CONFIGURED_MESSAGE, 503, { fix: AUTH_NOT_CONFIGURED_FIX });

/**
 * Call where code is about to treat a session-less caller as the local demo
 * user. With auth unconfigured and no demo flag it throws the 503; otherwise it
 * returns and the caller's existing logic stands. (The Supabase-configured
 * branch is deliberately untouched: what a session-less caller gets there is
 * decided by the middleware and `route()`, not by this switch.)
 */
export function refuseIfAuthUnconfigured(): void {
  if (!isSupabaseConfigured() && !isDemoMode()) throw authNotConfigured();
}
