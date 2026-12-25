#!/usr/bin/env node
/**
 * What an operator should look at today: expiring and expired environments, open teardown reviews, and AWS resources Zenith's
 * records do not account for. Reads the product database in a read-only transaction. It contacts no cloud and changes nothing.
 *
 *   SUPABASE_DB_URL=postgres://... node scripts/ops/beta-guardrails-status.mjs
 *
 * Exit 0: nothing needs attention. Exit 1: something does, or a reading is missing, unreadable or stale. Exit 2: not checked.
 */
import { pathToFileURL } from "node:url";
import postgres from "postgres";

const STALE_MS = 60 * 60 * 1000;

export async function guardrailsStatus(db, now = Date.now()) {
  return db.begin("isolation level repeatable read read only", async (tx) => {
    const environments = await tx`select e.id, e.workspace_id, e.connection_id, public.zenith_environment_expiry(e.data) as at from public.environments e
      join public.connections c on c.id = e.connection_id and c.workspace_id = e.workspace_id where c.provider = 'aws' order by e.id`;
    const reviews = await tx`select environment_id, workspace_id, opened_at from public.environment_teardown_reviews where state = 'open' order by opened_at`;
    const readings = await tx`select workspace_id, connection_id, outcome, observed_at, owned, expired, orphaned, unknown, reason, report from public.aws_inventory_readings order by connection_id`;
    const used = new Set(environments.map((e) => `${e.workspace_id}/${e.connection_id}`));
    const inventory = readings.map((r) => ({ workspaceId: r.workspace_id, connectionId: r.connection_id, observedAt: r.observed_at.toISOString(),
      state: r.outcome !== "complete" ? "unreadable" : now - r.observed_at.getTime() > STALE_MS ? "stale" : "current", ...(r.reason ? { reason: r.reason } : {}),
      owned: r.owned, expired: r.expired, orphaned: r.orphaned, unknown: r.unknown,
      review: (r.report?.items ?? []).filter((i) => i.class !== "owned").map(({ arn, region, class: kind, environmentId, why }) => ({ arn, region, class: kind, environmentId, why })) }));
    const read = new Set(inventory.map((i) => `${i.workspaceId}/${i.connectionId}`));
    const missing = [...used].filter((k) => !read.has(k)).map((k) => ({ workspaceId: k.slice(0, k.indexOf("/")), connectionId: k.slice(k.indexOf("/") + 1), state: "missing" }));
    const time = (at) => at instanceof Date ? at.getTime() : at === null ? Number.NaN : Number(at);
    const expiring = environments.map((e) => ({ e, left: time(e.at) - now })).filter(({ left }) => !(left > 48 * 3_600_000))
      .map(({ e, left }) => ({ workspaceId: e.workspace_id, environmentId: e.id, state: Number.isNaN(left) ? "no-expiry" : left <= 0 ? "expired" : "expiring", ...(Number.isFinite(left) ? { hoursLeft: Math.round(left / 3_600_000) } : {}) }));
    const attention = expiring.length + reviews.length + missing.length + inventory.filter((i) => i.state !== "current" || i.expired + i.orphaned + i.unknown > 0).length;
    return { status: attention ? "NEEDS_ATTENTION" : "CLEAR", environments: expiring, teardownReviews: reviews.map((r) => ({ workspaceId: r.workspace_id, environmentId: r.environment_id, openedAt: r.opened_at.toISOString() })), inventory: [...missing, ...inventory] };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.SUPABASE_DB_URL?.trim();
  if (!url || process.argv.length > 2) { console.error("Set SUPABASE_DB_URL to a direct connection. This command takes no arguments."); process.exit(2); }
  const db = postgres(url, { max: 1, connect_timeout: 10, onnotice: () => {} });
  try {
    const status = await guardrailsStatus(db);
    console.log(JSON.stringify(status, null, 2));
    process.exitCode = status.status === "CLEAR" ? 0 : 1;
  } catch { console.error("The product database could not be read. Check the connection and migration 0035. Nothing was checked."); process.exitCode = 2; }
  finally { await db.end({ timeout: 2 }).catch(() => undefined); }
}
