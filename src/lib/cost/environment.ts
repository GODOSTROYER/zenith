/**
 * Server-side glue: the cost target and pricer for a stored environment.
 * Reads the environment's chosen target and its connection from the store.
 */
import { q } from "@/lib/db/store";
import type { AnyManifest, Environment } from "@/lib/domain/types";
import { changesetPricerFor, costTargetFor, estimateManifestCost, type CostTarget, type ManifestCostEstimate } from "./estimate";

export function environmentCostTarget(env: Environment): CostTarget {
  const conn = q.connection(env.connectionId);
  return costTargetFor(env, conn?.provider, conn?.region);
}

/** The pricer `diffManifests` uses for this environment's deploy plan. */
export function environmentPricer(env: Environment) {
  return changesetPricerFor(environmentCostTarget(env), { envName: env.name, envClass: env.class });
}

export function estimateForEnvironment(env: Environment, manifest: AnyManifest): ManifestCostEstimate {
  return estimateManifestCost(manifest, environmentCostTarget(env), { envName: env.name, envClass: env.class });
}

/** Cache key for anything derived from an environment's pricing. */
export function costTargetKey(env: Environment): string {
  const t = environmentCostTarget(env);
  return `${t.provider}|${t.region}|${t.simulated ? "sim" : "live"}`;
}
