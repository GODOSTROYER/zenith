/**
 * Environment tiers (product decision D2): the ONE tier concept for "does a
 * deploy to this environment need an authenticator step-up (AAL2)?".
 *
 * Integration note: fix/modes-deploy-cost introduced this module and
 * fix/auth-hardening shipped the D2 policy (`src/lib/auth/step-up-policy.ts`).
 * They are merged here: the policy resolves the stored target and asks
 * `environmentTier`; nothing else classifies environments for MFA.
 *
 * - `simulated`: a STORED Sandbox or LocalStack connection. Nothing real
 *   changes and nothing is billed, so deploys never need step-up.
 * - `production`: any environment whose policy requires approval (or does not
 *   say), or whose class is not sandbox/staging. Deploys need step-up.
 * - `unverified`: a non-production class on a connection that could not be
 *   proven (missing, dangling or from another workspace). Unknown fails safe:
 *   deploys need step-up.
 * - `standard`: a sandbox/staging-class environment on a real, verified
 *   connection with no approval policy. No step-up.
 *
 * Trust and security actions (invites, secrets, connections, deploy.approve,
 * API-key mutations, admin actions) step up regardless of tier: see
 * `trustOrSecurityAction` and `privilegedRoute` in `src/lib/auth/mfa-routes.ts`.
 */
import type { Environment } from "./types";

export type EnvironmentTier = "simulated" | "standard" | "unverified" | "production";

/** Providers that simulate: no real infrastructure, credentials or spend behind them. */
export const SIMULATED_PROVIDERS: ReadonlySet<string> = new Set(["sandbox", "localstack"]);
/** Environment classes that are, by their stored class, not production-tier. */
export const NON_PRODUCTION_CLASSES: ReadonlySet<string> = new Set(["sandbox", "staging"]);

/**
 * `connectionProvider` is the provider of the environment's STORED connection
 * in the caller's workspace, or `undefined` when that cannot be proven. It is
 * never a client claim, and `undefined` is never "probably sandbox".
 */
export function environmentTier(env: Pick<Environment, "class" | "policies">, connectionProvider: string | undefined): EnvironmentTier {
  if (connectionProvider && SIMULATED_PROVIDERS.has(connectionProvider)) return "simulated";
  if (env.policies?.approvalRequired !== false) return "production";
  if (!NON_PRODUCTION_CLASSES.has(env.class)) return "production";
  if (!connectionProvider) return "unverified";
  return "standard";
}

/** D2: step-up for production-tier (incl. approval-required) and unverifiable targets only. */
export function deployNeedsStepUp(tier: EnvironmentTier): boolean {
  return tier === "production" || tier === "unverified";
}
