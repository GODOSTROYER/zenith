/**
 * Request-scoped Supabase client for Route Handlers that receive a
 * NextRequest (our /api/* layer). Reads the session from the request's
 * cookies; middleware has already refreshed it, so writes are not needed.
 * Identity is verified with getClaims() — never getSession() — and then
 * checked against the sign-out revocation store, because a signature check
 * alone honours a token for its whole hour after sign-out (auth.md §3 H4; the
 * full story is in `src/lib/auth/session-revocation.ts`).
 */
import { createServerClient } from "@supabase/ssr";
import type { NextRequest } from "next/server";
import { SUPABASE_PUBLIC_KEY, SUPABASE_URL, isSupabaseConfigured } from "./env";
import { sessionCookieOptions } from "./cookies";
import { userFromClaims, type SessionUser } from "@/lib/auth/session";
import { isRevoked, type RevocableClaims } from "@/lib/auth/session-revocation";

/** The signed-in user plus the verified claims sign-out needs to revoke. */
export interface RequestSession {
  user: SessionUser;
  claims: RevocableClaims;
}

/**
 * Verified, unrevoked session of this request, or null (demo mode, signed out,
 * or signed out *earlier* with this very token).
 */
export async function sessionFromRequest(req: NextRequest): Promise<RequestSession | null> {
  if (!isSupabaseConfigured()) return null;
  const supabase = createServerClient(SUPABASE_URL, SUPABASE_PUBLIC_KEY, {
    // Read-only here, but the same flags as every other writer, so a future
    // write from this client cannot quietly fall back to the library defaults.
    cookieOptions: sessionCookieOptions(req.nextUrl.protocol),
    cookies: {
      getAll() {
        return req.cookies.getAll();
      },
      setAll() {
        /* middleware owns refresh writes */
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  const user = claims ? userFromClaims(claims) : null;
  if (!claims || !user) return null;
  if (await isRevoked(claims)) return null;
  return { user, claims };
}

export async function sessionUserFromRequest(req: NextRequest): Promise<SessionUser | null> {
  return (await sessionFromRequest(req))?.user ?? null;
}
