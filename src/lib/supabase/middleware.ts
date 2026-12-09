/**
 * Session refresh + route protection, run by src/middleware.ts on every
 * matched request. Follows the @supabase/ssr contract: getAll/setAll on both
 * the request (so Server Components see the refreshed token) and the
 * response (so the browser stores it). Identity is verified with getClaims()
 * — never getSession() — per Supabase's server-side guidance.
 */
import { createServerClient } from "@supabase/ssr";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { sessionCookieOptions, sessionCookieWrite } from "./cookies";
import {
  AUTH_NOT_CONFIGURED_FIX,
  AUTH_NOT_CONFIGURED_MESSAGE,
  SUPABASE_PUBLIC_KEY,
  SUPABASE_URL,
  isDemoMode,
  isPublicPath,
  isSupabaseConfigured,
} from "./env";

/**
 * Files a browser asks for on its own while showing the 503 page. They carry
 * no data, and refusing them only adds console noise to an already-clear
 * refusal. Everything else — every page, every API, `/api/me` (the container
 * HEALTHCHECK) included — is refused, so an unconfigured container reads as
 * unhealthy rather than as a working app.
 */
const UNCONFIGURED_PASSTHROUGH = new Set(["/favicon.ico", "/robots.txt"]);

const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * D1: no Supabase keys and no `ZENITH_DEMO_MODE=1` → serve nobody. This used
 * to fall through to `NextResponse.next()`, which made every caller the local
 * admin; a production image built without keys was an open admin console.
 */
function refuseUnconfigured(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  const headers = { "cache-control": "no-store", "retry-after": "3600" };
  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: { message: AUTH_NOT_CONFIGURED_MESSAGE, fix: AUTH_NOT_CONFIGURED_FIX } },
      { status: 503, headers }
    );
  }
  const body =
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Authentication is not configured · Zenith</title>` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"></head>` +
    `<body style="font-family:system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;line-height:1.5">` +
    `<h1>Authentication is not configured</h1>` +
    `<p>${escapeHtml(AUTH_NOT_CONFIGURED_MESSAGE)}</p>` +
    `<p><strong>Fix:</strong> ${escapeHtml(AUTH_NOT_CONFIGURED_FIX)}</p>` +
    `<p>See docs/RUNNING.md.</p></body></html>`;
  return new NextResponse(body, {
    status: 503,
    headers: { ...headers, "content-type": "text/html; charset=utf-8" },
  });
}

export async function updateSession(request: NextRequest): Promise<NextResponse> {
  if (!isSupabaseConfigured()) {
    // Explicit demo (ZENITH_DEMO_MODE=1, or vitest's default — see isDemoMode):
    // no auth gate, the single local admin. Anything else fails closed.
    if (isDemoMode()) return NextResponse.next({ request });
    if (UNCONFIGURED_PASSTHROUGH.has(request.nextUrl.pathname)) return NextResponse.next({ request });
    return refuseUnconfigured(request);
  }

  let supabaseResponse = NextResponse.next({ request });
  const withSessionCookies = (response: NextResponse): NextResponse => {
    for (const cookie of supabaseResponse.cookies.getAll()) response.cookies.set(cookie);
    return response;
  };

  // Flags and lifetime from ./cookies: this refresh is what re-issues the
  // 7-day sliding max-age on activity (the library would write 400 days).
  const cookieOptions = sessionCookieOptions(request.nextUrl.protocol);
  const supabase = createServerClient(SUPABASE_URL, SUPABASE_PUBLIC_KEY, {
    cookieOptions,
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        supabaseResponse = withSessionCookies(NextResponse.next({ request }));
        for (const { name, value, options } of cookiesToSet) {
          supabaseResponse.cookies.set(name, value, sessionCookieWrite(name, options, { secure: cookieOptions.secure, server: true }));
        }
      },
    },
  });

  // IMPORTANT: no logic between client creation and getClaims() — it also
  // performs the token refresh that keeps users signed in.
  const { data, error } = await supabase.auth.getClaims();
  if (error) {
    console.warn("[auth] Session verification failed", {
      name: error.name,
      code: error.code,
      status: error.status,
    });
  }
  const unavailable = isAuthRetryableFetchError(error);
  const signedIn = Boolean(data?.claims);
  const { pathname } = request.nextUrl;

  if (!signedIn && !isPublicPath(pathname)) {
    if (pathname.startsWith("/api/")) {
      return withSessionCookies(NextResponse.json(
        { error: { message: "Sign in to use the API.", fix: "Open /login, then retry." } },
        { status: 401, headers: { "cache-control": "no-store" } }
      ));
    }
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    // The query is part of where they were going: `/apps/accept?token=…` is
    // nothing without its token, so the whole path+query comes back as `next`.
    url.searchParams.set("next", `${pathname}${request.nextUrl.search}`);
    if (unavailable) url.searchParams.set("error", "auth_unavailable");
    return withSessionCookies(NextResponse.redirect(url));
  }

  // Signed-in users skip the auth pages. Where they go instead depends on
  // whether they belong to a workspace, and the member table is not readable
  // from the edge — so this hands the question to /auth/continue rather than
  // assuming /overview, which is the empty screen for a brand-new account.
  if (signedIn && ["/login", "/signup"].includes(pathname)) {
    const requested = request.nextUrl.searchParams.get("next");
    const url = request.nextUrl.clone();
    url.pathname = "/auth/continue";
    url.search = "";
    if (requested) url.searchParams.set("next", requested);
    return withSessionCookies(NextResponse.redirect(url));
  }

  return supabaseResponse;
}
