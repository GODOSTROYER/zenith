/**
 * Server Supabase client for Server Components, Server Actions and Route
 * Handlers. A fresh client per request (never shared). Cookie writes from a
 * Server Component throw in Next — that's expected; middleware owns refresh.
 *
 * Every write goes through `sessionCookieWrite()` (./cookies): the Secure
 * decision, the 7-day max-age instead of the library's 400 days, and httpOnly
 * for server-written PKCE flow slots (the `linkIdentity` start).
 */
import { cookies, headers } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { sessionCookieOptions, sessionCookieWrite } from "./cookies";
import { SUPABASE_PUBLIC_KEY, SUPABASE_URL } from "./env";

async function forwardedProto(): Promise<string | null> {
  try {
    return (await headers()).get("x-forwarded-proto");
  } catch {
    return null; // outside a request scope: the configured origin decides
  }
}

export async function createClient() {
  const cookieStore = await cookies();
  // A protocol hint for the Secure decision when no public origin is
  // configured. `next start` sets x-forwarded-proto on every request it
  // serves; a caller who forges it only changes the flags on their own cookies.
  const proto = await forwardedProto();
  const cookieOptions = sessionCookieOptions(proto);
  return createServerClient(SUPABASE_URL, SUPABASE_PUBLIC_KEY, {
    cookieOptions,
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, sessionCookieWrite(name, options, { secure: cookieOptions.secure, server: true }));
          }
        } catch {
          // Called from a Server Component: writes are impossible here and
          // unnecessary — middleware refreshes the session on every request.
        }
      },
    },
  });
}
