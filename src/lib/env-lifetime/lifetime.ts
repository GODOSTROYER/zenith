/**
 * How long a private-beta AWS environment may run before a person has to decide again.
 *
 * Expiry never deletes. It stops NEW deploys to the environment and opens a teardown review for an admin; stop, rollback
 * and teardown keep working. Pure module, safe in the browser; the database sweep is in `sweep.ts`, and the same rules are
 * enforced inside the reservation transaction by `zenith_environment_start_block` (migration 0035).
 */
import type { CloudConnection, Environment } from "@/lib/domain/types";

export const BETA_LIFETIME_HOURS = 7 * 24;
export const MAX_LIFETIME_HOURS = 14 * 24;
/** Warnings are recorded once each, this many hours before expiry. The SQL sweep uses the same two values. */
export const LIFETIME_WARNING_HOURS = [48, 12] as const;
const HOUR_MS = 3_600_000;

export type LifetimeEnvironment = Pick<Environment, "expiresAt">;
type TargetEnvironment = Pick<Environment, "target">;

/** Simulated and local environments cost nothing and stay persistent. */
export const lifetimeApplies = (env: TargetEnvironment, provider: string | undefined, beta: boolean): boolean =>
  beta && (provider === "aws" || env.target?.provider === "aws");

export const lifetimeEnd = (hours: number, now: number): string => new Date(now + hours * HOUR_MS).toISOString();

export type EnvironmentLifetime =
  | { state: "none" }
  | { state: "active" | "expiring" | "expired"; at: string }
  /** A stored value that is not a server-written instant. Treated as expired. */
  | { state: "invalid" };

export function environmentLifetime(env: LifetimeEnvironment, now: number): EnvironmentLifetime {
  const at: unknown = env.expiresAt;
  if (at === undefined || at === null) return { state: "none" };
  const ms = typeof at === "string" ? Date.parse(at) : Number.NaN;
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== at) return { state: "invalid" };
  if (now >= ms) return { state: "expired", at: at as string };
  return { state: ms - now <= LIFETIME_WARNING_HOURS[0] * HOUR_MS ? "expiring" : "active", at: at as string };
}

/** Why a new deploy to this environment is refused, or undefined. Never consult this for stop, rollback or teardown. */
export function environmentLifetimeBlock(
  env: Pick<Environment, "expiresAt" | "target" | "name">,
  connection: Pick<CloudConnection, "provider"> | undefined,
  now: number,
  beta: boolean,
): string | undefined {
  if (!lifetimeApplies(env, connection?.provider, beta)) return undefined;
  const lifetime = environmentLifetime(env, now);
  if (lifetime.state === "active" || lifetime.state === "expiring") return undefined;
  if (lifetime.state === "none")
    return `"${env.name}" has no expiry date yet, so new deploys are off. An admin can set one in Settings → Environments.`;
  return `"${env.name}" has expired, so new deploys are off. An admin can extend it in Settings → Environments. Rollback and teardown still work.`;
}

/** "7 days", "36 hours". */
export function lifetimeLength(hours: number): string {
  if (hours >= 48 && hours % 24 === 0) return `${hours / 24} days`;
  return `${hours} ${hours === 1 ? "hour" : "hours"}`;
}
