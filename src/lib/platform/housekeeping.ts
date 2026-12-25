/**
 * Bounded system maintenance of the control store; never changes a cloud.
 * Repository constants own expiry windows; the operation service owns status
 * transitions. Cleanup locks candidates and rechecks expiry on the DELETE so a
 * concurrent reservation/nonce refresh cannot lose a newly live replay record.
 * A lapsed executor becomes uncertain, with grant revocation and audit committed
 * together. Counts only leave this module, never rows or error input.
 *
 * The global maintenance lease is committed before work. Its fence is locked
 * for the write transaction, preventing a takeover even if a slow transaction
 * outlives the TTL. Each invocation has a distinct holder (including retries
 * within one process). This is deliberately cross-tenant system work.
 */
import { randomUUID } from "node:crypto";
import { repos } from "@/lib/controlplane/db";
import { reconcileOperations } from "@/lib/controlplane/operations";
import { NONCE_WINDOW_MS } from "@/lib/controlplane/db/repos/nonces";
import type { Lease, Sql } from "@/lib/controlplane/types";
import { sweepMixedRunDeadlines } from "@/lib/execution/mixed-orchestration/sweep";
import type { LifetimeSweep } from "@/lib/env-lifetime/sweep";

export const HOUSEKEEPING_LEASE_SCOPE = "system:platform-housekeeping";
export const HOUSEKEEPING_LIMIT = 100;

export interface HousekeepingResult {
  ran: boolean;
  idempotencyKeys: number;
  nonces: number;
  uncertain: number;
  expired: number;
}

/**
 * Environment lifetimes live in the product database, outside the control-store transaction, and their SQL is idempotent
 * on its own. They run after the control-store work commits; a failure is thrown so the job's health shows it.
 */
async function lifetimePass(limit: number): Promise<LifetimeSweep | undefined> {
  const { lifetimeHousekeeping } = await import("@/lib/env-lifetime/sweep");
  return lifetimeHousekeeping(limit);
}

/** Reads AWS through the observe role and stores what it finds; it never changes a cloud. */
async function inventoryPass(db: Sql): Promise<unknown> {
  const { inventoryHousekeeping } = await import("@/lib/env-lifetime/inventory-job");
  return inventoryHousekeeping(db);
}

export async function housekeepingPass(db: Sql, options: { limit?: number; lifetimes?: typeof lifetimePass; inventory?: typeof inventoryPass } = {}): Promise<HousekeepingResult> {
  const limit = options.limit ?? HOUSEKEEPING_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000)
    throw new Error("Housekeeping limit must be an integer from 1 to 1000.");
  const result = await controlStorePass(db, limit);
  if (!result.ran) return result;
  // Both run whatever happens to the other, then either failure is reported.
  const lifetimes = await Promise.allSettled([(options.lifetimes ?? lifetimePass)(limit)]);
  const inventory = await Promise.allSettled([(options.inventory ?? inventoryPass)(db)]);
  if (lifetimes[0].status === "rejected") throw new Error("Environment lifetimes could not be checked; check product database connectivity and migration 0035.");
  if (inventory[0].status === "rejected") throw new Error("The AWS inventory could not be stored; check product database connectivity and migration 0035.");
  return result;
}

async function controlStorePass(db: Sql, limit: number): Promise<HousekeepingResult> {
  let lease: Lease | null = null;
  try {
    lease = await repos.leases.acquire(db, {
      scope: HOUSEKEEPING_LEASE_SCOPE, holder: `housekeeping:${randomUUID()}`, ttlMs: 30_000,
    });
    if (!lease) return { ran: false, idempotencyKeys: 0, nonces: 0, uncertain: 0, expired: 0 };
    const fence = lease;
    return await db.tx(async (tx) => {
      await repos.leases.assertFence(tx, fence.scope, fence.fenceToken);
      // Locked, expiry-rechecked prunes live in the repositories (system maintenance,
      // reviewed in tests/security/controlplane-sql-scoping.test.ts).
      const idempotencyKeys = await repos.idempotency.prune(tx, limit);
      const nonces = await repos.nonces.prune(tx, NONCE_WINDOW_MS * 2, limit);
      const operations = await reconcileOperations(tx, { limit });
      // PROD-DUR-07: a provider call whose dispatcher vanished before any reply becomes uncertain. Never retried; an
      // operator resolves it from readback. The count stays out of the result shape other callers depend on.
      await repos.externalEffects.sweepStalePending(tx, { limit });
      // PROD-MIX-04: child timeouts and approval expiry of mixed runs advance here; starts nothing, destroys nothing.
      await sweepMixedRunDeadlines(tx, { limit });
      return { ran: true, idempotencyKeys, nonces, uncertain: operations.uncertain.length, expired: operations.expired.length };
    });
  } catch {
    throw new Error("Platform housekeeping could not complete; check control store connectivity and schema.");
  } finally {
    // If the connection is lost, the committed lease expires and permits retry.
    if (lease) await repos.leases.release(db, lease).catch(() => undefined);
  }
}
