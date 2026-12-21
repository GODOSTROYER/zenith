/**
 * Sign out everywhere.
 *
 *   DELETE /api/account/sessions → { appSessionsEnded }
 *
 * Two session systems end here, in the order that makes the answer true: the
 * hosted app sessions first (they are opaque cookies this server issued and
 * nothing else can end them), then every Supabase refresh token for this user.
 * Doing it the other way round would leave a window where the identity is gone
 * and an app host is still serving pages to the same browser.
 *
 * This one includes the caller's own session — that is the point of it — so the
 * page that calls this navigates to /login afterwards.
 *
 * Deleting the refresh tokens does not end the access tokens already issued
 * (they verify by signature for up to an hour), so the sign-out is also
 * recorded in the revocation store — `src/lib/auth/session-revocation.ts`.
 */
import { terminateAppSessionsForSubject } from "@/lib/hosted/access";
import { log } from "@/lib/log";
import { requireAccountUser } from "@/lib/server/account";
import { ApiError, route } from "@/lib/server/context";
import { createClient } from "@/lib/supabase/server";
import { sessionFromRequest } from "@/lib/supabase/route";
import { recordSignOut } from "@/lib/auth/session-revocation";

export const dynamic = "force-dynamic";

export const DELETE = route(async (req) => {
  const user = requireAccountUser();
  // Read before GoTrue deletes the session: afterwards the claims are all that
  // identify which token to refuse.
  const session = await sessionFromRequest(req);

  const appSessionsEnded = await terminateAppSessionsForSubject(user.id, "signed_out");
  if (appSessionsEnded)
    log.info("app sessions terminated by sign-out-everywhere", {
      scope: "hosted.access",
      ended: appSessionsEnded,
    });

  const supabase = await createClient();
  const { error } = await supabase.auth.signOut({ scope: "global" });
  // GoTrue has deleted the refresh tokens; the access tokens already issued
  // to every device still verify by signature for up to an hour. The per-user
  // cutoff refuses all of them on every instance (auth.md §3 H4). Recorded
  // even when GoTrue refused: the caller asked for every session to end, and
  // the local refusal is the part this server can guarantee.
  if (session && session.user.id === user.id) await recordSignOut(session.claims, { everySession: true });
  if (error)
    throw new ApiError(`Your other sessions were not all ended: ${error.message}`, 502, {
      fix: `Try again. The ${appSessionsEnded} hosted app session${appSessionsEnded === 1 ? "" : "s"} already ended; the Zenith sign-ins have not.`,
    });

  return { appSessionsEnded };
});
