/**
 * API N-1 / N schema compatibility contract (PROD-OPS-03).
 *
 * Rule: inside one release train, a platform migration is EXPAND-ONLY. The
 * previous release (N-1) keeps running against the migrated schema while the new
 * release (N) rolls out, and a rollback to N-1 after migration must still work. So
 * a migration may add tables, nullable or defaulted columns, indexes, unvalidated
 * constraints, enum values, functions and additive grants, and nothing else.
 *
 * Anything classified `contract` or `unclassified` by the LIFE-10 classifier
 * (src/lib/release-safety/classify.ts: drops, renames, type changes, NOT NULL on
 * existing columns, validated constraints, revokes, RLS changes on existing
 * tables) is a CONTRACT migration. It is refused by `migratePlatformDb` unless
 *   (a) it is registered in `CONTRACT_MIGRATION_APPROVALS` with the sha256 of its
 *       exact SQL and a LIFE-10 approval reference (the registry is code, so the
 *       approval is reviewed like code and any SQL edit voids it), and
 *   (b) the operator names its version in ZENITH_ALLOW_CONTRACT_MIGRATIONS at apply
 *       time, which is the statement that the previous release is fully drained.
 * Neither alone is enough.
 *
 * Statements that act on a table created in the SAME migration are exempt: no N-1
 * code can have seen that table, so e.g. `alter table <new> enable row level
 * security` is safe. The classifier is conservative text analysis, not a parser; an
 * unrecognised statement is `unclassified` and therefore refused.
 *
 * Baseline: migrations up to `compatBaseline()` are already in the previous release
 * and are grandfathered; the baseline is derived (live ledger at runtime, registry
 * or ZENITH_COMPAT_BASELINE_VERSION in CI), never a constant.
 *
 * Runtime direction: a build that finds the database AHEAD of it (a newer release
 * migrated) is allowed, which is what makes N-1 run against schema N
 * (`platformSchemaStatus().ahead`); an N build against schema N-1 fails closed with
 * `schema_behind` until the operator runs the migration step first (expand, then
 * roll out). See docs/platform/operations/ROLLING-UPGRADES.md.
 */
import { classifyStatement, maxClass, splitStatements } from "@/lib/release-safety/classify";
import type { MigrationClass } from "@/lib/release-safety/types";
import { sha256Hex } from "@/lib/controlplane/digest";
import { ControlStoreError } from "./errors";
import { PLATFORM_SCHEMA_VERSION, type PlatformMigration } from "./migrations/index";

/**
 * The highest schema version the PREVIOUS release (N-1) already has. Never hard-coded:
 *  - at runtime `migratePlatformDb` uses the highest version applied in the live database
 *    (a fresh database has no N-1, so everything is grandfathered);
 *  - for static checks and CI it is ZENITH_COMPAT_BASELINE_VERSION (set to the previous
 *    release's highest version at release time), else the registry's current highest version.
 */
export function compatBaseline(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const raw = env.ZENITH_COMPAT_BASELINE_VERSION?.trim();
  if (raw === undefined || raw === "") return PLATFORM_SCHEMA_VERSION;
  if (!/^\d{1,6}$/.test(raw)) throw new ContractMigrationRefusedError("ZENITH_COMPAT_BASELINE_VERSION must be a whole migration version.", {});
  return Number(raw);
}

export interface ContractMigrationApproval {
  version: number;
  /** sha256 hex of the migration's exact `sql` text */
  sqlSha256: string;
  /** the LIFE-10 release approval (separate human approval) that authorised the contract class */
  approvalRef: string;
  /** one line: why a contract change was unavoidable and what N-1 behaviour breaks */
  rationale: string;
}

/**
 * Approval reference for the historical contract migrations (4, 5, 11, 15, 28, 30) that every
 * database at schema 30 or later already has. They were shipped before this gate existed, so a
 * platform database seeded below 30 could not be upgraded at all (no registry entry, no override).
 * Registering them keeps the two keys: the operator must still drain the old release and name
 * each version in the confirmation variable. Verified by checking the gate against every baseline
 * 1..current (tests/controlplane/db/migrations-prod-infra/legacy-upgrade.test.ts). See
 * docs/platform/operations/UPGRADING-LEGACY-DATABASES.md.
 */
export const LEGACY_UPGRADE_APPROVAL_REF = "prod-infra-2026-12-09-legacy-upgrade-path";

/**
 * Reviewed registry of approved contract migrations. Adding an entry needs the
 * LIFE-10 approval reference; it does not by itself allow the migration to run.
 */
export const CONTRACT_MIGRATION_APPROVALS: readonly ContractMigrationApproval[] = [{
  version: 57,
  sqlSha256: "55b72ecf1af8739036f17f1cd7f77b7e13f6de0e1de76773dd110af12aa8e450",
  approvalRef: "user-2026-10-08-final-integration-wave5-gaps",
  rationale: "Integration explicitly assigns the unpublished restore-evidence CHECK widening. Existing kinds remain valid; drain previous writers and explicitly admit the constraint replacement.",
}, {
  version: 58,
  sqlSha256: "afef954e9417c33a3a0dadc254253ab523c9dbc425af27da5120927e8064df9a",
  approvalRef: "user-2026-10-08-j6-native-source-custody",
  rationale: "Step 2 explicitly assigns native Kubernetes schema joins and migration 58. Existing providers and immutable custody remain valid; require drained writers and explicit operator admission.",
}, {
  version: 42,
  sqlSha256: "3dcc8f12119594941f82dd749f5471fb2578f1d5c37ec09083491aa6dc91f4b2",
  approvalRef: "user-2026-10-07-external-effect-key-bounds",
  rationale: "Explicitly authorized repair of migration 33's PostgreSQL regex bound; preserves key alphabet and 256-character limit. Drain previous writers before applying.",
}, {
  version: 49,
  sqlSha256: "2ff01c3f1ccb9c4ed33122b7cfccfcb486aba0cec508dd9e555f62396b1a6313",
  approvalRef: "user-2026-10-08-w5-assembly-managed-source-widen",
  rationale: "Assembly explicitly assigns the provider CHECK widening. Existing providers remain valid; the drop/recreate DDL still requires drained writers and operator admission.",
}, {
  version: 51,
  sqlSha256: "78d3690342ffc5f35e73f67566ccfc48087095cfec2acf191468e560a99bb16a",
  approvalRef: "user-2026-10-08-w5-assembly-isolation-family-widen",
  rationale: "Assembly explicitly assigns the isolation_apply effect-family widening. Previous effect families remain valid; drain previous writers before the drop/recreate DDL.",
}, {
  version: 4,
  sqlSha256: "1e5d84e018bd35c3638bbd23bab8e5b0e7d9b6c3173a430259480508aca6f311",
  approvalRef: LEGACY_UPGRADE_APPROVAL_REF,
  rationale: "Historical migration every current database already has; registered only so a legacy database below it can be upgraded. approval_rounds: drops the (operation, approver) approvals unique constraint in favour of a per-round index; N-1 upserts keyed on the old constraint break. Drain the old release and name the version in ZENITH_ALLOW_CONTRACT_MIGRATIONS.",
}, {
  version: 5,
  sqlSha256: "e8349e5ddf50a5396304850bd84bbffe81be1f4b0b7189677c1c1ad36ad4a387",
  approvalRef: LEGACY_UPGRADE_APPROVAL_REF,
  rationale: "Historical migration every current database already has; registered only so a legacy database below it can be upgraded. read_jobs: drops NOT NULL on runner_jobs.operation_id and adds read-job CHECKs in an anonymous block; N-1 readers assume operation_id is always set. Drain the old release and name the version in ZENITH_ALLOW_CONTRACT_MIGRATIONS.",
}, {
  version: 11,
  sqlSha256: "f6c9d90f69447e430ad9ef2b8368b137b26cadcd05776d689959c99da9e0430b",
  approvalRef: LEGACY_UPGRADE_APPROVAL_REF,
  rationale: "Historical migration every current database already has; registered only so a legacy database below it can be upgraded. agent_effect_receipts: drops and recreates assignment-immutability triggers on runner_jobs and machine_requests and runs a privilege block. Drain the old release and name the version in ZENITH_ALLOW_CONTRACT_MIGRATIONS.",
}, {
  version: 15,
  sqlSha256: "1630821507e71c2ec68d0918bd82b0333aabb4f4211654927cc07d7eb4a6c123",
  approvalRef: LEGACY_UPGRADE_APPROVAL_REF,
  rationale: "Historical migration every current database already has; registered only so a legacy database below it can be upgraded. cleanup_writer_barriers: drops/recreates triggers, installs cleanup-writer triggers on existing writer tables and revokes then re-grants service_role privileges. Drain the old release and name the version in ZENITH_ALLOW_CONTRACT_MIGRATIONS.",
}, {
  version: 28,
  sqlSha256: "53fc08fb199fb67385b19a5bc251ca178c55026f50cb2c4a3db21ce44a5880b8",
  approvalRef: LEGACY_UPGRADE_APPROVAL_REF,
  rationale: "Historical migration every current database already has; registered only so a legacy database below it can be upgraded. incident_stability_hardening: enables row level security and revokes then re-grants privileges on four existing incident tables. Drain the old release and name the version in ZENITH_ALLOW_CONTRACT_MIGRATIONS.",
}, {
  version: 30,
  sqlSha256: "56ac37869bc4d4d64e03d0fff6eb063293961c9d56a3d3a6c2537aa27edaa178",
  approvalRef: LEGACY_UPGRADE_APPROVAL_REF,
  rationale: "Historical migration every current database already has; registered only so a legacy database below it can be upgraded. durable_intent_authority: drops and recreates the operation_authority_sync trigger on platform.operations and runs a privilege block. Drain the old release and name the version in ZENITH_ALLOW_CONTRACT_MIGRATIONS.",
}, {
  version: 61,
  sqlSha256: "2b53e22219cf351ba8d2bbeb3e7de031e113526e91f3bf68629f13c373c9ba25",
  approvalRef: "user-2026-10-26-teardown-wp5-hold-generations",
  rationale: "Owner decision 1 of 2026-10-26 (hold generations). The holds key moves to (workspace_id,hold_seq) so one environment can hold several generations; an N-1 writer that inserts a second hold for a scope fails. Drain previous writers before applying.",
}, {
  version: 64,
  sqlSha256: "b0707a6ac9a251f7515ab0f5f36bd057410ab7f8b66eaf5003a9024048fd8a39",
  approvalRef: "user-2026-11-03-fix-verification-findings",
  rationale: "The authorized verification repair gates the already published repository-grant primary-key replacement: previous ON CONFLICT(workspace_id) writers break. Drain previous writers and explicitly admit version 64; its historical SQL remains unchanged.",
}, {
  version: 66,
  sqlSha256: "d2b942472bd3727aa9c0220e8fe29c6b56aab22ff6e4c65dbb151ba220ff244e",
  approvalRef: "user-2026-11-03-fix-verification-findings",
  rationale: "The authorized repair preserves valid legacy coding-agent JSON and rejects unknown budget data. Validated JSONB/spend guards reject the previous double-encoding writers, which must be drained before explicit admission. Unrepairable rows abort with a pre-flight report unless the operator explicitly opts in to quarantine (zenith.migration_0066_bad_rows); see GITHUB-SOURCE-MIGRATIONS.md.",
}, {
  version: 67,
  sqlSha256: "780ab138a5fb8aa53885e785d391ecbe39b9ce4b3667a6756cc7f2a8507267eb",
  approvalRef: "user-2026-11-03-fix-verification-findings",
  rationale: "The authorized repository-name reuse repair retains stable grant history and changes unique-name authority to the current row. Previous name-based writers do not understand that distinction; drain them and explicitly admit the index/constraint replacement.",
}];

/** Exact reviewed Wave 5 blocks only: role grants/revokes on newly created tables.
 * No SQL-text heuristic can admit an edited block or an existing-table mutation.
 * The remaining statements still go through the normal compatibility classifier.
 */
const LOCAL_GRANT_BLOCK_SQL: Readonly<Record<number, string>> = {
  // 69: only the new service-only witness function/table receive explicit ACLs.
  69: "31db918d37390b7a8b5cd09121c22cbe171d12c93cbcac81e3a3a169119b4493",
  44: "027e9fdbaced8902ee63d9c551ecfb812bd1fd7d96ea0356497200bac336d0d2",
  45: "1494c27a7ce8bdb8ca49b9c78cdf68e8e4bb7d3879e92f9e0a25a90bd55c5bf6",
  46: "b60c5b5fd4ae95b2e7e3b14d503d0def9904561fceb73f8432c9984717ef4daf",
  47: "6be0f7bd6711cc5a37507541488bb09305d181823398929ed29e3aa9c8295909",
  48: "44d625c45bf2e665cd424e96394d739a3d9733ce4a37a8812ff0fbedccae4fba",
  50: "84fd09e1866b387eb422173d38da18dd97aa7f5b967da8eb02f452a38ea99804",
  52: "0236a9a6624adff33cce485ef54e4954cec5d629bfbb2fe4a0ccab5a51f5c45f",
  54: "cbb2c080c4e5e5c3f09b4d999571d7bec54e121cb1f85b43fac407563ed189de",
  55: "b6e75e8ca5e06d8147f7b34086008551858f2bdf642cfc97f493d6ac9b902192",
  56: "aad9739d5412fe15b5ecd065a80dd205e74818287861c8484c68de578ecef3b0",
};

export interface MigrationCompatAssessment {
  version: number;
  name: string;
  /** worst class over the statements that touch pre-existing objects */
  class: MigrationClass;
  findings: string[];
  /** statements exempted because they act on a table created in the same migration */
  localStatements: number;
  baseline: boolean;
}

const IDENT = String.raw`("?[a-z_][a-z0-9_$]*"?(?:\."?[a-z_][a-z0-9_$]*"?)?)`;
const norm = (s: string): string => s.replace(/"/g, "").replace(/^public\./, "");

function createdTable(stmt: string): string | undefined {
  const m = new RegExp(String.raw`^create (?:unlogged |temp |temporary )?table (?:if not exists )?${IDENT}`, "i").exec(stmt.replace(/\s+/g, " ").trim());
  return m ? norm(m[1]!.toLowerCase()) : undefined;
}

/** The table a statement acts on, when it can be named without parsing the whole statement. */
function targetTable(stmt: string): string | undefined {
  const s = stmt.replace(/\s+/g, " ").trim().toLowerCase();
  const patterns = [
    new RegExp(String.raw`^alter table (?:if exists )?(?:only )?${IDENT}`),
    new RegExp(String.raw`^create (?:unique )?index (?:concurrently )?(?:if not exists )?(?:${IDENT} )?on (?:only )?${IDENT}`),
    new RegExp(String.raw`^(?:create (?:or replace )?(?:constraint )?trigger|create policy|drop trigger(?: if exists)?|drop policy(?: if exists)?) ${IDENT}(?: [^;]*?)? on ${IDENT}`),
    new RegExp(String.raw`^(?:insert into|update|delete from) ${IDENT}`),
    new RegExp(String.raw`^(?:grant|revoke) [^;]*? on (?:table )?${IDENT}`),
    new RegExp(String.raw`^comment on (?:table|column) ${IDENT}`),
  ];
  for (const p of patterns) {
    const m = p.exec(s);
    if (!m) continue;
    const name = m[m.length - 1];
    if (name) return norm(name);
  }
  return undefined;
}

/** Classify one platform migration for N-1 compatibility. Pure. */
export function assessPlatformMigration(migration: PlatformMigration, baseline: number = compatBaseline()): MigrationCompatAssessment {
  const statements = splitStatements(migration.sql);
  // Existing-table key/constraint replacements and validated guards inside an
  // anonymous block must never inherit the generic data-block classification.
  // Version-specific classification remains conservative even if a name changes;
  // admission still requires the reviewed exact SQL digest below.
  const contractBlock = [49, 58, 64, 66, 67].includes(migration.version);
  const created = new Set<string>();
  for (const stmt of statements) {
    const t = createdTable(stmt);
    if (t) created.add(t);
  }
  let cls: MigrationClass = contractBlock ? "contract" : "none";
  let local = 0;
  const findings = new Set<string>();
  if (contractBlock) findings.add("contract: reviewed existing-table key, index or validated constraint change inside an anonymous block");
  for (const stmt of statements) {
    const target = targetTable(stmt);
    if (target && created.has(target)) { local += 1; continue; }
    if (/^do\s+\$/i.test(stmt.trim()) && LOCAL_GRANT_BLOCK_SQL[migration.version]) {
      if (LOCAL_GRANT_BLOCK_SQL[migration.version] === sha256Hex(migration.sql)) {
        local += 1;
        continue;
      }
      cls = maxClass(cls, "unclassified");
      findings.add("unclassified: reviewed new-table privilege block SQL changed");
      continue;
    }
    const r = classifyStatement(stmt);
    cls = maxClass(cls, r.class);
    if (r.class !== "none" && r.class !== "expand") findings.add(r.finding);
  }
  return { version: migration.version, name: migration.name, class: cls, findings: [...findings], localStatements: local, baseline: migration.version <= baseline };
}

const sqlSha256 = (migration: PlatformMigration): string => sha256Hex(migration.sql);

/** A migration that may not run: contract-class, past the baseline, and not (validly) approved. */
export interface ContractViolation {
  version: number;
  name: string;
  class: MigrationClass;
  findings: string[];
  reason: "not_registered" | "sql_changed_since_approval";
}

/**
 * Every non-baseline migration in `migrations` that is contract/unclassified and not
 * covered by a registry entry whose SQL hash still matches.
 */
export function contractViolations(
  migrations: readonly PlatformMigration[],
  opts: { baseline?: number; approvals?: readonly ContractMigrationApproval[] } = {}
): ContractViolation[] {
  const approvals = opts.approvals ?? CONTRACT_MIGRATION_APPROVALS;
  const out: ContractViolation[] = [];
  for (const migration of migrations) {
    const a = assessPlatformMigration(migration, opts.baseline);
    if (a.baseline || (a.class !== "contract" && a.class !== "unclassified")) continue;
    const approval = approvals.find((x) => x.version === migration.version);
    if (!approval) out.push({ version: a.version, name: a.name, class: a.class, findings: a.findings, reason: "not_registered" });
    else if (approval.sqlSha256 !== sqlSha256(migration)) out.push({ version: a.version, name: a.name, class: a.class, findings: a.findings, reason: "sql_changed_since_approval" });
  }
  return out;
}

export class ContractMigrationRefusedError extends ControlStoreError {
  constructor(message: string, details: Record<string, unknown>) {
    super("invalid_state", message, details);
    this.name = "ContractMigrationRefusedError";
  }
}

export function parseAllowedContractVersions(raw: string | undefined): Set<number> {
  const out = new Set<number>();
  for (const part of (raw ?? "").split(",").map((p) => p.trim()).filter(Boolean)) {
    if (!/^\d{1,6}$/.test(part)) throw new ContractMigrationRefusedError("ZENITH_ALLOW_CONTRACT_MIGRATIONS must be a comma-separated list of migration versions.", {});
    out.add(Number(part));
  }
  return out;
}

/** A pending migration's gate status: contract/unclassified past the baseline. */
export function isGatedContract(migration: PlatformMigration, baseline?: number): boolean {
  const a = assessPlatformMigration(migration, baseline);
  return !a.baseline && (a.class === "contract" || a.class === "unclassified");
}

/**
 * The exact operator confirmation list a run of `pending` needs: every gated migration that has a
 * registry entry (valid or not — an invalid one is refused anyway and reported separately), sorted.
 * The value to set is `ZENITH_ALLOW_CONTRACT_MIGRATIONS=<list.join(",")>`.
 */
export function requiredContractConfirmations(
  pending: readonly PlatformMigration[],
  opts: { baseline?: number; approvals?: readonly ContractMigrationApproval[] } = {}
): number[] {
  const approvals = opts.approvals ?? CONTRACT_MIGRATION_APPROVALS;
  return pending
    .filter((m) => isGatedContract(m, opts.baseline) && approvals.some((x) => x.version === m.version))
    .map((m) => m.version)
    .sort((a, b) => a - b);
}

/**
 * Called by `migratePlatformDb` with the migrations it is about to apply. Throws, before
 * anything is applied, when a pending migration breaks the N-1 contract without both the
 * registered approval and the operator confirmation.
 */
export function assertPendingMigrationsCompatible(
  pending: readonly PlatformMigration[],
  opts: { baseline?: number; approvals?: readonly ContractMigrationApproval[]; allowed?: ReadonlySet<number> } = {}
): void {
  const allowed = opts.allowed ?? parseAllowedContractVersions(process.env.ZENITH_ALLOW_CONTRACT_MIGRATIONS);
  const approvals = opts.approvals ?? CONTRACT_MIGRATION_APPROVALS;
  const bad = contractViolations(pending, { baseline: opts.baseline, approvals });
  const unconfirmed = pending
    .filter((m) => {
      const a = assessPlatformMigration(m, opts.baseline);
      return !a.baseline && (a.class === "contract" || a.class === "unclassified") && approvals.some((x) => x.version === m.version) && !allowed.has(m.version);
    })
    .map((m) => m.version);
  if (bad.length === 0 && unconfirmed.length === 0) return;
  const required = requiredContractConfirmations(pending, { baseline: opts.baseline, approvals });
  const parts = [
    ...bad.map((b) => `migration ${b.version} ("${b.name}") is ${b.class}: ${b.reason === "not_registered" ? "no LIFE-10 approval is registered for it" : "its SQL changed after approval"} (${b.findings.join("; ") || "no detail"})`),
    ...unconfirmed.map((v) => `migration ${v} ("${pending.find(m => m.version === v)!.name}") is an approved contract migration; confirm the previous release is drained by naming it in ZENITH_ALLOW_CONTRACT_MIGRATIONS`),
  ];
  const fix = bad.length > 0
    ? "A migration without a valid registered approval cannot be admitted by any operator setting."
    : `To apply, stop every writer of the previous release (drain), take a backup, then re-run with ZENITH_ALLOW_CONTRACT_MIGRATIONS=${required.join(",")} (the complete list this run needs; see docs/platform/operations/UPGRADING-LEGACY-DATABASES.md).`;
  throw new ContractMigrationRefusedError(
    `Refusing to apply: ${parts.join(". ")}. Within a release a migration must be expand-only so the previous release keeps working and rollback stays possible. ${fix} Nothing was applied.`,
    { versions: [...bad.map((b) => b.version), ...unconfirmed], required }
  );
}
