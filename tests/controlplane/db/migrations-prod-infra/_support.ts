/**
 * Shared fixtures for the production-infra migration suites (legacy upgrade path, concurrent
 * migrators, migration-61 pre-flight). PGlite always runs; the real-Postgres lane runs when
 * ZENITH_TEST_PLATFORM_PG_URL is set (same gate as tests/controlplane/_support/harness.ts) and
 * uses a fresh scratch database per test.
 */
import { openPlatformDb, PLATFORM_MIGRATIONS, type PlatformDbHandle, type PlatformMigration } from "@/lib/controlplane/db";
import { PG_URL, withScratchDatabase } from "../../_support/harness";

export { PG_URL };

export interface FreshLane {
  name: "pglite" | "postgres";
  /** a fresh, empty database; `open()` returns a new handle to it (PGlite: the same one) */
  withFresh<T>(fn: (open: () => Promise<PlatformDbHandle>, url?: string) => Promise<T>): Promise<T>;
}

export const FRESH_LANES: FreshLane[] = [
  {
    name: "pglite",
    withFresh: async (fn) => {
      const db = await openPlatformDb({ kind: "pglite", migrate: false });
      try {
        return await fn(async () => db);
      } finally {
        await db.close();
      }
    },
  },
  ...(PG_URL
    ? [{
        name: "postgres" as const,
        withFresh: <T>(fn: (open: () => Promise<PlatformDbHandle>, url?: string) => Promise<T>) =>
          withScratchDatabase(async (url) => {
            const opened: PlatformDbHandle[] = [];
            try {
              return await fn(async () => {
                const db = await openPlatformDb({ kind: "postgres", url, migrate: false, max: 3 });
                opened.push(db);
                return db;
              }, url);
            } finally {
              await Promise.all(opened.map((d) => d.close()));
            }
          }),
      }]
    : []),
];

export const upTo = (version: number): PlatformMigration[] => PLATFORM_MIGRATIONS.filter((m) => m.version <= version);
export const ALL_VERSIONS = PLATFORM_MIGRATIONS.map((m) => m.version);

/** Run `fn` with env overrides, restoring the previous values afterwards. */
export async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const prior = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  try {
    for (const [k, v] of Object.entries(vars)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(prior)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

export async function ledger(db: PlatformDbHandle): Promise<{ version: number; checksum: string }[]> {
  return db.query("select version, checksum from platform.schema_migrations order by version");
}
