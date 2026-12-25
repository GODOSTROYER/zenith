/**
 * The environment lifetime pass. All decisions and writes happen in one SQL function in the product database, so two
 * workers, a retry and an operator run never warn twice or open two reviews. It never plans, approves or deletes.
 */
import { z } from "zod";
import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import { pgClient } from "@/lib/db/postgres-store";
import { isPostgres } from "@/lib/db/store";
import { BETA_LIFETIME_HOURS } from "./lifetime";

export const SWEEP_LIFETIMES_RPC = "zenith_sweep_environment_lifetimes";
const Count = z.number().int().nonnegative();
const Swept = z.strictObject({ assigned: Count, warned: Count, expired: Count, reviewsOpened: Count, reviewsClosed: Count });
export type LifetimeSweep = z.infer<typeof Swept>;
type SweepRpc = (request: { limit: number; defaultHours: number }) => Promise<unknown>;

export async function sweepEnvironmentLifetimes(rpc: SweepRpc, limit = 100): Promise<LifetimeSweep> {
  const parsed = Swept.safeParse(await rpc({ limit, defaultHours: BETA_LIFETIME_HOURS }));
  if (!parsed.success) throw new Error("The environment lifetime pass returned an unreadable result.");
  return parsed.data;
}

/** Undefined when this installation has no lifetimes to sweep: the beta profile is off, or there is no shared database. */
export async function lifetimeHousekeeping(limit?: number): Promise<LifetimeSweep | undefined> {
  if (!awsPrivateBetaEnabled() || !isPostgres()) return undefined;
  return sweepEnvironmentLifetimes(async (request) => {
    const { data, error } = await pgClient().rpc(SWEEP_LIFETIMES_RPC, { p_request: request });
    if (error) throw new Error("The environment lifetime pass could not run.");
    return data;
  }, limit);
}

export interface TeardownReview { id: string; environmentId: string; projectId: string; expiresAt: string; openedAt: string }

/** Expired environments in one workspace that wait for an admin to review teardown. Throws when they cannot be read. */
export async function openTeardownReviews(workspaceId: string): Promise<TeardownReview[]> {
  if (!isPostgres()) return [];
  const { data, error } = await pgClient().from("environment_teardown_reviews")
    .select("id, environment_id, project_id, expires_at, opened_at")
    .eq("workspace_id", workspaceId).eq("state", "open").order("opened_at").limit(200);
  if (error) throw new Error("Teardown reviews could not be read.");
  return (data ?? []).map((row) => ({ id: row.id, environmentId: row.environment_id, projectId: row.project_id, expiresAt: row.expires_at, openedAt: row.opened_at }));
}
