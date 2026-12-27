/**
 * Gives an environment's place in the deployment limits back once a teardown is
 * confirmed. The platform ledger is the only proof, and all of it is needed:
 *
 * - an `infrastructure.destroy` of this environment succeeded, which it does only
 *   after the provider was read and every reviewed resource was absent;
 * - every change that ever started there had ended before that teardown began;
 * - no managed resource is still recorded for it.
 *
 * Anything else, unreadable included, leaves the place taken.
 */
import { CAPABILITIES } from "@/lib/capabilities/catalog";
import type { Sql } from "@/lib/controlplane/types";
import { freeDeploymentPlace, readDeploymentPlaces, type DeploymentPlace } from "@/lib/db/pg/reviewed-deployment";
import { log } from "@/lib/log";

const PAGE = 200;
/** Anything that can create or change a cloud resource. */
const WRITERS = Object.values(CAPABILITIES).filter((c) => c.mutates && c.name !== "infrastructure.destroy").map((c) => c.name);

/** Which of these environments the ledger proves empty. */
export async function tornDownPlaces(sql: Sql, places: readonly DeploymentPlace[]): Promise<DeploymentPlace[]> {
  if (!places.length) return [];
  const rows = await sql.query<{ environment_id: string }>(
    `select p."environmentId" as environment_id
       from jsonb_to_recordset($1::text::jsonb) as p("workspaceId" text, "environmentId" text)
       join lateral (select max(o.started_at) as started_at from platform.operations o
         where o.workspace_id = p."workspaceId" and o.environment_id = p."environmentId"
           and o.capability = 'infrastructure.destroy' and o.status = 'succeeded') teardown on teardown.started_at is not null
      where not exists (select 1 from platform.operations w
              where w.workspace_id = p."workspaceId" and w.environment_id = p."environmentId"
                and w.capability in (select jsonb_array_elements_text($2::text::jsonb)) and w.started_at is not null
                and (w.finished_at is null or w.finished_at >= teardown.started_at))
        and not exists (select 1 from platform.resources r
              where r.workspace_id = p."workspaceId" and r.environment_id = p."environmentId" and r.ownership = 'managed' and r.status <> 'deleted')`,
    [JSON.stringify(places), JSON.stringify(WRITERS)]);
  const empty = new Set(rows.map((row) => row.environment_id));
  return places.filter((place) => empty.has(place.environmentId));
}

/** One pass over every environment that counts. Returns how many places were freed and how many could not be. */
export async function freeTornDownPlaces(): Promise<{ freed: number; failed: number }> {
  const result = { freed: 0, failed: 0 };
  for (let after: string | undefined; ;) {
    const places = await readDeploymentPlaces({ limit: PAGE, ...(after ? { after } : {}) });
    if (!places.length) return result;
    const { platformDb } = await import("@/lib/controlplane/db");
    for (const place of await tornDownPlaces(await platformDb(), places)) {
      try {
        // `changed`: a deployment or an edit came in between. The next pass reads it again.
        if (await freeDeploymentPlace(place) === "freed") result.freed++;
      } catch (error) {
        result.failed++;
        log.warn("deployment place was not freed", { scope: "reviewed-pass", environmentId: place.environmentId, error: error instanceof Error ? error.name : "unknown" });
      }
    }
    after = places[places.length - 1].environmentId;
  }
}
