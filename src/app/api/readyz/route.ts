/**
 * `GET /api/readyz` — readiness. 200 when this replica can take traffic, 503
 * with a fixed `reason` when it cannot. The checks and what they mean are in
 * `./checks.ts`; the short version is: boot succeeded, the platform schema is
 * current when the platform store is Postgres, and the product store is usable.
 *
 * Use it for readiness/startup probes and load-balancer health. Use
 * `/api/healthz` for liveness: a dependency outage should take a replica out of
 * rotation, not restart it.
 *
 * Not wrapped in `route()` (no session, no tenant snapshot), never cached, and
 * the body carries only fixed codes — no hosts, URLs, versions or messages.
 */
import { ensureBoot } from "@/lib/server/boot";
import { env } from "@/lib/env";
import { isServerless } from "@/lib/serverless";
import { platformDb, platformDbConfigFromEnv, platformSchemaStatus } from "@/lib/controlplane/db";
import { directoryWritable, readiness } from "./checks";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const report = await readiness({
    boot: ensureBoot,
    storeKind: () => env().ZENITH_STORE,
    // Literal reads: Next inlines NEXT_PUBLIC_* here, as src/lib/db/pg/sync-rest.ts relies on.
    postgresStoreConfigured: () => !!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() && !!process.env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
    dataDir: () => env().ZENITH_DATA,
    serverless: isServerless,
    platformKind: () => platformDbConfigFromEnv().kind,
    platformStatus: async () => platformSchemaStatus(await platformDb()),
    writable: directoryWritable,
  });
  return Response.json(
    { status: report.ready ? "ready" : "not_ready", ...(report.reason ? { reason: report.reason } : {}), checks: report.checks },
    { status: report.ready ? 200 : 503, headers: { "cache-control": "no-store" } }
  );
}
