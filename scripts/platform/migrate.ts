/**
 * Migrate (or inspect) the platform control store — ADR-0002.
 *
 *     npx tsx scripts/platform/migrate.ts             # apply pending migrations
 *     npx tsx scripts/platform/migrate.ts --status    # show the ledger; exit 1 unless current
 *     npx tsx scripts/platform/migrate.ts --dry-run   # list what would be applied
 *     npx tsx scripts/platform/migrate.ts --url <postgres uri>   # target this database, not the environment's
 *
 * The target is decided exactly as the application decides it
 * (`platformDbConfigFromEnv`): ZENITH_PLATFORM_DB / ZENITH_PLATFORM_DB_URL /
 * SUPABASE_DB_URL, else the local PGlite directory `<ZENITH_DATA>/platform-pg`.
 * `.env.local` is read when present (real environment variables win).
 *
 * The application never runs DDL against Postgres by itself; this script (or
 * the emitted supabase/migrations/0026_platform_core.sql, see migrations/emit.ts) is how a
 * production database is brought forward. Applying is idempotent and safe to run twice or
 * concurrently: the whole run holds a Postgres session advisory lock (on its own dedicated
 * connection), status and the N-1 contract gate are read only under it, and each migration
 * and its ledger row commit together under a table lock. An already-applied migration whose
 * checksum changed is refused.
 *
 * Connection: use a DIRECT (or session-mode pooler) URL. A transaction-mode pooler
 * (Supavisor port 6543) cannot hold a session lock; the run detects that and refuses.
 * The lock wait is bounded by ZENITH_MIGRATE_LOCK_TIMEOUT_MS (default 300000).
 *
 * Legacy databases and pre-flights: `--dry-run` prints, against the LIVE ledger, every
 * pending contract migration and the exact `ZENITH_ALLOW_CONTRACT_MIGRATIONS=...` list the
 * run needs, plus every pre-flight finding (e.g. duplicate cleanup holds before 61) with the
 * reviewed SQL. See docs/platform/operations/UPGRADING-LEGACY-DATABASES.md.
 *
 * The connection string is never printed — only host, port and database name.
 *
 * Exit codes: 0 ok, 1 not current (--status) or a refusal/failure, 2 usage error.
 */
import fs from "node:fs";
import { ControlStoreError } from "@/lib/controlplane/db/errors";
import { openPlatformDb, platformDbConfigFromEnv, type OpenPlatformDbOptions } from "@/lib/controlplane/db/open";
import { assertPlatformSchemaCurrent, contractGatePlan, migratePlatformDb, platformSchemaStatus } from "@/lib/controlplane/db/migrator";
import { assessPlatformMigration, parseAllowedContractVersions } from "@/lib/controlplane/db/compat";
import { PREFLIGHT_REPAIRS_ENV, describeGroups, inspectPreflights, parsePreflightRepairs } from "@/lib/controlplane/db/preflight";

function loadDotEnvLocal(): void {
  try {
    if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");
  } catch {
    /* an unreadable .env.local is not this script's problem; the real environment still applies */
  }
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((a) => a.startsWith("--") && a !== "--url"));
  const urlIndex = args.indexOf("--url");
  const url = urlIndex >= 0 ? args[urlIndex + 1] : undefined;
  const known = new Set(["--status", "--dry-run"]);
  const unknown = [...flags].filter((f) => !known.has(f));
  if (unknown.length > 0 || (urlIndex >= 0 && !url)) {
    process.stderr.write(`Usage: npx tsx scripts/platform/migrate.ts [--status | --dry-run] [--url <postgres uri>]\n`);
    return 2;
  }

  loadDotEnvLocal();
  const config = url ? { kind: "postgres" as const, url, dataDir: undefined, max: 1 } : platformDbConfigFromEnv();
  const options: OpenPlatformDbOptions = { kind: config.kind, url: config.url, dataDir: config.dataDir, max: 1, migrate: false };
  const db = await openPlatformDb(options);
  try {
    process.stdout.write(`Platform control store: ${db.identity} (${db.kind})\n`);
    const status = await platformSchemaStatus(db);
    const applied = status.applied.map((a) => `${a.version}:${a.name}`).join(", ") || "none";
    const pending = status.pending.map((m) => `${m.version}:${m.name}`).join(", ") || "none";
    process.stdout.write(`Ledger: ${status.ledgerPresent ? "present" : "absent"}; applied: ${applied}; pending: ${pending}\n`);
    if (status.ahead.length > 0) process.stdout.write(`Ahead of this build (applied by a newer deploy): ${status.ahead.join(", ")}\n`);
    if (status.tampered.length > 0) {
      process.stderr.write(`Checksum mismatch for migration(s): ${status.tampered.map((t) => t.version).join(", ")} — a shipped migration was edited.\n`);
      return 1;
    }

    if (flags.has("--status")) return status.current ? 0 : 1;
    if (flags.has("--dry-run")) {
      process.stdout.write(status.pending.length ? `Would apply: ${pending}\n` : "Nothing to apply.\n");
      // The N-1/N gate exactly as the apply step will evaluate it against THIS ledger (src/lib/controlplane/db/compat.ts).
      const gate = contractGatePlan(db.kind, status);
      const baselineText = Number.isFinite(gate.baseline) ? String(gate.baseline) : "none (fresh database)";
      process.stdout.write(`Contract gate: ${gate.enforced ? `enforced, baseline ${baselineText}` : "not enforced (PGlite without ZENITH_ENFORCE_EXPAND_ONLY=1)"}\n`);
      for (const m of status.pending) {
        const a = assessPlatformMigration(m, gate.enforced ? gate.baseline : undefined);
        process.stdout.write(`  ${m.version}:${m.name} -> ${a.baseline ? `${a.class} (baseline, grandfathered)` : a.class}${a.findings.length ? ` [${a.findings.join("; ")}]` : ""}\n`);
      }
      let refuse = false;
      if (gate.violations.length > 0) {
        refuse = true;
        process.stderr.write(`Would REFUSE: contract migration(s) without a valid registered approval: ${gate.violations.map((r) => `${r.version} (${r.reason})`).join(", ")}\n`);
      }
      if (gate.required.length > 0) {
        const allowed = parseAllowedContractVersions(process.env.ZENITH_ALLOW_CONTRACT_MIGRATIONS);
        const missing = gate.required.filter((v) => !allowed.has(v));
        process.stdout.write(`Contract migrations needing operator confirmation (drain the previous release first): ZENITH_ALLOW_CONTRACT_MIGRATIONS=${gate.required.join(",")}\n`);
        if (missing.length > 0) {
          refuse = true;
          process.stderr.write(`Would REFUSE: not confirmed in ZENITH_ALLOW_CONTRACT_MIGRATIONS: ${missing.join(", ")}\n`);
        }
      }
      const repairs = parsePreflightRepairs(process.env[PREFLIGHT_REPAIRS_ENV]);
      for (const inspection of await inspectPreflights(db, status.pending)) {
        process.stdout.write(`Pre-flight ${inspection.version}:${inspection.name}: ${inspection.summary}\n`);
        if (inspection.ok) continue;
        process.stdout.write(`  Offending keys: ${describeGroups(inspection.groups, 200)}\n`);
        if (inspection.repairable && repairs.has(inspection.version)) {
          process.stdout.write(`  Will repair in the migration transaction (${PREFLIGHT_REPAIRS_ENV} names ${inspection.version}); changed rows are archived.\n`);
        } else {
          refuse = true;
          process.stderr.write(
            `Would REFUSE migration ${inspection.version}: ${inspection.repairable ? `set ${PREFLIGHT_REPAIRS_ENV}=${inspection.version} to repair automatically, or run the reviewed SQL below` : "some groups need a manual decision; adapt the reviewed SQL below"}.\n`
          );
        }
        process.stdout.write(`  Reviewed repair SQL:\n${inspection.operatorSql}\n`);
      }
      return refuse ? 1 : 0;
    }

    const result = await migratePlatformDb(db);
    await assertPlatformSchemaCurrent(db);
    for (const r of result.preflight ?? [])
      process.stdout.write(`Pre-flight ${r.version}:${r.name}: removed ${r.removed}, renumbered ${r.renumbered} row(s); originals archived in ${r.archiveTable}.\n`);
    process.stdout.write(result.applied.length ? `Applied migrations: ${result.applied.join(", ")}\n` : "Already up to date.\n");
    return 0;
  } finally {
    await db.close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    if (err instanceof ControlStoreError) {
      process.stderr.write(`\n${err.code}: ${err.message}\n`);
      const sql = err.details?.operatorSql;
      if (typeof sql === "string") process.stderr.write(`\nReviewed repair SQL:\n${sql}\n`);
    }
    else process.stderr.write(`\n${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
