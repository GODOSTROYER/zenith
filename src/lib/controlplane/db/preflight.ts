/**
 * Per-version migration pre-flights.
 *
 * A pre-flight runs inside the migration's own transaction, after the ledger lock and
 * immediately before the migration SQL, so whatever it inspects is exactly what the
 * migration will see. It never changes a migration's SQL or checksum. It either:
 *   - passes (nothing to do),
 *   - repairs the data the migration would reject — only when the operator named the
 *     version in `PREFLIGHT_REPAIRS_ENV` (the same two-key shape as contract admission:
 *     reviewed code decides HOW, the operator decides WHETHER), archiving every row it
 *     changes into `platform.migration_preflight_archive` and reporting it, or
 *   - refuses with `MigrationPreflightRefusedError`, which lists the offending keys and
 *     carries the exact SQL an operator can review and run by hand instead.
 * `inspectPreflights` is the read-only half used by `migrate.ts --dry-run`.
 */
import type { Sql } from "@/lib/controlplane/types";
import { ControlStoreError } from "./errors";
import type { ExecSql } from "./executor";
import type { PlatformMigration } from "./migrations/index";

/** Comma-separated migration versions whose pre-flight repair the operator authorises. */
export const PREFLIGHT_REPAIRS_ENV = "ZENITH_MIGRATE_PREFLIGHT_REPAIRS";

export const PREFLIGHT_ARCHIVE_TABLE = "platform.migration_preflight_archive";

export interface PreflightGroup {
  /** the unique key the migration adds, e.g. `(workspace_id,operation_id,attempt_id)` */
  key: string;
  /** that key's values for this group (identifiers only, never row payloads) */
  values: Record<string, string>;
  rows: number;
  /** rows another table references by foreign key (cannot be removed) */
  referenced: number;
  /** false when more than one row is referenced: no automatic choice is safe */
  repairable: boolean;
}

export interface PreflightInspection {
  version: number;
  name: string;
  /** nothing the migration would reject */
  ok: boolean;
  /** human summary, one line */
  summary: string;
  groups: PreflightGroup[];
  /** every group can be repaired by the reviewed repair */
  repairable: boolean;
  /** reviewed SQL equivalent to the automatic repair, for an operator to run by hand */
  operatorSql: string;
}

export interface PreflightRepair {
  version: number;
  name: string;
  /** rows archived and removed */
  removed: number;
  /** rows archived and renumbered */
  renumbered: number;
  archiveTable: string;
}

export interface MigrationPreflight {
  version: number;
  name: string;
  inspect(sql: Sql): Promise<PreflightInspection>;
  /** Runs the reviewed repair. Only called inside the migration transaction. */
  repair(sql: ExecSql): Promise<PreflightRepair>;
}

export class MigrationPreflightRefusedError extends ControlStoreError {
  constructor(message: string, details: Record<string, unknown>) {
    super("invalid_state", message, details);
    this.name = "MigrationPreflightRefusedError";
  }
}

export function parsePreflightRepairs(raw: string | undefined): Set<number> {
  const out = new Set<number>();
  for (const part of (raw ?? "").split(",").map((p) => p.trim()).filter(Boolean)) {
    if (!/^\d{1,6}$/.test(part)) throw new MigrationPreflightRefusedError(`${PREFLIGHT_REPAIRS_ENV} must be a comma-separated list of migration versions.`, {});
    out.add(Number(part));
  }
  return out;
}

/* -------------------------------- archive --------------------------------- */

const ARCHIVE_SQL = `create table if not exists ${PREFLIGHT_ARCHIVE_TABLE} (
  id bigint generated always as identity primary key,
  version integer not null,
  migration_name text not null,
  action text not null check (action in ('deleted','renumbered')),
  table_name text not null,
  row_before jsonb not null,
  archived_at timestamptz not null default clock_timestamp()
);
alter table ${PREFLIGHT_ARCHIVE_TABLE} enable row level security;
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    if exists(select 1 from pg_roles where rolname=r) then
      execute format('revoke all on table ${PREFLIGHT_ARCHIVE_TABLE} from %I', r);
    end if;
  end loop;
end
$$;`;

/* ------------------------- 61: cleanup hold generations ------------------------- */

/*
 * Migration 61 replaces the holds primary key with (workspace_id,hold_seq) and adds the unique
 * index cleanup_writer_holds_attempt on (workspace_id,operation_id,attempt_id). A database written
 * by older code can hold rows that violate either, and the rows are append-only
 * (trigger immutable_cleanup_hold), so the operator cannot simply delete them.
 *
 * Which row survives, per duplicate group, deterministically:
 *   1. a row another table references (cleanup_owner_grants by generation, or
 *      cleanup_writer_hold_releases by hold_seq) — removing it would break that foreign key;
 *   2. otherwise, for (workspace_id,operation_id,attempt_id), the newest generation: highest
 *      hold_seq, then created_at, then generation.
 * A group with two or more referenced rows is not repairable: the operator must decide.
 *
 * Key (workspace_id,operation_id,attempt_id): the non-surviving rows are archived and deleted.
 *   Deleting a hold lifts that environment's writer freeze, which is why the repair needs the
 *   operator's explicit authorisation (the old release must be drained and no teardown running).
 * Key (workspace_id,hold_seq): only possible when old code inserted explicit hold_seq values. The
 *   referenced row, else the oldest (created_at, then generation), keeps its hold_seq; the later
 *   rows are archived and given a fresh, higher hold_seq from the column's own identity sequence
 *   (the row, its scope and its generation are kept; relative order is preserved).
 *
 * The immutability trigger is disabled for exactly these statements, by name, on this one table,
 * inside the migration transaction, and re-enabled before migration 61 runs; a failure rolls the
 * whole step back, trigger state included. No session_replication_role, no superuser.
 */
const HOLDS = "platform.cleanup_writer_holds";
const HOLD_TRIGGER = "immutable_cleanup_hold";

function holdsReferencedExpr(hasReleases: boolean, hasHoldSeq: boolean): string {
  const grant = `exists(select 1 from platform.cleanup_owner_grants g where g.workspace_id=h.workspace_id and g.operation_id=h.operation_id and g.attempt_id=h.attempt_id and g.generation=h.generation)`;
  const release = hasReleases && hasHoldSeq
    ? ` or exists(select 1 from platform.cleanup_writer_hold_releases r where r.workspace_id=h.workspace_id and r.hold_seq=h.hold_seq and r.project_id=h.project_id and r.environment_id=h.environment_id and r.operation_id=h.operation_id and r.attempt_id=h.attempt_id and r.generation=h.generation)`
    : "";
  return `(${grant}${release})`;
}

function holdsRepairSql(): string {
  const referenced = holdsReferencedExpr(true, true);
  const ranked = (partition: string, order: string): string => `select h.ctid as rid, to_jsonb(h) as row_before,
      row_number() over (partition by ${partition} order by ${referenced} desc, ${order}) as rn
    from ${HOLDS} h`;
  return `${ARCHIVE_SQL}
alter table ${HOLDS} disable trigger ${HOLD_TRIGGER};
-- (workspace_id,operation_id,attempt_id): keep the referenced row, else the newest generation; archive and delete the rest.
with ranked as (${ranked("h.workspace_id,h.operation_id,h.attempt_id", "h.hold_seq desc, h.created_at desc, h.generation desc")}),
gone as (
  delete from ${HOLDS} t using ranked r where t.ctid=r.rid and r.rn>1 returning r.row_before
)
insert into ${PREFLIGHT_ARCHIVE_TABLE}(version,migration_name,action,table_name,row_before)
select 61,'cleanup_writer_hold_generations','deleted','${HOLDS}',row_before from gone;
-- (workspace_id,hold_seq): keep the referenced row, else the oldest; archive the later ones and give them a fresh
-- (higher) hold_seq, which preserves their relative generation order.
with ranked as (${ranked("h.workspace_id,h.hold_seq", "h.created_at asc, h.generation asc")}),
moved as (
  update ${HOLDS} t set hold_seq=nextval(pg_get_serial_sequence('${HOLDS}','hold_seq'))
  from ranked r where t.ctid=r.rid and r.rn>1 returning r.row_before
)
insert into ${PREFLIGHT_ARCHIVE_TABLE}(version,migration_name,action,table_name,row_before)
select 61,'cleanup_writer_hold_generations','renumbered','${HOLDS}',row_before from moved;
alter table ${HOLDS} enable trigger ${HOLD_TRIGGER};`;
}

async function columnExists(sql: Sql, table: string, column: string): Promise<boolean> {
  const rows = await sql.query<{ present: boolean }>(
    "select exists(select 1 from information_schema.columns where table_schema='platform' and table_name=$1 and column_name=$2) as present",
    [table, column]
  );
  return rows[0]?.present === true;
}

async function tableExists(sql: Sql, qualified: string): Promise<boolean> {
  const rows = await sql.query<{ present: boolean }>("select to_regclass($1) is not null as present", [qualified]);
  return rows[0]?.present === true;
}

const OPERATOR_PREAMBLE = (version: number, name: string): string =>
  `-- Reviewed pre-flight repair for migration ${version} (${name}). Run as the schema owner with the old release drained,\n-- in one transaction, then re-run the migrator. Every changed row is copied to ${PREFLIGHT_ARCHIVE_TABLE} first.\nbegin;\n`;

const holdGenerationsPreflight: MigrationPreflight = {
  version: 61,
  name: "cleanup_writer_hold_generations",
  async inspect(sql) {
    const base = { version: 61, name: "cleanup_writer_hold_generations" };
    const operatorSql = `${OPERATOR_PREAMBLE(61, base.name)}${holdsRepairSql()}\ncommit;\n`;
    if (!(await tableExists(sql, HOLDS)))
      return { ...base, ok: true, summary: "cleanup_writer_holds does not exist yet (created by a pending migration): nothing to check.", groups: [], repairable: true, operatorSql };
    const hasHoldSeq = await columnExists(sql, "cleanup_writer_holds", "hold_seq");
    const hasReleases = await tableExists(sql, "platform.cleanup_writer_hold_releases");
    const referenced = holdsReferencedExpr(hasReleases, hasHoldSeq);
    const groups: PreflightGroup[] = [];
    const attempt = await sql.query<{ workspace_id: string; operation_id: string; attempt_id: string; n: number; referenced: number }>(
      `select h.workspace_id, h.operation_id, h.attempt_id, count(*)::int as n, count(*) filter (where ${referenced})::int as referenced
         from ${HOLDS} h group by 1,2,3 having count(*)>1 order by 1,2,3`
    );
    for (const g of attempt)
      groups.push({
        key: "(workspace_id,operation_id,attempt_id)",
        values: { workspace_id: g.workspace_id, operation_id: g.operation_id, attempt_id: g.attempt_id },
        rows: g.n,
        referenced: g.referenced,
        repairable: g.referenced <= 1,
      });
    if (hasHoldSeq) {
      const seq = await sql.query<{ workspace_id: string; hold_seq: number; n: number; referenced: number }>(
        `select h.workspace_id, h.hold_seq, count(*)::int as n, count(*) filter (where ${referenced})::int as referenced
           from ${HOLDS} h group by 1,2 having count(*)>1 order by 1,2`
      );
      for (const g of seq)
        groups.push({
          key: "(workspace_id,hold_seq)",
          values: { workspace_id: g.workspace_id, hold_seq: String(g.hold_seq) },
          rows: g.n,
          referenced: g.referenced,
          repairable: g.referenced <= 1,
        });
    }
    const repairable = groups.every((g) => g.repairable);
    const summary = groups.length === 0
      ? "no duplicate cleanup_writer_holds rows for the new keys."
      : `${groups.length} duplicate cleanup_writer_holds group(s) would make migration 61 fail (${groups.reduce((n, g) => n + g.rows - 1, 0)} surplus row(s))${repairable ? "" : `; ${groups.filter((g) => !g.repairable).length} group(s) have several referenced rows and need a manual decision`}.`;
    return { ...base, ok: groups.length === 0, summary, groups, repairable, operatorSql };
  },
  async repair(sql) {
    const archived = async (): Promise<Record<string, number>> => {
      if (!(await tableExists(sql, PREFLIGHT_ARCHIVE_TABLE))) return {};
      const rows = await sql.query<{ action: string; n: number }>(`select action, count(*)::int as n from ${PREFLIGHT_ARCHIVE_TABLE} where version=61 group by action`);
      return Object.fromEntries(rows.map((r) => [r.action, r.n]));
    };
    const before = await archived();
    await sql.exec(holdsRepairSql());
    const after = await archived();
    const delta = (action: string): number => (after[action] ?? 0) - (before[action] ?? 0);
    return { version: 61, name: "cleanup_writer_hold_generations", removed: delta("deleted"), renumbered: delta("renumbered"), archiveTable: PREFLIGHT_ARCHIVE_TABLE };
  },
};

/** The registry. A version appears here only with reviewed inspect/repair code. */
export const MIGRATION_PREFLIGHTS: readonly MigrationPreflight[] = [holdGenerationsPreflight];

export function preflightFor(version: number): MigrationPreflight | undefined {
  return MIGRATION_PREFLIGHTS.find((p) => p.version === version);
}

/** Read-only: inspect every pending migration that has a pre-flight (dry-run). */
export async function inspectPreflights(sql: Sql, pending: readonly PlatformMigration[]): Promise<PreflightInspection[]> {
  const out: PreflightInspection[] = [];
  for (const m of pending) {
    const p = preflightFor(m.version);
    if (p) out.push(await p.inspect(sql));
  }
  return out;
}

export function describeGroups(groups: readonly PreflightGroup[], limit = 20): string {
  const shown = groups.slice(0, limit).map((g) => `${g.key}=(${Object.values(g.values).join(",")}) rows=${g.rows} referenced=${g.referenced}${g.repairable ? "" : " NOT-REPAIRABLE"}`);
  return shown.join("; ") + (groups.length > limit ? `; … ${groups.length - limit} more` : "");
}

/**
 * Inside the migration transaction: inspect; pass, repair (when authorised and repairable), or refuse.
 */
export async function runPreflight(
  sql: ExecSql,
  migration: PlatformMigration,
  opts: { repairs: ReadonlySet<number> }
): Promise<PreflightRepair | undefined> {
  const p = preflightFor(migration.version);
  if (!p) return undefined;
  const inspection = await p.inspect(sql);
  if (inspection.ok) return undefined;
  const authorised = opts.repairs.has(migration.version);
  if (authorised && inspection.repairable) {
    const repair = await p.repair(sql);
    const after = await p.inspect(sql);
    if (!after.ok)
      throw new MigrationPreflightRefusedError(
        `Pre-flight repair for migration ${migration.version} ("${migration.name}") did not clear every conflict: ${describeGroups(after.groups)}. Nothing was applied.`,
        { version: migration.version, groups: after.groups }
      );
    return repair;
  }
  const how = !inspection.repairable
    ? "Some groups have more than one row referenced by other tables, so no automatic choice is safe: decide per group which hold to keep, then adapt the reviewed SQL (printed by `migrate.ts --dry-run`)."
    : `Either re-run with ${PREFLIGHT_REPAIRS_ENV}=${migration.version} (after draining the previous release) to let the migrator archive and repair these rows in the migration transaction, or review and run the SQL printed by \`npx tsx scripts/platform/migrate.ts --dry-run\` yourself.`;
  throw new MigrationPreflightRefusedError(
    `Refusing to apply migration ${migration.version} ("${migration.name}"): ${inspection.summary} Offending keys: ${describeGroups(inspection.groups)}. ${how} Migrations before ${migration.version} that this run applied stay applied; nothing of ${migration.version} was applied.`,
    { version: migration.version, groups: inspection.groups, repairable: inspection.repairable, operatorSql: inspection.operatorSql }
  );
}
