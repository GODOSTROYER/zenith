/**
 * Boot-time half of D1: a server with no identity provider must not start
 * serving as an open admin console.
 *
 * `authBootVerdict` is pure (inputs in, verdict out) so every branch is unit
 * tested without booting Next; `enforceAuthBoot` is the thin effectful wrapper
 * `src/instrumentation.ts` calls once per Node server process.
 *
 * Why at boot and not only per request: the middleware and `resolveActor`
 * already refuse every request (503) when auth is unconfigured, but a
 * production container that starts, passes no health check and serves 503s
 * forever is easy to miss. Refusing to boot puts the reason in the first line
 * of the container log and makes the orchestrator report a crash loop.
 *
 * Imports only lightweight configuration modules (no stores), so the
 * instrumentation file stays cheap and cannot pull the store in at boot.
 */
import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import { waitlistConfig } from "@/lib/waitlist/config";
import { demoModeFlag, isDemoMode, isSupabaseConfigured } from "@/lib/supabase/env";

export interface AuthBootInput {
  /** process.env.NODE_ENV */
  nodeEnv: string | undefined;
  /** isSupabaseConfigured(): what the bundle actually authenticates with (NEXT_PUBLIC_* are inlined at build) */
  supabaseConfigured: boolean;
  /** process.env.ZENITH_DEMO_MODE, raw */
  demoFlag: string | undefined;
}

export type AuthBootVerdict =
  | { kind: "ok"; mode: "supabase" | "demo" | "unconfigured"; warning?: string }
  | { kind: "fatal"; error: string };

const RULE = "=".repeat(78);

/** The flag exactly as `isDemoMode()` reads it (the one shared helper), with NODE_ENV taken from the input. */
const demoOn = ({ nodeEnv, demoFlag }: AuthBootInput): boolean => isDemoMode({ ZENITH_DEMO_MODE: demoFlag, NODE_ENV: nodeEnv });

export function authBootVerdict(input: AuthBootInput): AuthBootVerdict {
  const production = input.nodeEnv === "production";
  if (input.supabaseConfigured) {
    // Keys win: the demo flag cannot switch sign-in off on a configured server.
    return demoModeFlag({ ZENITH_DEMO_MODE: input.demoFlag }) === "on"
      ? {
          kind: "ok",
          mode: "supabase",
          warning:
            "[auth] ZENITH_DEMO_MODE=1 is set but Supabase is configured, so the flag is ignored and sign-in stays on. Unset ZENITH_DEMO_MODE to silence this.",
        }
      : { kind: "ok", mode: "supabase" };
  }

  if (demoOn(input)) {
    if (!production)
      return {
        kind: "ok",
        mode: "demo",
        warning:
          "[auth] Demo mode (ZENITH_DEMO_MODE=1): no sign-in, every visitor is the local admin. Local use only.",
      };
    return {
      kind: "ok",
      mode: "demo",
      warning: [
        RULE,
        "WARNING: ZENITH IS RUNNING IN DEMO MODE UNDER NODE_ENV=production",
        "",
        "  ZENITH_DEMO_MODE=1 and no Supabase keys: there is NO SIGN-IN.",
        "  EVERY VISITOR who can reach this port is a workspace ADMIN, and can",
        "  read and change every workspace, credential reference and deployment.",
        "",
        "  This is for a local or throwaway demo only. NOT FOR PRODUCTION.",
        "  To turn sign-in on: rebuild with NEXT_PUBLIC_SUPABASE_URL and",
        "  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, and unset ZENITH_DEMO_MODE.",
        RULE,
      ].join("\n"),
    };
  }

  const reason = [
    "[auth] Authentication is not configured: no NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "       in this build, and ZENITH_DEMO_MODE is not 1.",
    "Fix: build with NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (they are inlined at",
    "     build time), or set ZENITH_DEMO_MODE=1 for a local demo where every visitor is an admin.",
    "     See docs/RUNNING.md.",
  ].join("\n");
  if (production)
    return {
      kind: "fatal",
      error: `${RULE}\nREFUSING TO START: Zenith would serve every visitor as an unauthenticated admin.\n${reason}\n${RULE}`,
    };
  // Development (or an unknown NODE_ENV): keep the process up so the fix is a
  // restart away, but every request is refused with 503 by the middleware.
  return {
    kind: "ok",
    mode: "unconfigured",
    warning: `${reason}\nEvery page and API request will answer 503 until this is fixed.`,
  };
}

/** Process exit seam, replaced in tests. */
export interface AuthBootEffects {
  error: (message: string) => void;
  warn: (message: string) => void;
  exit: (code: number) => never;
}

const defaultEffects: AuthBootEffects = {
  error: (m) => console.error(m),
  warn: (m) => console.warn(m),
  exit: (code) => process.exit(code),
};

/**
 * Check, log, and stop the process on a fatal verdict. `process.exit` rather
 * than a throw: Next logs and swallows some instrumentation errors, and the
 * whole point is that this server must not come up.
 */
export function enforceAuthBoot(
  input: AuthBootInput = {
    nodeEnv: process.env.NODE_ENV,
    supabaseConfigured: isSupabaseConfigured(),
    demoFlag: process.env.ZENITH_DEMO_MODE,
  },
  effects: AuthBootEffects = defaultEffects
): AuthBootVerdict {
  let verdict: AuthBootVerdict;
  try {
    // The profile is opt-in. Refuse incoherent runtime settings before the
    // first request; names, not provider values, belong in startup errors.
    if (awsPrivateBetaEnabled()) {
      if (process.env.ZENITH_HOSTED_MODE?.trim() !== "1")
        throw new Error("Set ZENITH_HOSTED_MODE=1 for hosted, membership-only access.");
      if (!input.supabaseConfigured || !process.env.SUPABASE_SERVICE_ROLE_KEY?.trim())
        throw new Error("Configure Supabase sign-in and the server-only SUPABASE_SERVICE_ROLE_KEY for canonical admission checks.");
      if (demoModeFlag({ ZENITH_DEMO_MODE: input.demoFlag }) === "on")
        throw new Error("Disable ZENITH_DEMO_MODE for the private beta.");
      if (!waitlistConfig().adminIds.size)
        throw new Error("Configure a waitlist operator UUID in ZENITH_WAITLIST_ADMIN_IDS before enabling the private beta.");
    }
    verdict = authBootVerdict(input);
  } catch (error) {
    verdict = { kind: "fatal", error: `[auth] Private beta configuration refused: ${error instanceof Error ? error.message : "invalid settings"}` };
  }
  if (verdict.kind === "fatal") {
    effects.error(verdict.error);
    effects.exit(1);
  } else if (verdict.warning) {
    effects.warn(verdict.warning);
  }
  return verdict;
}
