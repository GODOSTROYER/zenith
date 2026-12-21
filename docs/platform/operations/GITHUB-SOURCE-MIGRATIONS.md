# GitHub source migrations (platform 64 to 67)

Written against branch `fix/github-connect`, at `170211c` (2026-12-09), plus the uncommitted migration 66 pre-flight and
quarantine change described here. The pre-flight, the default abort and the quarantine path are covered by
`tests/migrations/0066-quarantine.test.ts` on PGlite and on a scratch PostgreSQL 16.15. None of it has been
rehearsed against a production copy or against Supabase; do that rehearsal before the maintenance window.

This page is the rollout procedure for the four platform migrations that ship GitHub multi-repository grants and
bounded coding-agent (Gimbal) analysis. The general N-1/N rules are in [ROLLING-UPGRADES.md](ROLLING-UPGRADES.md); the
App itself is in [GITHUB-APP-SETUP.md](GITHUB-APP-SETUP.md) and [BUILDS.md](BUILDS.md).

## What each migration does

| Version | Name | Class | What it changes |
|---|---|---|---|
| 64 | `github_repository_grants` | **contract** | Replaces the primary keys of `github_source_bindings` (now one row per repository) and `github_binding_events`, adds stable `binding_id` / `event_id`, discovery sessions and per-project sources. Rewrites both tables (both are small). Previous `on conflict (workspace_id)` writers break. |
| 65 | `coding_agent_lifecycle` | expand | Adds payload expiry and request-digest columns to `coding_agent_runs`, execution-worker leases and per-workspace analysis limits. The `clock_timestamp()` NOT NULL default rewrites `coding_agent_runs` once. |
| 66 | `coding_agent_jsonb_shapes` | **contract** | Decodes double-encoded JSONB in `coding_agent_runs`, then adds two validated CHECK constraints (object-shaped fields; nonnegative safe-integer `limits/usage.spendMicroUsd`). Previous double-encoding writers are rejected. Scans every run. |
| 67 | `github_repository_name_history` | **contract** | Keeps revoked bindings as history when GitHub reuses a repository name: adds `name_current`, replaces the unique-name index with a current-name index and adds intent name snapshots. Previous name-based writers break. |

A contract migration is refused by `migratePlatformDb` on an existing database until two things hold: its exact SQL
hash is registered in `src/lib/controlplane/db/compat.ts` (`CONTRACT_MIGRATION_APPROVALS`), and the operator names
the version in `ZENITH_ALLOW_CONTRACT_MIGRATIONS`, which is the statement that the previous release is drained. A fresh
empty database is exempt.

## Numbering

This branch uses platform versions **64 to 67**. The `fix/api-keys` branch was cut from the same master (last platform
migration 63) and also adds a platform migration, most likely also numbered 64. **Whichever branch lands second
renumbers** its migrations to follow the other's, then regenerates `supabase/migrations/0029_platform_core.sql` with
`npx tsx scripts/platform/emit-sql.ts`, recomputes the registry hashes in `src/lib/controlplane/db/compat.ts` and the
inventory in [DEPLOYING.md](DEPLOYING.md), and updates the version lists in tests and docs (including
`ZENITH_ALLOW_CONTRACT_MIGRATIONS=64,66,67`). Never renumber a migration that a shared database has already recorded.

## Before the window

1. **Back up the platform database** and rehearse a restore with PostgreSQL clients matching the server major version.
   None of 64, 66 or 67 can be rolled back (see below); the backup is the rollback.
2. **Dry-run migration 66** against the production database (it is read-only) or a restored copy:

   ```sh
   npx tsx scripts/platform/preflight-0066.ts            # human summary
   npx tsx scripts/platform/preflight-0066.ts --json     # machine-readable
   npx tsx scripts/platform/preflight-0066.ts --url <postgres uri>
   ```

   It connects exactly as `npm run migrate:platform` does (`ZENITH_PLATFORM_DB_URL` / `SUPABASE_DB_URL`, `.env.local`
   when present), runs in a `READ ONLY` transaction and prints run ids, workspace ids, fields and problem codes, never
   field values. Exit code 0 means migration 66 will apply cleanly; 2 means it would refuse at least one row; 1 is a
   connection or query failure; 64 is a usage error. It needs PostgreSQL 16 or later (`pg_input_is_valid`).

   | Problem | Action | Meaning |
   |---|---|---|
   | `double_encoded` | repair | The field is a JSON string holding a JSON object; migration 66 decodes it in place. |
   | `malformed_json` | refuse | The field is a JSON string that is not valid JSON. |
   | `not_object` | refuse | The field (after one decode) is an array, string, number, boolean or JSON `null`. |
   | `spend_missing` | refuse | `limits.spendMicroUsd` or `usage.spendMicroUsd` is absent or not a JSON number. |
   | `spend_invalid` | refuse | That spend is negative, fractional or above 2^53-1. |

   The pre-flight query is the same text migration 66 embeds (`MIGRATION_0066_PREFLIGHT_SQL` in
   `src/lib/controlplane/db/migrations/0066_coding_agent_jsonb_shapes.ts`), so the report and the migration agree.
3. **Decide what happens to refused rows** (next section) before the window, not during it.

## Refused rows: repair, or explicitly quarantine

By default migration 66 **aborts atomically** on any refused row: nothing changes, the ledger does not record 66, and
the error names the count, an example and the first run ids, the pre-flight command and the opt-in. The application
reports at most 300 characters of a database error; psql and the server log also show a `DETAIL` with up to 20 refused
runs and their problems, and a `HINT` with the steps.

You then have two choices.

**Repair** (preferred when the evidence exists): keep admission paused, restore or correct each refused run from
authoritative stored evidence, re-run the pre-flight until it exits 0, then migrate. Do not replace an unknown budget
or spend value with zero.

**Quarantine** (explicit opt-in): migration 66 copies each refused row verbatim (`to_jsonb` of the whole row) with its
problem list into `platform.coding_agent_runs_quarantine_0066`, deletes it from `platform.coding_agent_runs`, then
repairs the double-encoded rows and adds the constraints as usual, all in the migration's one transaction. Opt in with
the setting `zenith.migration_0066_bad_rows`:

| Value | Behaviour |
|---|---|
| unset, empty or `abort` | Default. Abort with the report above; nothing changes. |
| `quarantine` | Quarantine refused rows as described. |
| anything else | Refused (SQLSTATE 22023); nothing changes. |

The setting must be visible to the transaction that applies 66. With `npm run migrate:platform`, which opens new
connections, set it on the database (or on the migrating role) first and reset it afterwards:

```sql
ALTER DATABASE <db> SET zenith.migration_0066_bad_rows = 'quarantine';
-- then, in the shell:  ZENITH_ALLOW_CONTRACT_MIGRATIONS=64,66,67 npm run migrate:platform
ALTER DATABASE <db> RESET zenith.migration_0066_bad_rows;
```

When applying `supabase/migrations/0029_platform_core.sql` through psql or the Supabase SQL editor, run
`SET zenith.migration_0066_bad_rows = 'quarantine';` in the same session first instead. A transaction pooler does not
keep session settings between transactions, so use the `ALTER DATABASE` form with a pooled URL.

Quarantine is refused (SQLSTATE 23503, nothing changes) if any foreign key references a refused run: it never
cascades. Today no table references `coding_agent_runs`; the check exists so a later dependant cannot be deleted
silently. The quarantine table is created only when there is something to quarantine. It has row level security on,
no `anon`/`authenticated` access and `service_role` read-only, and holds repository text from the quarantined runs:
treat it like `coding_agent_runs` (see [SENSITIVE-DATA.md](SENSITIVE-DATA.md)), review it, and drop it once the runs
are resolved. Quarantined runs disappear from the product; any still `running` were already stopped by the drain.

Re-running is a no-op: once 66 is recorded, the migration (and any replay of the cumulative Supabase snapshot) returns
immediately, whatever the setting says.

## Drain, then apply

1. Pause new repository grants and analysis admissions; let running analyses reach a checkpoint.
2. Stop every previous-release writer: web processes, execution workers and any controller that writes repository
   grants or analysis progress.
3. Run the 66 pre-flight one last time (writers are stopped, so the result is final) and apply your repair or
   quarantine decision.
4. Apply. From schema 63 (or anything from 59):

   ```sh
   ZENITH_ALLOW_CONTRACT_MIGRATIONS=64,66,67 npm run migrate:platform
   npm run migrate:platform -- --status
   ```

   Each migration commits with its ledger row in its own transaction, so a refusal at 66 leaves 64 and 65 applied and
   66/67 pending; fix the cause and run the same command again.
5. Start only the new release, then resume admissions.

## No rollback

64, 66 and 67 replace keys, indexes and constraints, and 66 rewrites row values (and, with the opt-in, deletes rows).
There is no down migration, and the previous release cannot run against the new schema. To go back, stop the new
release and **restore the backup** taken before the window, then start the previous release.
