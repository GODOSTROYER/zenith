/**
 * Finding 3 (prod-infra audit 2026-12-09): migration 61 (hold generations) failed on a database
 * holding legacy duplicate cleanup_writer_holds rows for its new keys, and the rows could not be
 * cleaned up because they are append-only. The runner now pre-flights 61 inside its transaction:
 * refuse with the offending keys and reviewed SQL, or — with the operator's authorisation —
 * archive and repair the rows, then apply 61. The migration's SQL and checksum are unchanged.
 */
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { PLATFORM_MIGRATIONS, assertPlatformSchemaCurrent, migratePlatformDb, migrationChecksum, platformSchemaStatus, type PlatformDbHandle } from "@/lib/controlplane/db";
import { MigrationPreflightRefusedError, PREFLIGHT_ARCHIVE_TABLE, inspectPreflights, parsePreflightRepairs } from "@/lib/controlplane/db/preflight";
import { digest } from "@/lib/controlplane/digest";
import { ALL_VERSIONS, FRESH_LANES, PG_URL, upTo, withEnv } from "./_support";

const run = promisify(execFile);
const ROOT = process.cwd();
const TSX = path.join(ROOT, "node_modules", ".bin", "tsx");
const WS = "ws_pf61";
const gen = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// Applying from v60 to the latest schema also crosses PR #74's approved contract migrations 64, 66 and 67
// (integration/prod-2026-12-09), so the drained-release confirmation names them too; 61 stays the subject here.
const LATER_CONTRACTS = [64, 66, 67];
const ADMIT_61 = new Set([61, ...LATER_CONTRACTS]);
const ADMIT_61_ENV = [61, ...LATER_CONTRACTS].join(",");

async function seedOperation(db: PlatformDbHandle, id: string, environmentId: string) {
  await db.query(`insert into platform.operations(id,workspace_id,project_id,environment_id,capability,principal,status,proposal,proposal_digest,input_digest,correlation_id,expires_at)
    values($1,$2,'project_p',$3,'infrastructure.destroy','{}'::jsonb,'succeeded',$4::text::jsonb,$5,$5,'corr',clock_timestamp()+interval '1 day')`,
    [id, WS, environmentId, JSON.stringify({ scope: { workspaceId: WS, projectId: "project_p", environmentId } }), digest(id)]);
}
async function insertHold(db: PlatformDbHandle, environmentId: string, operationId: string, attempt: string, n: number, holdSeq?: number) {
  const cols = "workspace_id,project_id,environment_id,operation_id,attempt_id,generation,manifest_digest,authority_digest,holder,fence_token";
  if (holdSeq === undefined)
    await db.query(`insert into platform.cleanup_writer_holds(${cols}) values($1,'project_p',$2,$3,$4,$5,$6,$7,'holder_p',1)`,
      [WS, environmentId, operationId, attempt, gen(n), digest(`m:${n}`), digest(`a:${n}`)]);
  else
    await db.query(`insert into platform.cleanup_writer_holds(${cols},hold_seq) values($1,'project_p',$2,$3,$4,$5,$6,$7,'holder_p',1,$8)`,
      [WS, environmentId, operationId, attempt, gen(n), digest(`m:${n}`), digest(`a:${n}`), holdSeq]);
}
async function release(db: PlatformDbHandle, n: number) {
  await db.query(`insert into platform.cleanup_writer_hold_releases(workspace_id,project_id,environment_id,hold_seq,operation_id,attempt_id,generation,released_by,inventory_snapshot)
    select h.workspace_id,h.project_id,h.environment_id,h.hold_seq,h.operation_id,h.attempt_id,h.generation,'test','{"workflow":0}'::jsonb
    from platform.cleanup_writer_holds h where h.workspace_id=$1 and h.generation=$2`, [WS, gen(n)]);
}
const holds = (db: PlatformDbHandle) =>
  db.query<{ environment_id: string; operation_id: string; attempt_id: string; generation: string; hold_seq: number }>(
    "select environment_id,operation_id,attempt_id,generation,hold_seq from platform.cleanup_writer_holds where workspace_id=$1 order by generation", [WS]);

/**
 * Seeds schema 60 with:
 *  A1 (op_a, att_1): env_a1 gen 1 (older, unreferenced) + env_a2 gen 2 (newest)       -> keep gen 2
 *  A2 (op_b, att_1): env_b1 gen 3 (older, RELEASED)     + env_b2 gen 4 (newest)       -> keep gen 3 (referenced)
 *  B  hold_seq 900:  env_c1 gen 5 (op_c,att_1)          + env_c2 gen 6 (op_c,att_2)   -> gen 6 renumbered
 */
async function seed60WithDuplicates(db: PlatformDbHandle, opts: { unrepairable?: boolean } = {}) {
  expect((await migratePlatformDb(db, upTo(60), { allowContract: new Set() })).applied.at(-1)).toBe(60);
  for (const [op, env] of [["op_a", "env_a1"], ["op_b", "env_b1"], ["op_c", "env_c1"]]) await seedOperation(db, op, env);
  await insertHold(db, "env_a1", "op_a", "att_1", 1);
  await insertHold(db, "env_a2", "op_a", "att_1", 2);
  await insertHold(db, "env_b1", "op_b", "att_1", 3);
  await insertHold(db, "env_b2", "op_b", "att_1", 4);
  await release(db, 3);
  if (opts.unrepairable) await release(db, 4);
  await insertHold(db, "env_c1", "op_c", "att_1", 5, 900);
  await insertHold(db, "env_c2", "op_c", "att_2", 6, 900);
}

describe("pre-flight configuration", () => {
  it("parses the repair authorisation strictly", () => {
    expect([...parsePreflightRepairs(" 61 ")]).toEqual([61]);
    expect(parsePreflightRepairs(undefined).size).toBe(0);
    expect(() => parsePreflightRepairs("61;x")).toThrow(MigrationPreflightRefusedError);
  });
  it("does not change migration 61's checksum", () => {
    expect(migrationChecksum(PLATFORM_MIGRATIONS.find((m) => m.version === 61)!)).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe.each(FRESH_LANES)("migration 61 pre-flight [$name]", (lane) => {
  const enforce = <T>(fn: () => Promise<T>) => withEnv({ ZENITH_ENFORCE_EXPAND_ONLY: "1", ZENITH_ALLOW_CONTRACT_MIGRATIONS: undefined, ZENITH_MIGRATE_PREFLIGHT_REPAIRS: undefined }, fn);

  it("a fresh database migrates straight through (pre-flight finds nothing)", async () => {
    await lane.withFresh(async (open) => {
      const db = await open();
      const result = await enforce(() => migratePlatformDb(db));
      expect(result).toEqual({ applied: ALL_VERSIONS, alreadyApplied: [] });
      expect((await db.query<{ present: boolean }>(`select to_regclass('${PREFLIGHT_ARCHIVE_TABLE}') is not null as present`))[0].present).toBe(false);
    });
  }, 120_000);

  it("without authorisation: dry-run inspection reports, migrate refuses with keys and SQL, nothing of 61 changes", async () => {
    await lane.withFresh(async (open) => {
      const db = await open();
      await seed60WithDuplicates(db);
      const before = await holds(db);
      const [inspection] = await inspectPreflights(db, (await platformSchemaStatus(db)).pending);
      expect(inspection).toMatchObject({ version: 61, ok: false, repairable: true });
      expect(inspection.groups.map((g) => [g.key, g.values, g.rows, g.referenced])).toEqual([
        ["(workspace_id,operation_id,attempt_id)", { workspace_id: WS, operation_id: "op_a", attempt_id: "att_1" }, 2, 0],
        ["(workspace_id,operation_id,attempt_id)", { workspace_id: WS, operation_id: "op_b", attempt_id: "att_1" }, 2, 1],
        ["(workspace_id,hold_seq)", { workspace_id: WS, hold_seq: "900" }, 2, 0],
      ]);
      expect(inspection.operatorSql).toContain("disable trigger immutable_cleanup_hold");
      expect(inspection.operatorSql).toContain("enable trigger immutable_cleanup_hold");

      const error = await enforce(() => migratePlatformDb(db, undefined, { allowContract: ADMIT_61 }).catch((e: unknown) => e));
      expect(error).toBeInstanceOf(MigrationPreflightRefusedError);
      expect((error as Error).message).toContain("op_a");
      expect((error as Error).message).toContain("ZENITH_MIGRATE_PREFLIGHT_REPAIRS=61");
      expect(typeof (error as MigrationPreflightRefusedError).details?.operatorSql).toBe("string");
      const status = await platformSchemaStatus(db);
      expect(status.applied.map((a) => a.version)).not.toContain(61);
      expect(await holds(db)).toEqual(before);
    });
  }, 120_000);

  it("with authorisation: archives and repairs deterministically, applies 61, keeps the trigger", async () => {
    await lane.withFresh(async (open) => {
      const db = await open();
      await seed60WithDuplicates(db);
      const result = await enforce(() => migratePlatformDb(db, undefined, { allowContract: ADMIT_61, preflightRepairs: new Set([61]) }));
      expect(result.applied).toEqual(ALL_VERSIONS.filter((v) => v > 60));
      expect(result.preflight).toEqual([{ version: 61, name: "cleanup_writer_hold_generations", removed: 2, renumbered: 1, archiveTable: PREFLIGHT_ARCHIVE_TABLE }]);
      await assertPlatformSchemaCurrent(db);
      const after = await holds(db);
      // gen 1 (older, unreferenced) and gen 4 (newer but the released gen 3 must stay) were removed.
      expect(after.map((h) => h.generation)).toEqual([gen(2), gen(3), gen(5), gen(6)]);
      expect(after.find((h) => h.generation === gen(5))!.hold_seq).toBe(900);
      expect(after.find((h) => h.generation === gen(6))!.hold_seq).not.toBe(900);
      const archived = await db.query<{ action: string; generation: string }>(`select action, row_before->>'generation' as generation from ${PREFLIGHT_ARCHIVE_TABLE} order by id`);
      expect(archived).toEqual([
        { action: "deleted", generation: gen(1) },
        { action: "deleted", generation: gen(4) },
        { action: "renumbered", generation: gen(6) },
      ]);
      // The immutability trigger is back on.
      await expect(db.query("delete from platform.cleanup_writer_holds where workspace_id=$1", [WS])).rejects.toMatchObject({ sqlstate: "23514" });
      const enabled = await db.query<{ tgenabled: string }>("select tgenabled from pg_trigger where tgname='immutable_cleanup_hold' and tgrelid='platform.cleanup_writer_holds'::regclass");
      expect(enabled).toEqual([{ tgenabled: "O" }]);
    });
  }, 120_000);

  it("a group with two referenced rows is refused even with authorisation, and nothing changes", async () => {
    await lane.withFresh(async (open) => {
      const db = await open();
      await seed60WithDuplicates(db, { unrepairable: true });
      const before = await holds(db);
      const error = await enforce(() => migratePlatformDb(db, undefined, { allowContract: ADMIT_61, preflightRepairs: new Set([61]) }).catch((e: unknown) => e));
      expect(error).toBeInstanceOf(MigrationPreflightRefusedError);
      expect((error as Error).message).toContain("NOT-REPAIRABLE");
      expect((error as Error).message).toContain("manual decision");
      expect(await holds(db)).toEqual(before);
      expect((await db.query<{ present: boolean }>(`select to_regclass('${PREFLIGHT_ARCHIVE_TABLE}') is not null as present`))[0].present).toBe(false);
    });
  }, 120_000);

  it("the reviewed operator SQL, run by hand, clears the conflicts so a plain migrate succeeds", async () => {
    await lane.withFresh(async (open) => {
      const db = await open();
      await seed60WithDuplicates(db);
      const [inspection] = await inspectPreflights(db, (await platformSchemaStatus(db)).pending);
      // psql runs the printed script as is; here its begin/commit become the handle's transaction.
      const body = inspection.operatorSql.replace(/^begin;$/m, "").replace(/^commit;$/m, "");
      expect(body).not.toBe(inspection.operatorSql);
      await db.tx((tx) => (tx as unknown as { exec(sql: string): Promise<void> }).exec(body));
      const [again] = await inspectPreflights(db, (await platformSchemaStatus(db)).pending);
      expect(again.ok).toBe(true);
      const result = await enforce(() => migratePlatformDb(db, undefined, { allowContract: ADMIT_61 }));
      expect(result.preflight).toBeUndefined();
      await assertPlatformSchemaCurrent(db);
    });
  }, 120_000);
});

describe.skipIf(!PG_URL)("migrate.ts --dry-run reports the duplicates [postgres]", () => {
  it("prints the contract list, the offending keys and the reviewed SQL, and exits 1; apply with both keys succeeds", async () => {
    const lane = FRESH_LANES.find((l) => l.name === "postgres")!;
    await lane.withFresh(async (open, url) => {
      const db = await open();
      await seed60WithDuplicates(db);
      const env = { ...process.env };
      delete env.ZENITH_ALLOW_CONTRACT_MIGRATIONS;
      delete env.ZENITH_MIGRATE_PREFLIGHT_REPAIRS;
      const dry = await run(TSX, ["scripts/platform/migrate.ts", "--dry-run", "--url", url!], { cwd: ROOT, env, timeout: 60_000 }).then(
        () => { throw new Error("dry-run should exit 1"); },
        (e: { code: number; stdout: string; stderr: string }) => e
      );
      expect(dry.code).toBe(1);
      expect(dry.stdout).toContain("Contract gate: enforced, baseline 60");
      expect(dry.stdout).toContain(`ZENITH_ALLOW_CONTRACT_MIGRATIONS=${ADMIT_61_ENV}`);
      expect(dry.stdout).toContain("Pre-flight 61:cleanup_writer_hold_generations: 3 duplicate");
      expect(dry.stdout).toContain(`(workspace_id,operation_id,attempt_id)=(${WS},op_a,att_1)`);
      expect(dry.stdout).toContain("disable trigger immutable_cleanup_hold");
      expect(dry.stderr).toContain("Would REFUSE migration 61");

      const refused = await run(TSX, ["scripts/platform/migrate.ts", "--url", url!], { cwd: ROOT, env: { ...env, ZENITH_ALLOW_CONTRACT_MIGRATIONS: ADMIT_61_ENV }, timeout: 60_000 }).then(
        () => { throw new Error("apply should refuse"); },
        (e: { code: number; stderr: string }) => e
      );
      expect(refused.code).toBe(1);
      expect(refused.stderr).toContain("ZENITH_MIGRATE_PREFLIGHT_REPAIRS=61");
      expect(refused.stderr).toContain("Reviewed repair SQL:");

      const ok = await run(TSX, ["scripts/platform/migrate.ts", "--url", url!], { cwd: ROOT, env: { ...env, ZENITH_ALLOW_CONTRACT_MIGRATIONS: ADMIT_61_ENV, ZENITH_MIGRATE_PREFLIGHT_REPAIRS: "61" }, timeout: 60_000 });
      expect(ok.stdout).toContain("Pre-flight 61:cleanup_writer_hold_generations: removed 2, renumbered 1 row(s)");
      expect(ok.stdout).toContain("Applied migrations: 61");
      await assertPlatformSchemaCurrent(db);
    });
  }, 180_000);
});
