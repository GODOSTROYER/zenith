/**
 * POST /auth/signout — ends the platform session and returns to the sign-in
 * page.
 *
 * Hosted apps hold their own sessions (`src/lib/hosted/access`), so signing
 * out of Zenith terminates every app session of this subject **before** the
 * identity provider is told and before the redirect is sent: the next request
 * an app host sees from that browser is denied. A failure to terminate them is
 * logged loudly rather than allowed to block sign-out, which must always work.
 *
 * The Zenith session itself ends twice: in GoTrue (the refresh token) and in
 * the revocation store (the access token already in the browser, or copied
 * out of it) — see the comment at the signOut call.
 */
import { NextResponse, type NextRequest } from "next/server";
import { terminateAppSessionsForSubject } from "@/lib/hosted/access";
import { log } from "@/lib/log";
import { ensureBoot } from "@/lib/server/boot";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { sessionFromRequest } from "@/lib/supabase/route";
import { recordSignOut } from "@/lib/auth/session-revocation";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/auth/destination";
import { publicOrigin } from "@/lib/auth/public-origin";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (isSupabaseConfigured()) {
    const session = await sessionFromRequest(request).catch(() => null);
    const user = session?.user;
    if (user) {
      try {
        await ensureBoot(); // the authority is opened by boot, not by this route
        const ended = await terminateAppSessionsForSubject(user.id, "signed_out");
        if (ended) log.info("app sessions terminated on sign-out", { scope: "hosted.access", ended });
      } catch (err) {
        log.error("app sessions were not terminated on sign-out", { scope: "hosted.access", error: err });
      }
    }
    // Default scope is GLOBAL (auth-js `signOut({ scope: "global" })`):
    // GoTrue's POST /logout?scope=global deletes every session of this user in
    // `auth.sessions`, and with them every refresh token. That alone leaves
    // each already-issued access token verifying for the rest of its hour —
    // `getClaims()` checks a signature — so the session is then recorded as
    // revoked for every instance (auth.md §3 H4): this token's `session_id`
    // until its `exp`, and a per-user cutoff for the other devices' tokens.
    // Recorded AFTER the GoTrue call so a token refreshed while it was in
    // flight is covered, and recorded even when that call failed, because a
    // refused /logout is exactly when the local refusal matters most.
    const supabase = await createClient();
    let error: unknown;
    try {
      error = (await supabase.auth.signOut())?.error;
    } catch (thrown) {
      error = thrown;
    }
    if (error) log.error("identity provider sign-out failed; the session is revoked locally only", { scope: "auth.signout", error });
    if (session) await recordSignOut(session.claims, { everySession: true });
  }
  const form = await request.formData().catch(() => null);
  const value = form?.get("next");
  const next = safeNextPath(typeof value === "string" ? value : undefined);
  // The owner console has its own public sign-in page. Return there after
  // switching accounts while keeping all session cleanup above intact.
  const origin = publicOrigin(request);
  if (next === "/admin") return NextResponse.redirect(new URL("/admin", origin), { status: 303 });
  const login = new URL("/login", origin);
  if (next) login.searchParams.set("next", next);
  return NextResponse.redirect(login, { status: 303 });
}
