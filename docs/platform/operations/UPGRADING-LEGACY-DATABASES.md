# Upgrading legacy platform databases

Written against branch `fix/prod-infra`, guide input at `06b9c0f`. Source documentation only; deployment and recovery acceptance remain separately recorded.

This is the operator path for bringing an existing platform control store (`platform` schema)
forward when it is several releases behind, when more than one migrator may run at once, and when
legacy data would make a migration fail. It complements
[ROLLING-UPGRADES.md](ROLLING-UPGRADES.md), which covers the normal one-release step.

Code: `src/lib/controlplane/db/migrator.ts` (runner, lock), `src/lib/controlplane/db/compat.ts`
(N-1 contract gate and `CONTRACT_MIGRATION_APPROVALS`), `src/lib/controlplane/db/preflight.ts`
(per-version pre-flights), `scripts/platform/migrate.ts` (CLI). Tests:
`tests/controlplane/db/migrations-prod-infra/`.

## Why a legacy database needs this

On Postgres every pending migration above the highest version already applied is held to the
expand-only rule. Six historical migrations are contract-class: 4 (`approval_rounds`), 5
(`read_jobs`), 11 (`agent_effect_receipts`), 15 (`cleanup_writer_barriers`), 28
(`incident_stability_hardening`) and 30 (`durable_intent_authority`). Every database at schema 30
or later already has them; a database below 30 does not, and until 2026-12-09 it could not be
upgraded at all (no registry entry, no override). They are now registered under approval
reference `prod-infra-2026-12-09-legacy-upgrade-path`, bound to the sha256 of their exact SQL. The
registry alone admits nothing: as for any contract migration, the operator must also name each
version in `ZENITH_ALLOW_CONTRACT_MIGRATIONS`, which states that the previous release is drained.
Together with the existing approvals (42, 49, 51, 57, 58, 61) every baseline from 1 to the current
version has a complete, two-key upgrade path; a test checks every baseline.

## Procedure

1. **Use a direct connection.** Point `--url` (or `ZENITH_PLATFORM_DB_URL`) at the database
   directly, or at a session-mode pooler. Not the Supavisor transaction pooler (port 6543): the
   migrator holds a session advisory lock for the whole run, and a transaction pooler cannot keep
   one. The run verifies the lock is held by its own backend and refuses on a transaction pooler.
2. **Drain the old release.** Stop every API, worker and scheduled job of the old release that
   writes to the platform store. Contract migrations change objects the old code uses; a cleanup
   hold repair (below) lifts writer freezes. Do not start the new release yet either.
3. **Back up** the database (provider snapshot or `pg_dump`), and note the ledger:
   `npx tsx scripts/platform/migrate.ts --status --url <direct url>`.
4. **Dry-run** against the live ledger:
   `npx tsx scripts/platform/migrate.ts --dry-run --url <direct url>`. It prints the gate's
   baseline (the highest applied version), the class of every pending migration, the exact line
   `ZENITH_ALLOW_CONTRACT_MIGRATIONS=<list>` this run needs, and every pre-flight finding with
   reviewed repair SQL. It exits 1 while anything would be refused.
5. **Apply** with the printed list:
   `ZENITH_ALLOW_CONTRACT_MIGRATIONS=<list> npx tsx scripts/platform/migrate.ts --url <direct url>`.
   A refusal also prints the exact list. A shorter list is refused: confirmation is per version.
   Add `ZENITH_MIGRATE_PREFLIGHT_REPAIRS=61` only if you accept the migration-61 repair below.
6. **Verify** with `--status` (exit 0, `pending: none`), then roll out the new release.

Example: a database at schema 15 needs
`ZENITH_ALLOW_CONTRACT_MIGRATIONS=28,30,42,49,51,57,58,61`; at schema 10,
`ZENITH_ALLOW_CONTRACT_MIGRATIONS=11,15,28,30,42,49,51,57,58,61`. Always copy the list from the
dry-run of your own database.

## Concurrent migrators and the lock wait

Two deploys, a CI job and an operator may start the migration step at the same time. The whole
run holds a Postgres session advisory lock (key `0x5a454e4d49475254`, "ZENMIGRT", per database)
on its own dedicated connection, and reads the ledger and evaluates the contract gate only after
the lock is held. Others wait, then find the work done ("Already up to date."). Each step still
locks `platform.schema_migrations` and re-reads its row.

The wait is bounded by `ZENITH_MIGRATE_LOCK_TIMEOUT_MS` (default 300000, five minutes). On
timeout the run fails with `lease_unavailable`, applies nothing, and prints the `pg_locks` query
that finds the holder. If the lock connection drops mid-run the next step is refused; re-run (each
applied step is recorded and skipped). PGlite has one in-process connection; runs on the same
handle are serialised in-process instead.

## Migration 61 pre-flight (duplicate cleanup holds)

Migration 61 (`cleanup_writer_hold_generations`) makes `(workspace_id,hold_seq)` the primary key
of `platform.cleanup_writer_holds` and adds the unique index
`cleanup_writer_holds_attempt (workspace_id,operation_id,attempt_id)`. A database written by
older code can hold rows that violate either key, and the rows are append-only (trigger
`immutable_cleanup_hold`), so the migration failed and the rows could not be cleaned up.

The runner now inspects these keys inside 61's own transaction, just before its SQL (61's SQL and
checksum are unchanged). Survivor per duplicate group, deterministically:

- a row referenced by `cleanup_owner_grants` (by generation) or `cleanup_writer_hold_releases` (by
  `hold_seq`) always survives: removing it would break that foreign key;
- otherwise, for `(workspace_id,operation_id,attempt_id)`, the newest generation (highest
  `hold_seq`, then `created_at`, then `generation`); the others are **deleted**;
- for `(workspace_id,hold_seq)`, the oldest; the others keep their row and scope but get a
  fresh, higher `hold_seq` from the column's identity sequence (**renumbered**).

A group with two or more referenced rows is reported `NOT-REPAIRABLE` and always refused.

Deleting a hold lifts that environment's writer freeze, so the repair never runs on its own.
Without `ZENITH_MIGRATE_PREFLIGHT_REPAIRS=61` the run refuses before applying 61, listing the
offending keys, and prints the reviewed repair SQL. You can then either:

- re-run with `ZENITH_MIGRATE_PREFLIGHT_REPAIRS=61` (old release drained, no teardown running):
  the repair runs inside the migration-61 transaction, and the CLI reports how many rows were
  removed or renumbered; or
- review the printed SQL (also printed by `--dry-run`) and run it yourself with `psql` as the
  schema owner, then re-run the migrator.

Either way every changed row is first copied, as JSON, to `platform.migration_preflight_archive`
(row level security on, no client role grants), created on first use. The trigger is disabled by
name on this one table only for the repair statements and re-enabled before 61 runs; a failure
rolls the whole step back, trigger state included. No `session_replication_role` or superuser is
needed.

The emitted SQL file (`supabase/migrations/0026_platform_core.sql`) does not run pre-flights. On
a database with duplicate holds, apply the reviewed repair SQL first or use the CLI.
