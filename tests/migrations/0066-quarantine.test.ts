/**
 * Migration 66 (`coding_agent_jsonb_shapes`): read-only pre-flight, default
 * atomic abort with an actionable report, and the explicit quarantine opt-in.
 * See docs/platform/operations/GITHUB-SOURCE-MIGRATIONS.md.
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migratePlatformDb, openPlatformDb, PLATFORM_MIGRATIONS, type PlatformDbHandle } from "@/lib/controlplane/db";
import { renderSupabaseMigration } from "@/lib/controlplane/db/migrations/emit";
import { MIGRATION_0066_PREFLIGHT_SQL } from "@/lib/controlplane/db/migrations/0066_coding_agent_jsonb_shapes";
import { formatPreflight0066, preflight0066Main, preflightMigration0066 } from "../../scripts/platform/preflight-0066";
import { PG_URL, withScratchDatabase } from "../controlplane/_support/harness";

const THROUGH_65 = PLATFORM_MIGRATIONS.filter(m => m.version <= 65);
/** Everything this build registers from 66 on, so a later migration does not change what this file proves. */
const FROM_66 = PLATFORM_MIGRATIONS.filter(m => m.version >= 66).map(m => m.version);
const QUARANTINE = "platform.coding_agent_runs_quarantine_0066";

interface Lane { name: string; withDb<T>(fn: (db: PlatformDbHandle) => Promise<T>): Promise<T> }
const lanes: Lane[] = [
  { name: "pglite", withDb: async fn => { const db = await openPlatformDb({ kind: "pglite", migrate: false }); try { return await fn(db); } finally { await db.close(); } } },
  ...(PG_URL ? [{
    name: "postgres",
    // One connection, so a session SET reaches the migration transaction.
    withDb: <T>(fn: (db: PlatformDbHandle) => Promise<T>) => withScratchDatabase(async url => {
      const db = await openPlatformDb({ kind: "postgres", url, migrate: false, max: 1 });
      try { return await fn(db); } finally { await db.close(); }
    }),
  }] : []),
];

const valid = {
  source: { repository: "acme/school", repositoryId: 101, bindingId: "b-1", bindingVersion: 1, commit: "a".repeat(40) },
  limits: { spendMicroUsd: 600_000, toolCalls: 20 },
  usage: { spendMicroUsd: 125_000, toolCalls: 4 },
  checkpoint: { version: 1, steps: 4, messages: [{ role: "user", content: "private source" }] },
  result: { artifact: { manifest: "private source" } },
};
type Field = keyof typeof valid;
/** jsonb text per column: an object, a double-encoded string, or raw jsonb text. */
type Cell = { obj: unknown } | { encoded: unknown } | { raw: string };
const enc = (cell: Cell): string => "raw" in cell ? cell.raw : "encoded" in cell ? JSON.stringify(JSON.stringify(cell.encoded)) : JSON.stringify(cell.obj);

const ROWS: Record<string, Partial<Record<Field, Cell>>> = {
  "r1-valid": {},
  "r2-encoded": Object.fromEntries(Object.entries(valid).map(([k, v]) => [k, { encoded: v }])),
  "r3-malformed": { source: { raw: JSON.stringify("not-json-private-source") } },
  "r4-array": { checkpoint: { raw: "[]" } },
  "r5-missing": { limits: { obj: { toolCalls: 20 } } },
  "r6-negative": { limits: { encoded: { spendMicroUsd: -1 } } },
  "r7-fractional": { usage: { obj: { spendMicroUsd: 0.5 } } },
  "r8-unsafe": { limits: { obj: { spendMicroUsd: 9_007_199_254_740_992 } } },
};
const GOOD = ["r1-valid", "r2-encoded"];
const BAD = ["r3-malformed", "r4-array", "r5-missing", "r6-negative", "r7-fractional", "r8-unsafe"];

const EXPECTED_FINDINGS = [
  ...(["source", "limits", "usage", "checkpoint", "result"] as const).map(field => ({ runId: "r2-encoded", field, action: "repair", problem: "double_encoded" })),
  { runId: "r3-malformed", field: "source", action: "refuse", problem: "malformed_json" },
  { runId: "r4-array", field: "checkpoint", action: "refuse", problem: "not_object" },
  { runId: "r5-missing", field: "limits", action: "refuse", problem: "spend_missing" },
  { runId: "r6-negative", field: "limits", action: "refuse", problem: "spend_invalid" },
  { runId: "r6-negative", field: "limits", action: "repair", problem: "double_encoded" },
  { runId: "r7-fractional", field: "usage", action: "refuse", problem: "spend_invalid" },
  { runId: "r8-unsafe", field: "limits", action: "refuse", problem: "spend_invalid" },
];

async function seed(db: PlatformDbHandle) {
  for (const [id, cells] of Object.entries(ROWS)) {
    const col = (f: Field) => enc(cells[f] ?? { obj: valid[f] });
    await db.query(
      "insert into platform.coding_agent_runs(id,workspace_id,project_id,environment_id,created_by,status,model,task,source,limits,usage,checkpoint,result,workflow_id,version) values($1,'ws-66','school','staging','admin','running','fixture','private source',$2::text::jsonb,$3::text::jsonb,$4::text::jsonb,$5::text::jsonb,$6::text::jsonb,'legacy-workflow',7)",
      [id, col("source"), col("limits"), col("usage"), col("checkpoint"), col("result")],
    );
  }
}

const readRuns = (db: PlatformDbHandle) => db.query<{ id: string; row: Record<string, unknown> }>("select id, to_jsonb(r) as row from platform.coding_agent_runs r order by id");
const ledger = (db: PlatformDbHandle) => db.query("select * from platform.schema_migrations order by version");
const constraints = (db: PlatformDbHandle) => db.query<{ conname: string }>("select conname from pg_constraint where conrelid='platform.coding_agent_runs'::regclass and conname in ('coding_agent_runs_jsonb_objects_check','coding_agent_runs_spend_metadata_check') order by conname");
const quarantineExists = async (db: PlatformDbHandle) => (await db.query<{ t: string | null }>(`select to_regclass('${QUARANTINE}')::text as t`))[0]!.t !== null;
const schemaObjects = (db: PlatformDbHandle) => db.query("select c.relname, c.relkind from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='platform' order by 1");

let admission: string | undefined, enforce: string | undefined;
beforeEach(() => {
  admission = process.env.ZENITH_ALLOW_CONTRACT_MIGRATIONS;
  enforce = process.env.ZENITH_ENFORCE_EXPAND_ONLY;
  // Drained previous writers: 66/67 explicitly admitted, under enforced N-1 rules.
  process.env.ZENITH_ALLOW_CONTRACT_MIGRATIONS = "66,67";
  process.env.ZENITH_ENFORCE_EXPAND_ONLY = "1";
});
afterEach(() => {
  if (admission === undefined) delete process.env.ZENITH_ALLOW_CONTRACT_MIGRATIONS; else process.env.ZENITH_ALLOW_CONTRACT_MIGRATIONS = admission;
  if (enforce === undefined) delete process.env.ZENITH_ENFORCE_EXPAND_ONLY; else process.env.ZENITH_ENFORCE_EXPAND_ONLY = enforce;
});

describe.each(lanes)("migration 66 bad legacy rows ($name)", lane => {
  it("pre-flight reports exactly the repairable and refused rows and writes nothing", async () => {
    await lane.withDb(async db => {
      await migratePlatformDb(db, THROUGH_65);
      await seed(db);
      const [runs, objects, schema] = [await readRuns(db), await ledger(db), await schemaObjects(db)];
      const report = await preflightMigration0066(db);
      expect(report).toMatchObject({ applicable: true, alreadyApplied: false, totalRuns: 8, repairRunIds: ["r2-encoded"], refuseRunIds: BAD });
      expect(report.findings.map(({ runId, field, action, problem }) => ({ runId, field, action, problem }))).toEqual(EXPECTED_FINDINGS);
      expect(report.findings.every(f => f.workspaceId === "ws-66")).toBe(true);
      expect(report.findings.find(f => f.runId === "r5-missing")!.detail).toBe("limits.spendMicroUsd is missing; will not assume a zero budget");
      expect(report.findings.find(f => f.runId === "r4-array")!.detail).toBe("array value; runs require an object");
      // Shape only: no field value is ever selected or printed.
      expect(JSON.stringify(report) + formatPreflight0066(report)).not.toContain("private source");
      expect(JSON.stringify(report)).not.toContain("not-json-private-source");
      expect(await readRuns(db)).toEqual(runs);
      expect(await ledger(db)).toEqual(objects);
      expect(await schemaObjects(db)).toEqual(schema);
      // The query refuses to run as a write: the CLI's transaction is READ ONLY.
      await expect(db.tx(async tx => { await tx.query("set transaction read only"); await tx.query("delete from platform.coding_agent_runs"); }))
        .rejects.toMatchObject({ sqlstate: "25006" });
      expect(await readRuns(db)).toEqual(runs);

      const out: string[] = [], err: string[] = [];
      const io = { stdout: { write: (t: string) => out.push(t) }, stderr: { write: (t: string) => err.push(t) } };
      const borrowed = new Proxy(db, { get: (t, p) => p === "close" ? async () => {} : (v => typeof v === "function" ? v.bind(t) : v)(Reflect.get(t, p, t)) });
      expect(await preflight0066Main(["--json"], io, async () => borrowed)).toBe(2);
      expect(JSON.parse(out.join(""))).toEqual(report);
      out.length = 0;
      expect(await preflight0066Main([], io, async () => borrowed)).toBe(2);
      expect(out.join("")).toContain("would refuse (cannot be repaired automatically):     6 run(s)");
      expect(out.join("")).toContain("r6-negative | ws-66 | limits | spend_invalid | limits.spendMicroUsd is not a nonnegative safe integer");
      expect(await preflight0066Main(["--bogus"], io, async () => borrowed)).toBe(64);
      expect(err.join("")).toContain("Usage:");
    });
  }, 120_000);

  it("aborts by default without any partial change and names the count, first ids and the way forward", async () => {
    await lane.withDb(async db => {
      await migratePlatformDb(db, THROUGH_65);
      await seed(db);
      const [runs, before, schema] = [await readRuns(db), await ledger(db), await schemaObjects(db)];
      const error = await migratePlatformDb(db).catch((e: unknown) => e) as Error & { sqlstate?: string };
      expect(error).toMatchObject({ sqlstate: "23514" });
      const message = error.message;
      // The application surfaces at most 300 characters: count, example and way forward lead.
      expect(message.length).toBeLessThanOrEqual(300);
      expect(message).toContain("Migration 66 changed nothing: 6 coding-agent run(s) are unrepairable, e.g. r3-malformed source: malformed legacy JSON string.");
      expect(message).toMatch(/Ids: r3-malformed, r4-array(, |$)/);
      expect(message).not.toContain("r8-unsafe");
      expect(message).not.toContain("r1-valid");
      expect(message).not.toContain("r2-encoded");
            expect(message).toContain("npx tsx scripts/platform/preflight-0066.ts");
      expect(message).toContain("SET zenith.migration_0066_bad_rows = 'quarantine'");
      expect(message).toContain("changed nothing");
      expect(message).not.toMatch(/migration 62/i);
      expect(message).not.toContain("private source");
      expect(await readRuns(db)).toEqual(runs);
      expect(await ledger(db)).toEqual(before);
      expect(await schemaObjects(db)).toEqual(schema);
      expect(await constraints(db)).toEqual([]);
      expect(await quarantineExists(db)).toBe(false);

      // An explicit 'abort' behaves the same; any other value is refused, not guessed.
      await db.query("set zenith.migration_0066_bad_rows = 'abort'");
      await expect(migratePlatformDb(db)).rejects.toMatchObject({ sqlstate: "23514" });
      await db.query("set zenith.migration_0066_bad_rows = 'yes'");
      await expect(migratePlatformDb(db)).rejects.toMatchObject({ sqlstate: "22023", message: expect.stringContaining("must be 'abort' or 'quarantine'") });
      expect(await readRuns(db)).toEqual(runs);
      expect(await ledger(db)).toEqual(before);
      expect(await quarantineExists(db)).toBe(false);
    });
  }, 120_000);

  it("with the explicit quarantine opt-in moves only the bad rows verbatim, repairs the rest, adds the guards and re-runs as a no-op", async () => {
    await lane.withDb(async db => {
      await migratePlatformDb(db, THROUGH_65);
      await seed(db);
      const runs = await readRuns(db);
      const raw = new Map(runs.map(r => [r.id, r.row]));
      const preflight = await preflightMigration0066(db);
      await db.query("set zenith.migration_0066_bad_rows = 'quarantine'");
      expect((await migratePlatformDb(db)).applied).toEqual(FROM_66);
      await db.query("reset zenith.migration_0066_bad_rows");

      const quarantined = await db.query<{ run_id: string; workspace_id: string; raw_row: Record<string, unknown>; problems: { field: string; problem: string; detail: string }[] }>(
        `select run_id, workspace_id, raw_row, problems from ${QUARANTINE} order by run_id`);
      expect(quarantined.map(q => q.run_id)).toEqual(BAD);
      for (const q of quarantined) {
        expect(q.workspace_id).toBe("ws-66");
        expect(q.raw_row).toEqual(raw.get(q.run_id));
        expect(q.problems).toEqual(preflight.findings.filter(f => f.runId === q.run_id && f.action === "refuse").map(({ field, problem, detail }) => ({ field, problem, detail })));
      }
      const after = await readRuns(db);
      expect(after.map(r => r.id)).toEqual(GOOD);
      expect(after[0]).toEqual(runs.find(r => r.id === "r1-valid"));
      const decoded = runs.find(r => r.id === "r2-encoded")!.row;
      expect(after[1]!.row).toEqual({ ...decoded, ...valid });
      expect((await constraints(db)).map(c => c.conname)).toEqual(["coding_agent_runs_jsonb_objects_check", "coding_agent_runs_spend_metadata_check"]);
      await expect(db.query("update platform.coding_agent_runs set limits='{}'::jsonb where id='r1-valid'")).rejects.toMatchObject({ sqlstate: "23514" });
      expect(await db.query("select relrowsecurity as rls from pg_class where oid=$1::regclass", [QUARANTINE])).toEqual([{ rls: true }]);

      const clean = await preflightMigration0066(db);
      expect(clean).toMatchObject({ alreadyApplied: true, totalRuns: 2, repairRunIds: [], refuseRunIds: [], findings: [] });

      // Re-run (migrator and cumulative Supabase replay, even still opted in) changes nothing.
      const [snapshotRuns, snapshotQuarantine, snapshotLedger] = [await readRuns(db), await db.query(`select * from ${QUARANTINE} order by id`), await ledger(db)];
      await db.query("set zenith.migration_0066_bad_rows = 'quarantine'");
      expect(await migratePlatformDb(db)).toMatchObject({ applied: [] });
      await db.exec(renderSupabaseMigration());
      await db.query("reset zenith.migration_0066_bad_rows");
      expect(await readRuns(db)).toEqual(snapshotRuns);
      expect(await db.query(`select * from ${QUARANTINE} order by id`)).toEqual(snapshotQuarantine);
      expect(await ledger(db)).toEqual(snapshotLedger);
    });
  }, 120_000);

  it("quarantine with no bad rows creates nothing and repairs in place", async () => {
    await lane.withDb(async db => {
      await migratePlatformDb(db, THROUGH_65);
      await seed(db);
      await db.query(`delete from platform.coding_agent_runs where id in (${BAD.map(id => `'${id}'`).join(",")})`);
      await db.query("set zenith.migration_0066_bad_rows = 'quarantine'");
      expect((await migratePlatformDb(db)).applied).toEqual(FROM_66);
      expect(await quarantineExists(db)).toBe(false);
      expect((await readRuns(db)).map(r => r.id)).toEqual(GOOD);
    });
  }, 120_000);

  it("refuses to quarantine a run that a foreign key still references, never cascading", async () => {
    await lane.withDb(async db => {
      await migratePlatformDb(db, THROUGH_65);
      await seed(db);
      await db.exec("create table platform.zz_run_notes (workspace_id text not null, run_id text not null references platform.coding_agent_runs(id) on delete cascade)");
      await db.query("insert into platform.zz_run_notes values ('ws-66','r4-array'), ('ws-66','r1-valid')");
      const [runs, before] = [await readRuns(db), await ledger(db)];
      await db.query("set zenith.migration_0066_bad_rows = 'quarantine'");
      await expect(migratePlatformDb(db)).rejects.toMatchObject({ sqlstate: "23503", message: expect.stringContaining("never cascades") });
      expect(await readRuns(db)).toEqual(runs);
      expect(await ledger(db)).toEqual(before);
      expect(await quarantineExists(db)).toBe(false);
      expect(await db.query("select run_id from platform.zz_run_notes order by run_id")).toEqual([{ run_id: "r1-valid" }, { run_id: "r4-array" }]);
      // Once the dependant on the bad run is resolved, the FK alone does not block quarantine.
      await db.query("delete from platform.zz_run_notes where run_id='r4-array'");
      expect((await migratePlatformDb(db)).applied).toEqual(FROM_66);
      expect(await db.query("select run_id from platform.zz_run_notes")).toEqual([{ run_id: "r1-valid" }]);
      expect((await readRuns(db)).map(r => r.id)).toEqual(GOOD);
    });
  }, 120_000);
});

describe.skipIf(!PG_URL)("migration 66 quarantine opt-in through ALTER DATABASE (postgres)", () => {
  it("is picked up by a freshly opened pool, the documented operator path", async () => {
    await withScratchDatabase(async url => {
      const name = new URL(url).pathname.slice(1);
      const first = await openPlatformDb({ kind: "postgres", url, migrate: false, max: 1 });
      try {
        await migratePlatformDb(first, THROUGH_65);
        await seed(first);
        await expect(migratePlatformDb(first)).rejects.toMatchObject({ sqlstate: "23514" });
        await first.query(`alter database "${name}" set zenith.migration_0066_bad_rows = 'quarantine'`);
      } finally { await first.close(); }
      const db = await openPlatformDb({ kind: "postgres", url, migrate: false, max: 3 });
      try {
        expect((await migratePlatformDb(db)).applied).toEqual(FROM_66);
        await db.query(`alter database "${name}" reset zenith.migration_0066_bad_rows`);
        expect((await db.query<{ run_id: string }>(`select run_id from ${QUARANTINE} order by run_id`)).map(r => r.run_id)).toEqual(BAD);
        expect((await readRuns(db)).map(r => r.id)).toEqual(GOOD);
      } finally { await db.close(); }
    });
  }, 120_000);
});

describe("migration 66 pre-flight CLI", () => {
  it("is the same query the migration runs", async () => {
    const sql = PLATFORM_MIGRATIONS.find(m => m.version === 66)!.sql;
    expect(sql).toContain(MIGRATION_0066_PREFLIGHT_SQL);
    expect(sql).not.toMatch(/migration 62/i);
  });

  it("connects through the normal platform DB config and exits 2 on bad rows, 0 when clean", async () => {
    const data = await mkdtemp(path.join(os.tmpdir(), "zenith-0066-"));
    try {
      const dataDir = path.join(data, "platform-pg");
      let db = await openPlatformDb({ kind: "pglite", dataDir, migrate: false });
      try { await migratePlatformDb(db, THROUGH_65); await seed(db); } finally { await db.close(); }
      const run = () => promisify(execFile)(path.resolve("node_modules/.bin/tsx"), [path.resolve("scripts/platform/preflight-0066.ts"), "--json"], {
        env: { ...process.env, ZENITH_PLATFORM_DB: "pglite", ZENITH_DATA: data, ZENITH_PLATFORM_DB_URL: "", SUPABASE_DB_URL: "" },
      }).then(r => ({ code: 0, stdout: r.stdout }), (e: { code: number; stdout: string }) => ({ code: e.code, stdout: e.stdout }));
      const bad = await run();
      expect(bad.code).toBe(2);
      expect(JSON.parse(bad.stdout)).toMatchObject({ refuseRunIds: BAD, repairRunIds: ["r2-encoded"] });
      db = await openPlatformDb({ kind: "pglite", dataDir, migrate: false });
      try { await db.query(`delete from platform.coding_agent_runs where id in (${BAD.map(id => `'${id}'`).join(",")})`); } finally { await db.close(); }
      const good = await run();
      expect(good.code).toBe(0);
      expect(JSON.parse(good.stdout)).toMatchObject({ refuseRunIds: [], repairRunIds: ["r2-encoded"], totalRuns: 2 });
    } finally {
      await rm(data, { recursive: true, force: true });
    }
  }, 120_000);
});
