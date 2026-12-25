/**
 * The scheduled side of reviewed deployments: what makes a stopped process a
 * delay instead of a stuck environment. Safe from any number of hosts at once;
 * the reservations are leased in SQL and the repair only binds what exists.
 */
import { needsBindingRepair, repairUnboundDeployments } from "@/lib/bridge/deploy";
import { runReviewedDispatch, type ReviewedDispatchResult } from "@/lib/bridge/reviewed-dispatch";
import { isPostgres } from "@/lib/db/store";
import type { Deployment } from "@/lib/domain/types";

export interface ReviewedPassResult extends ReviewedDispatchResult { repaired: number }

/** Asked before the store scope is loaded, which costs a snapshot of the whole install. */
async function unboundDeployments(): Promise<boolean> {
  if (!isPostgres()) return true;
  const { pgClient } = await import("@/lib/db/postgres-store");
  const { data, error } = await pgClient().from("deployments").select("status, created_at, data").eq("status", "planning").order("created_at").limit(200);
  if (error) throw new Error("Interrupted deployments could not be read.");
  return ((data ?? []) as { status: string; created_at: string | Date | null; data: Partial<Deployment> }[])
    .some((row) => row.created_at && needsBindingRepair({ ...row.data, status: row.status, createdAt: new Date(row.created_at).toISOString() } as Deployment));
}

/** One pass over reservations, then over ordinary deployments interrupted before they learned their operation. */
export async function reviewedDeploymentPass(options: { limit?: number } = {}): Promise<ReviewedPassResult> {
  const dispatched = await runReviewedDispatch(options);
  let repaired = 0;
  if (await unboundDeployments()) {
    const { inCronScope } = await import("@/lib/server/cron");
    repaired = await inCronScope(() => repairUnboundDeployments());
  }
  return { ...dispatched, repaired };
}
