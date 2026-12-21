/**
 * Finding 2 (prod-infra audit 2026-12-09): parallel migrators on a fresh Postgres failed — the loser
 * read the ledger while the winner was mid-run and judged the partial ledger as its N-1 baseline.
 * The run now holds a session advisory lock on a dedicated connection and reads status + gate only
 * under it. Real-Postgres cases need ZENITH_TEST_PLATFORM_PG_URL.
 */
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { assertPlatformSchemaCurrent, migratePlatformDb, openPlatformDb, type PlatformDbHandle } from "@/lib/controlplane/db";
import { MIGRATION_LOCK_KEY, MigrationLockTimeoutError, migrationLockTimeoutMs } from "@/lib/controlplane/db/migrator";
import { ALL_VERSIONS, PG_URL, withEnv } from "./_support";
import { withScratchDatabase } from "../../_support/harness";

const run = promisify(execFile);
const ROOT = process.cwd();
const TSX = path.join(ROOT, "node_modules", ".bin", "tsx");

async function expectAppliedExactlyOnce(db: PlatformDbHandle, results: { applied: number[] }[]): Promise<void> {
  await assertPlatformSchemaCurrent(db);
  const rows = await db.query<{ version: number; n: number }>("select version, count(*)::int as n from platform.schema_migrations group by version order by version");
  expect(rows.map((r) => r.version)).toEqual(ALL_VERSIONS);
  expect(rows.every((r) => r.n === 1)).toBe(true);
  const all = results.flatMap((r) => r.applied).sort((a, b) => a - b);
  expect(all, "each migration applied by exactly one migrator").toEqual(ALL_VERSIONS);
}

describe("lock timeout configuration", () => {
  it("defaults to five minutes and accepts only whole milliseconds", () => {
    expect(migrationLockTimeoutMs({})).toBe(300_000);
    expect(migrationLockTimeoutMs({ ZENITH_MIGRATE_LOCK_TIMEOUT_MS: " 1500 " })).toBe(1500);
    for (const bad of ["-1", "1.5", "abc", "1e3", "9999999999"]) expect(() => migrationLockTimeoutMs({ ZENITH_MIGRATE_LOCK_TIMEOUT_MS: bad })).toThrow("ZENITH_MIGRATE_LOCK_TIMEOUT_MS");
  });
});

describe("concurrent migrators [pglite]", () => {
  it("two runs on the same handle serialise in-process and the second finds the work done", async () => {
    const db = await openPlatformDb({ kind: "pglite", migrate: false });
    try {
      const results = await withEnv({ ZENITH_ENFORCE_EXPAND_ONLY: "1" }, () => Promise.all([migratePlatformDb(db), migratePlatformDb(db), migratePlatformDb(db)]));
      await expectAppliedExactlyOnce(db, results);
    } finally {
      await db.close();
    }
  }, 120_000);
});

describe.skipIf(!PG_URL)("concurrent migrators [postgres]", () => {
  it("three independent handles on a fresh database all succeed, each migration applied once", async () => {
    await withScratchDatabase(async (url) => {
      const handles = await Promise.all([1, 2, 3].map(() => openPlatformDb({ kind: "postgres", url, migrate: false, max: 2 })));
      try {
        const results = await withEnv({ ZENITH_ALLOW_CONTRACT_MIGRATIONS: undefined }, () => Promise.all(handles.map((h) => migratePlatformDb(h))));
        await expectAppliedExactlyOnce(handles[0], results);
      } finally {
        await Promise.all(handles.map((h) => h.close()));
      }
    });
  }, 180_000);

  it("three migrate.ts child processes on a fresh database all exit 0, each migration applied once", async () => {
    await withScratchDatabase(async (url) => {
      const env = { ...process.env };
      delete env.ZENITH_ALLOW_CONTRACT_MIGRATIONS;
      const outs = await Promise.all([1, 2, 3].map(() => run(TSX, ["scripts/platform/migrate.ts", "--url", url], { cwd: ROOT, env, timeout: 170_000 })));
      const applied = outs.map((o) => {
        const m = /Applied migrations: ([\d, ]+)/.exec(o.stdout);
        if (m) return { applied: m[1].split(",").map((x) => Number(x.trim())) };
        expect(o.stdout).toContain("Already up to date.");
        return { applied: [] };
      });
      const db = await openPlatformDb({ kind: "postgres", url, migrate: false, max: 1 });
      try {
        await expectAppliedExactlyOnce(db, applied);
        const status = await run(TSX, ["scripts/platform/migrate.ts", "--status", "--url", url], { cwd: ROOT, env, timeout: 60_000 });
        expect(status.stdout).toContain("pending: none");
      } finally {
        await db.close();
      }
    });
  }, 180_000);

  it("waits a bounded time for a held lock and fails with an actionable error, applying nothing", async () => {
    await withScratchDatabase(async (url) => {
      const postgres = (await import("postgres")).default;
      const holder = postgres(url, { max: 1, onnotice: () => {} });
      const db = await openPlatformDb({ kind: "postgres", url, migrate: false, max: 1 });
      try {
        await holder.unsafe(`select pg_advisory_lock(${MIGRATION_LOCK_KEY})`);
        const started = Date.now();
        const error = await migratePlatformDb(db, undefined, { lockTimeoutMs: 600 }).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(MigrationLockTimeoutError);
        expect((error as Error).message).toContain("ZENITH_MIGRATE_LOCK_TIMEOUT_MS");
        expect(Date.now() - started).toBeLessThan(10_000);
        expect((await db.query<{ present: boolean }>("select to_regclass('platform.schema_migrations') is not null as present"))[0].present).toBe(false);
        // Released: the next run proceeds, and the lock is gone afterwards.
        await holder.unsafe(`select pg_advisory_unlock(${MIGRATION_LOCK_KEY})`);
        expect((await migratePlatformDb(db)).applied).toEqual(ALL_VERSIONS);
        const locks = await db.query<{ n: number }>("select count(*)::int as n from pg_locks where locktype='advisory' and database=(select oid from pg_database where datname=current_database()) and objsubid=1 and ((classid::bigint<<32)|objid::bigint)=$1::bigint", [String(MIGRATION_LOCK_KEY)]);
        expect(locks[0].n).toBe(0);
      } finally {
        await db.close();
        await holder.end({ timeout: 5 });
      }
    });
  }, 120_000);

  it("a migrator waiting on the lock sees the winner's full ledger as its baseline (no partial-baseline refusal)", async () => {
    await withScratchDatabase(async (url) => {
      const postgres = (await import("postgres")).default;
      const holder = postgres(url, { max: 1, onnotice: () => {} });
      const a = await openPlatformDb({ kind: "postgres", url, migrate: false, max: 1 });
      const b = await openPlatformDb({ kind: "postgres", url, migrate: false, max: 1 });
      try {
        // B starts while the lock is held elsewhere, so it demonstrably waits; then A and B race for it.
        await holder.unsafe(`select pg_advisory_lock(${MIGRATION_LOCK_KEY})`);
        const waiting = migratePlatformDb(b, undefined, { lockTimeoutMs: 60_000 });
        await new Promise((r) => setTimeout(r, 300));
        await holder.unsafe(`select pg_advisory_unlock(${MIGRATION_LOCK_KEY})`);
        const [ra, rb] = await Promise.all([migratePlatformDb(a, undefined, { lockTimeoutMs: 60_000 }), waiting]);
        await expectAppliedExactlyOnce(a, [ra, rb]);
      } finally {
        await a.close();
        await b.close();
        await holder.end({ timeout: 5 });
      }
    });
  }, 180_000);
});
