/**
 * The scheduled side of reviewed deployments: what makes a stopped process a
 * delay instead of a stuck environment. Safe from any number of hosts at once;
 * the reservations are leased in SQL and the repair only binds what exists.
 */
import { needsBindingRepair, repairUnboundDeployments } from "@/lib/bridge/deploy";
import { freeTornDownPlaces } from "@/lib/bridge/deployment-places";
import { runReviewedDispatch, type ReviewedDispatchResult } from "@/lib/bridge/reviewed-dispatch";
import { isPostgres } from "@/lib/db/store";
import type { Deployment } from "@/lib/domain/types";
import { log } from "@/lib/log";

/** `failed` counts everything this pass could not finish: reservations, repairs, freed places, and a part that could not be read at all. */
export interface ReviewedPassResult extends ReviewedDispatchResult { repaired: number }

interface PlanningRow { id: string; status: string; created_at: string | Date | null; data: Partial<Deployment> | null }
/** Asked before a store scope is loaded, which costs a snapshot of the whole install. A row nobody can read is reported, not skipped. */
async function unboundDeployments(): Promise<{ ids: string[]; unreadable: number }> {
  const { pgClient } = await import("@/lib/db/postgres-store");
  const { data, error } = await pgClient().from("deployments").select("id, status, created_at, data").eq("status", "planning").order("created_at").limit(200);
  if (error) throw new Error("Interrupted deployments could not be read.");
  const found = { ids: [] as string[], unreadable: 0 };
  for (const row of (data ?? []) as PlanningRow[]) {
    try {
      if (needsBindingRepair({ ...row.data, status: row.status, createdAt: new Date(row.created_at ?? Number.NaN).toISOString() } as Deployment)) found.ids.push(row.id);
    } catch { found.unreadable++; }
  }
  return found;
}

/** Each interrupted deployment in its own store scope, so one that cannot be read, repaired or saved leaves the others alone. */
async function repairInterrupted(): Promise<{ repaired: number; failed: number }> {
  const result = { repaired: 0, failed: 0 };
  const { inCronScope } = await import("@/lib/server/cron");
  const { ids, unreadable } = isPostgres() ? await unboundDeployments() : { ids: [undefined], unreadable: 0 };
  result.failed += unreadable;
  for (const only of ids) {
    let failed = 0;
    try {
      result.repaired += await inCronScope(() => repairUnboundDeployments(undefined, undefined, { only, failed: () => { failed++; } }));
      result.failed += failed;
    } catch (error) {
      result.failed += Math.max(failed, 1);
      log.warn("interrupted deployment repair was not saved", { scope: "reviewed-pass", deploymentId: only, error: error instanceof Error ? error.name : "unknown" });
    }
  }
  return result;
}

/** A part of the pass that cannot run at all counts as one failure and leaves the other parts their turn. */
async function part<T>(name: string, run: () => Promise<T>, notRun: T): Promise<T> {
  try { return await run(); }
  catch (error) {
    log.warn("reviewed deployment pass: one part did not run", { scope: "reviewed-pass", part: name, error: error instanceof Error ? error.name : "unknown" });
    return notRun;
  }
}

/** One pass over reservations, then over ordinary deployments interrupted before they learned their operation, then over places a teardown gave back. */
export async function reviewedDeploymentPass(options: { limit?: number } = {}): Promise<ReviewedPassResult> {
  const dispatched = await runReviewedDispatch(options);
  const repair = await part("repair", repairInterrupted, { repaired: 0, failed: 1 });
  const places = await part("places", freeTornDownPlaces, { freed: 0, failed: 1 });
  if (places.freed) log.info("deployment places freed after teardown", { scope: "reviewed-pass", freed: places.freed });
  return { ...dispatched, repaired: repair.repaired, failed: dispatched.failed + repair.failed + places.failed };
}
