/**
 * What the platform ledger proves about an environment nothing is deployed in, and the
 * places in the deployment limits that a confirmed teardown gives back. A place needs all of it:
 *
 * - an `infrastructure.destroy` of this environment succeeded, which it does only
 *   after the provider was read and every reviewed resource was absent;
 * - every change that may have run there had ended before that teardown began;
 * - no managed resource is still recorded for it.
 *
 * A change that was claimed and never sent did not run, but only proof counts: a start
 * intent still `prepared`, or a reservation that ended as `not_started`, on an operation
 * that has ended and that no restore had to judge (the lost time may hold its start). One that a restore had to judge
 * counts as having run, also when the restored ledger never saw it claimed.
 * Anything else, unreadable included, leaves the place taken.
 */
import { CAPABILITIES } from "@/lib/capabilities/catalog";
import { judgedByRestoreSql } from "@/lib/controlplane/db/repos/operations";
import type { Sql } from "@/lib/controlplane/types";
import { freeDeploymentPlace, readDeploymentPlaces, readReviewedDeployments, type DeploymentPlace } from "@/lib/db/pg/reviewed-deployment";
import { log } from "@/lib/log";

const PAGE = 200;
/** Anything that can create or change a cloud resource. */
const WRITERS = Object.values(CAPABILITIES).filter((c) => c.mutates && c.name !== "infrastructure.destroy").map((c) => c.name);

type Where = Pick<DeploymentPlace, "workspaceId" | "environmentId">;
interface Ledger {
  tornDown: boolean;
  /** a managed resource is still recorded */
  recorded: boolean;
  /** Claimed changes since the last confirmed teardown, or ever without one, that may have run. `ended`: a `not_started` reservation settles it. */
  changes: { id: string; ended: boolean }[];
}

/** What the ledger holds about each environment, by environment id. */
async function readLedger(sql: Sql, places: readonly Where[]): Promise<Map<string, Ledger>> {
  const rows = places.length ? await sql.query<{ environment_id: string; torn_down: boolean; recorded: boolean; changes: Ledger["changes"] }>(
    `select p."environmentId" as environment_id, teardown.started_at is not null as torn_down,
            exists (select 1 from platform.resources r
              where r.workspace_id = p."workspaceId" and r.environment_id = p."environmentId" and r.ownership = 'managed' and r.status <> 'deleted') as recorded,
            coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'ended', w.ended)) from (
              select o.id, o.finished_at is not null and o.status in ('failed', 'cancelled', 'uncertain')
                  and not ${judgedByRestoreSql("o")} as ended,
                exists (select 1 from platform.workflow_start_intents s where s.workspace_id = o.workspace_id and s.operation_id = o.id and s.phase = 'prepared') as unsent
              from platform.operations o
              where o.workspace_id = p."workspaceId" and o.environment_id = p."environmentId"
                and o.capability in (select jsonb_array_elements_text($2::text::jsonb)) and (o.started_at is not null or ${judgedByRestoreSql("o")})
                and (teardown.started_at is null or o.finished_at is null or o.finished_at >= teardown.started_at)) w
              where not (w.ended and w.unsent)), '[]'::jsonb) as changes
       from jsonb_to_recordset($1::text::jsonb) as p("workspaceId" text, "environmentId" text)
       cross join lateral (select max(o.started_at) as started_at from platform.operations o
         where o.workspace_id = p."workspaceId" and o.environment_id = p."environmentId"
           and o.capability = 'infrastructure.destroy' and o.status = 'succeeded') teardown`,
    [JSON.stringify(places), JSON.stringify(WRITERS)]) : [];
  return new Map(rows.map((row) => [row.environment_id, { tornDown: row.torn_down, recorded: row.recorded, changes: row.changes }]));
}

/** Nothing can be left there: no managed resource is recorded, and no change since the last confirmed teardown ran. */
async function empty(where: Where, ledger: Ledger | undefined): Promise<boolean> {
  if (!ledger || ledger.recorded || ledger.changes.some((change) => !change.ended)) return false;
  if (!ledger.changes.length) return true;
  // The newest reservations are enough: a change that is not among them stays one that may have run.
  const { reservations } = await readReviewedDeployments({ workspaceId: where.workspaceId, environmentId: where.environmentId, limit: PAGE });
  const unsent = new Set(reservations.filter((r) => r.resourcesCleared === "not_started").map((r) => r.operationId));
  return ledger.changes.every((change) => unsent.has(change.id));
}

/** True only when the ledger proves that no change ran in this environment since its last confirmed teardown, or ever. Throws when it cannot be read. */
export const nothingRanSinceTeardown = async (sql: Sql, where: Where): Promise<boolean> =>
  empty(where, (await readLedger(sql, [where])).get(where.environmentId));

/** True when a teardown there was confirmed and no change ran since. Throws when the ledger cannot be read. */
export async function tornDownSince(sql: Sql, where: Where): Promise<boolean> {
  const ledger = (await readLedger(sql, [where])).get(where.environmentId);
  return ledger?.tornDown === true && empty(where, ledger);
}

/** One pass over every environment that counts. Returns how many places were freed and how many could not be. */
export async function freeTornDownPlaces(): Promise<{ freed: number; failed: number }> {
  const result = { freed: 0, failed: 0 };
  for (let after: string | undefined; ;) {
    const places = await readDeploymentPlaces({ limit: PAGE, ...(after ? { after } : {}) });
    if (!places.length) return result;
    const { platformDb } = await import("@/lib/controlplane/db");
    const ledger = await readLedger(await platformDb(), places);
    for (const place of places) {
      try {
        const known = ledger.get(place.environmentId);
        if (!known?.tornDown || !(await empty(place, known))) continue;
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
