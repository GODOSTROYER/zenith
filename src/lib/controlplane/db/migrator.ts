/**
 * The platform control store's in-process migrator and schema check.
 *
 *  - **PGlite** (local development, tests) migrates on open (`open.ts`).
 *  - **Postgres** is migrated by the operator: `npx tsx scripts/platform/migrate.ts`
 *    or the emitted `supabase/migrations/<EMITTED_FILE>` (`migrations/emit.ts`). The running
 *    application only *checks* (`assertPlatformSchemaCurrent`) and fails closed
 *    with an actionable message when the schema is behind — it never runs DDL
 *    against a production database on its own.
 *
 * Ledger: `platform.schema_migrations(version pk, name, applied_at, checksum)`.
 * Each migration is applied in its own transaction together with its ledger
 * row, so a failure leaves neither.
 *
 * Concurrency (two deploys, a CI job and an operator): on Postgres the WHOLE run
 * holds a session advisory lock (`MIGRATION_LOCK_KEY`) taken on a dedicated
 * connection (`Driver.sessionLock`), and the ledger status and the N-1 contract
 * gate are computed only after it is held — so a second migrator never judges a
 * half-applied run as its baseline; it waits, then finds the work done. The wait
 * is bounded (ZENITH_MIGRATE_LOCK_TIMEOUT_MS, default 5 minutes) and fails with
 * `MigrationLockTimeoutError`. A session lock needs a session: run migrations
 * against a DIRECT or session-mode connection, never the Supavisor transaction
 * pooler (the lock is verified to be held by the dedicated backend, so a
 * transaction pooler fails loudly instead of silently not locking). Within one
 * process, runs on the same handle are serialised too (PGlite has one
 * connection and no second session to lock against). As belt and braces each
 * step still locks the ledger (`SHARE ROW EXCLUSIVE`) and re-reads its row.
 *
 * Pre-flights (`preflight.ts`): a migration with a registered pre-flight (61)
 * has its data checked inside its own transaction just before its SQL runs;
 * conflicting legacy rows are repaired only with the operator's authorisation,
 * otherwise the step is refused with the offending keys and reviewed SQL.
 *
 * Integrity: an applied migration whose checksum differs from the code is
 * refused (`schema_tampered`) — a shipped migration is never edited. A database
 * that is *ahead* of this build (a newer deploy already migrated) is allowed:
 * migrations are additive, and refusing would break every rolling deploy.
 */
import type { Sql } from "@/lib/controlplane/types";
import { PlatformDbError, PlatformSchemaError } from "./errors";
import type { ExecSql, PlatformDbHandle } from "./executor";
import { BOOTSTRAP_SQL } from "./migrations/bootstrap";
import { PLATFORM_MIGRATIONS, migrationChecksum, type PlatformMigration } from "./migrations/index";
import { EMITTED_FILE } from "./migrations/emit";
import {
  assertPendingMigrationsCompatible,
  contractViolations,
  parseAllowedContractVersions,
  requiredContractConfirmations,
  type ContractViolation,
} from "./compat";
import { PREFLIGHT_REPAIRS_ENV, parsePreflightRepairs, runPreflight, type PreflightRepair } from "./preflight";
import { ControlStoreError } from "./errors";

export interface AppliedMigration {
  version: number;
  name: string;
  appliedAt: string;
  checksum: string;
}

export interface PlatformSchemaStatus {
  /** `platform.schema_migrations` exists */
  ledgerPresent: boolean;
  applied: AppliedMigration[];
  /** known to this build, not yet applied */
  pending: PlatformMigration[];
  /** applied, but the recorded checksum differs from this build's */
  tampered: { version: number; name: string; expected: string; actual: string }[];
  /** applied in the database but unknown to this build (a newer deploy migrated) */
  ahead: number[];
  /** ledger present, nothing pending, nothing tampered */
  current: boolean;
}

export const MIGRATE_COMMAND = "npx tsx scripts/platform/migrate.ts";
const EMITTED_PATH = `supabase/migrations/${EMITTED_FILE}`;

/** Read the ledger and compare it with `migrations`. Never writes. */
export async function platformSchemaStatus(
  sql: Sql,
  migrations: readonly PlatformMigration[] = PLATFORM_MIGRATIONS
): Promise<PlatformSchemaStatus> {
  const present = await sql.query<{ present: boolean }>("select to_regclass('platform.schema_migrations') is not null as present");
  if (!present[0]?.present) {
    return { ledgerPresent: false, applied: [], pending: [...migrations], tampered: [], ahead: [], current: false };
  }
  const rows = await sql.query<{ version: number; name: string; applied_at: string; checksum: string }>(
    "select version, name, applied_at, checksum from platform.schema_migrations order by version"
  );
  const applied = rows.map((r) => ({ version: r.version, name: r.name, appliedAt: r.applied_at, checksum: r.checksum }));
  const byVersion = new Map(applied.map((a) => [a.version, a]));
  const known = new Set(migrations.map((m) => m.version));
  const pending = migrations.filter((m) => !byVersion.has(m.version));
  const tampered = migrations.flatMap((m) => {
    const row = byVersion.get(m.version);
    const expected = migrationChecksum(m);
    return row && row.checksum !== expected ? [{ version: m.version, name: m.name, expected, actual: row.checksum }] : [];
  });
  const ahead = applied.filter((a) => !known.has(a.version)).map((a) => a.version);
  return { ledgerPresent: true, applied, pending, tampered, ahead, current: pending.length === 0 && tampered.length === 0 };
}

function tamperedError(status: PlatformSchemaStatus): PlatformSchemaError {
  const names = status.tampered.map((t) => `${t.version} ("${t.name}")`).join(", ");
  return new PlatformSchemaError(
    "schema_tampered",
    `The platform schema ledger records a different checksum than this build for migration ${names}. ` +
      "A shipped migration must never be edited: restore its original text and add a new migration for the change. " +
      "Nothing was applied.",
    { versions: status.tampered.map((t) => t.version) }
  );
}

/**
 * Fail closed unless the schema is current. Reads only. The message names the
 * exact command/file to run, because "schema out of date" with nothing to do
 * about it is the error that costs an afternoon.
 */
export async function assertPlatformSchemaCurrent(
  sql: Sql,
  migrations: readonly PlatformMigration[] = PLATFORM_MIGRATIONS
): Promise<void> {
  const status = await platformSchemaStatus(sql, migrations);
  if (status.tampered.length > 0) throw tamperedError(status);
  if (!status.ledgerPresent) {
    throw new PlatformSchemaError(
      "schema_behind",
      "The platform control store has not been created: platform.schema_migrations does not exist. " +
        `Fix: run \`${MIGRATE_COMMAND}\` against ZENITH_PLATFORM_DB_URL (or SUPABASE_DB_URL), or apply ` +
        `${EMITTED_PATH} with psql or the Supabase SQL editor, then restart. Nothing was read or written.`,
      { pending: status.pending.map((m) => m.version) }
    );
  }
  if (status.pending.length > 0) {
    const list = status.pending.map((m) => `${m.version} ("${m.name}")`).join(", ");
    throw new PlatformSchemaError(
      "schema_behind",
      `The platform control store schema is behind this build: migration ${list} has not been applied. ` +
        `Fix: run \`${MIGRATE_COMMAND}\`, or re-apply ${EMITTED_PATH} (idempotent), then restart. ` +
        "Nothing was read or written.",
      { pending: status.pending.map((m) => m.version) }
    );
  }
}

export interface MigrateResult {
  /** versions applied by this call, in order */
  applied: number[];
  /** versions that were already applied */
  alreadyApplied: number[];
  /** pre-flight repairs this call performed (present only when one ran) */
  preflight?: PreflightRepair[];
}

/** Fixed key of the migration advisory lock ("ZENMIGRT" as a signed 64-bit integer). */
export const MIGRATION_LOCK_KEY = BigInt("0x5a454e4d49475254");
export const MIGRATION_LOCK_TIMEOUT_ENV = "ZENITH_MIGRATE_LOCK_TIMEOUT_MS";
export const DEFAULT_MIGRATION_LOCK_TIMEOUT_MS = 300_000;

export function migrationLockTimeoutMs(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const raw = env[MIGRATION_LOCK_TIMEOUT_ENV]?.trim();
  if (raw === undefined || raw === "") return DEFAULT_MIGRATION_LOCK_TIMEOUT_MS;
  if (!/^\d{1,9}$/.test(raw))
    throw new ControlStoreError("invalid_input", `${MIGRATION_LOCK_TIMEOUT_ENV} must be a whole number of milliseconds (0 to 999999999).`, { variable: MIGRATION_LOCK_TIMEOUT_ENV });
  return Number(raw);
}

/** Another migrator held the migration lock for longer than the configured wait. */
export class MigrationLockTimeoutError extends ControlStoreError {
  constructor(identity: string, timeoutMs: number) {
    super(
      "lease_unavailable",
      `Another migrator holds the platform migration lock on ${identity}; gave up after ${timeoutMs} ms. Nothing was applied. ` +
        `Wait for it to finish (then re-run: applied steps are skipped), or raise ${MIGRATION_LOCK_TIMEOUT_ENV}. ` +
        "If no migrator is running, look for a stuck session holding pg_advisory_lock key " +
        `${MIGRATION_LOCK_KEY} (select pid from pg_locks where locktype='advisory' and objsubid=1 and ((classid::bigint<<32)|objid::bigint)=${MIGRATION_LOCK_KEY}).`,
      { timeoutMs }
    );
    this.name = "MigrationLockTimeoutError";
  }
}

export interface MigrateOptions {
  /** wait this long for another migrator (default: ZENITH_MIGRATE_LOCK_TIMEOUT_MS, else 5 minutes) */
  lockTimeoutMs?: number;
  /** operator contract confirmation (default: ZENITH_ALLOW_CONTRACT_MIGRATIONS) */
  allowContract?: ReadonlySet<number>;
  /** versions whose pre-flight repair the operator authorises (default: ZENITH_MIGRATE_PREFLIGHT_REPAIRS) */
  preflightRepairs?: ReadonlySet<number>;
}

/** The N-1 contract gate exactly as `migratePlatformDb` evaluates it for `status`. Pure. */
export interface ContractGatePlan {
  /** Postgres, or ZENITH_ENFORCE_EXPAND_ONLY=1 */
  enforced: boolean;
  /** highest applied version; +Infinity on a fresh database (no N-1 exists) */
  baseline: number;
  /** pending contract migrations without a valid registered approval (no setting admits them) */
  violations: ContractViolation[];
  /** the complete ZENITH_ALLOW_CONTRACT_MIGRATIONS list this run needs */
  required: number[];
}

export function contractGatePlan(kind: PlatformDbHandle["kind"], status: PlatformSchemaStatus): ContractGatePlan {
  const enforced = kind === "postgres" || process.env.ZENITH_ENFORCE_EXPAND_ONLY === "1";
  const baseline = status.applied.length ? Math.max(...status.applied.map((a) => a.version)) : Number.POSITIVE_INFINITY;
  if (!enforced) return { enforced, baseline, violations: [], required: [] };
  return { enforced, baseline, violations: contractViolations(status.pending, { baseline }), required: requiredContractConfirmations(status.pending, { baseline }) };
}

/** Concurrent `create … if not exists` can lose a catalog race; the loser retries once. */
async function bootstrap(db: PlatformDbHandle): Promise<void> {
  try {
    await db.exec(BOOTSTRAP_SQL);
  } catch (err) {
    if (err instanceof PlatformDbError && ["23505", "42P07", "42710", "42P06"].includes(err.sqlstate ?? "")) {
      await db.exec(BOOTSTRAP_SQL);
      return;
    }
    throw err;
  }
}

// In-process serialisation per handle: the advisory lock excludes other sessions, not other
// async flows on the same handle (and PGlite has no other session at all).
const localRuns = new WeakMap<object, Promise<unknown>>();
async function serialiseOnHandle<T>(db: PlatformDbHandle, fn: () => Promise<T>): Promise<T> {
  const prior = localRuns.get(db) ?? Promise.resolve();
  const run = prior.then(fn, fn);
  const tail = run.catch(() => undefined);
  localRuns.set(db, tail);
  try {
    return await run;
  } finally {
    if (localRuns.get(db) === tail) localRuns.delete(db);
  }
}

/**
 * Apply every pending migration, oldest first, each with its ledger row in one
 * transaction. Safe to call repeatedly and concurrently (advisory lock on Postgres,
 * see the header). Refuses (writing nothing further) when an already-applied
 * migration's checksum has changed, when the N-1 contract gate refuses, or when a
 * pre-flight finds data the next migration would reject.
 */
export async function migratePlatformDb(
  db: PlatformDbHandle,
  migrations: readonly PlatformMigration[] = PLATFORM_MIGRATIONS,
  options: MigrateOptions = {}
): Promise<MigrateResult> {
  const allowContract = options.allowContract ?? parseAllowedContractVersions(process.env.ZENITH_ALLOW_CONTRACT_MIGRATIONS);
  const repairs = options.preflightRepairs ?? parsePreflightRepairs(process.env[PREFLIGHT_REPAIRS_ENV]);
  const timeoutMs = options.lockTimeoutMs ?? migrationLockTimeoutMs();
  return serialiseOnHandle(db, async () => {
    const lock = db.kind === "postgres" && db.sessionLock ? await db.sessionLock({ key: MIGRATION_LOCK_KEY, timeoutMs }) : null;
    if (lock === undefined) throw new MigrationLockTimeoutError(db.identity, timeoutMs);
    try {
      return await migrateLocked(db, migrations, allowContract, repairs, lock ? () => lock.assertHeld() : async () => {});
    } finally {
      await lock?.release();
    }
  });
}

async function migrateLocked(
  db: PlatformDbHandle,
  migrations: readonly PlatformMigration[],
  allowContract: ReadonlySet<number>,
  repairs: ReadonlySet<number>,
  assertLockHeld: () => Promise<void>
): Promise<MigrateResult> {
  await bootstrap(db);
  // Read only now, under the lock: a concurrent run has either finished or not started.
  const before = await platformSchemaStatus(db, migrations);
  if (before.tampered.length > 0) throw tamperedError(before);
  // N-1/N contract (PROD-OPS-03): refuse before applying anything if a pending migration is a
  // contract change without its registered LIFE-10 approval and operator confirmation.
  // Enforced on Postgres (a shared store with a live N-1) or when ZENITH_ENFORCE_EXPAND_ONLY=1; the baseline is the
  // highest version already applied. A fresh database has no N-1, so nothing is held to the rule.
  const gate = contractGatePlan(db.kind, before);
  if (gate.enforced) assertPendingMigrationsCompatible(before.pending, { baseline: gate.baseline, allowed: allowContract });

  const applied: number[] = [];
  const preflight: PreflightRepair[] = [];
  const alreadyApplied = before.applied.filter((a) => migrations.some((m) => m.version === a.version)).map((a) => a.version);
  for (const migration of [...migrations].sort((a, b) => a.version - b.version)) {
    if (alreadyApplied.includes(migration.version)) continue;
    await assertLockHeld();
    const step = await db.tx(async (tx): Promise<{ didApply: boolean; repaired?: PreflightRepair }> => {
      await (tx as ExecSql).exec("lock table platform.schema_migrations in share row exclusive mode");
      const existing = await tx.query<{ checksum: string }>("select checksum from platform.schema_migrations where version = $1", [migration.version]);
      if (existing.length > 0) {
        if (existing[0].checksum !== migrationChecksum(migration))
          throw tamperedError({
            ...before,
            tampered: [{ version: migration.version, name: migration.name, expected: migrationChecksum(migration), actual: existing[0].checksum }],
          });
        return { didApply: false }; // a concurrent migrator won the race (only possible without the advisory lock)
      }
      const repaired = await runPreflight(tx as ExecSql, migration, { repairs });
      await (tx as ExecSql).exec(migration.sql);
      await tx.query("insert into platform.schema_migrations (version, name, checksum) values ($1, $2, $3)", [
        migration.version,
        migration.name,
        migrationChecksum(migration),
      ]);
      return { didApply: true, repaired };
    });
    if (step.repaired) preflight.push(step.repaired);
    (step.didApply ? applied : alreadyApplied).push(migration.version);
  }
  const result: MigrateResult = { applied, alreadyApplied: alreadyApplied.sort((a, b) => a - b) };
  if (preflight.length > 0) result.preflight = preflight;
  return result;
}
