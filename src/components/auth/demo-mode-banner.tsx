/**
 * The D1 demo-mode banner: whenever this server runs with no sign-in
 * (`ZENITH_DEMO_MODE=1`, no Supabase keys), every page says so at the top.
 *
 * Shown in every NODE_ENV, not only production: "every visitor is an admin"
 * is just as true on a laptop bound to 0.0.0.0, and one rule is easier to
 * trust than a rule with an exception.
 *
 * A server component that reads the flag per request. `connection()` opts the
 * render out of static prerendering: ZENITH_DEMO_MODE is a runtime variable
 * (an image is built once and run with or without it), so a value captured at
 * `next build` would show the wrong answer — or none — on every static page.
 */
import { connection } from "next/server";
import { isDemoMode, isSupabaseConfigured } from "@/lib/supabase/env";
import styles from "./demo-mode-banner.module.css";

/** Pure predicate, exported for the test: the banner shows exactly when demo auth is live. */
export const demoBannerVisible = (): boolean => !isSupabaseConfigured() && isDemoMode();

export const DEMO_BANNER_TEXT =
  "Demo mode — no sign-in, every visitor is an admin. Not for production.";

export async function DemoModeBanner() {
  await connection();
  if (!demoBannerVisible()) return null;
  return (
    <div role="status" data-demo-mode-banner="" className={styles.banner}>
      {DEMO_BANNER_TEXT}{" "}
      <span className={styles.fix}>
        Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY to turn sign-in on.
      </span>
    </div>
  );
}
