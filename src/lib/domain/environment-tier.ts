/**
 * Environment tiers (product decision D2): which deploys need MFA step-up.
 *
 * - `simulated`: the environment runs on Sandbox or LocalStack. Nothing real
 *   changes and nothing is billed, so deploys never need step-up.
 * - `production`: a production-class environment, or any environment whose
 *   policy requires approval. Deploys need step-up.
 * - `standard`: everything else (a non-production environment on a real
 *   cloud without an approval policy). No step-up.
 *
 * NOTE for integration: fix session 1 (auth/MFA) owns the D2 policy. This
 * module is the single tier concept both branches should share; if session 1
 * ships its own helper, keep one and point the other at it.
 */
import type { Environment } from "./types";

export type EnvironmentTier = "simulated" | "standard" | "production";

const SIMULATED_PROVIDERS = new Set(["sandbox", "localstack"]);

export function environmentTier(env: Pick<Environment, "class" | "policies">, connectionProvider: string | undefined): EnvironmentTier {
  if (SIMULATED_PROVIDERS.has(connectionProvider ?? "sandbox")) return "simulated";
  if (env.class === "production" || env.policies.approvalRequired) return "production";
  return "standard";
}

/** D2: step-up only for production-tier (or approval-required) deploys. */
export function deployNeedsStepUp(tier: EnvironmentTier): boolean {
  return tier === "production";
}
