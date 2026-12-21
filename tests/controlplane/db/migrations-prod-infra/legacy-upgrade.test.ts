/**
 * Finding 1 (prod-infra audit 2026-12-09): a platform database seeded below schema 30 could not be
 * upgraded — historical contract migrations had no registry entry, so the gate refused with no
 * override. The fix registers exactly the historical contract migrations that block some baseline,
 * keeping both keys (registry entry + operator confirmation), and the refusal names the exact
 * ZENITH_ALLOW_CONTRACT_MIGRATIONS list the run needs.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PLATFORM_MIGRATIONS,
  assertPlatformSchemaCurrent,
  migratePlatformDb,
  platformSchemaStatus,
} from "@/lib/controlplane/db";
import {
  CONTRACT_MIGRATION_APPROVALS,
  ContractMigrationRefusedError,
  LEGACY_UPGRADE_APPROVAL_REF,
  assertPendingMigrationsCompatible,
  contractViolations,
  isGatedContract,
  requiredContractConfirmations,
} from "@/lib/controlplane/db/compat";
import { contractGatePlan } from "@/lib/controlplane/db/migrator";
import { sha256Hex } from "@/lib/controlplane/digest";
import { ALL_VERSIONS, FRESH_LANES, ledger, upTo, withEnv } from "./_support";

const LEGACY = [4, 5, 11, 15, 28, 30];
const CURRENT = PLATFORM_MIGRATIONS.at(-1)!.version;

describe("registry covers every historical baseline", () => {
  it("no baseline 1..current leaves an unregistered contract migration pending", () => {
    for (let baseline = 1; baseline <= CURRENT; baseline++) {
      const pending = PLATFORM_MIGRATIONS.filter((m) => m.version > baseline);
      expect(contractViolations(pending, { baseline }), `baseline ${baseline}`).toEqual([]);
    }
  }, 120_000);

  it("registers exactly the legacy blockers under the legacy approval ref, bound to their exact SQL", () => {
    const legacy = CONTRACT_MIGRATION_APPROVALS.filter((a) => a.approvalRef === LEGACY_UPGRADE_APPROVAL_REF);
    expect(legacy.map((a) => a.version).sort((a, b) => a - b)).toEqual(LEGACY);
    for (const a of legacy) {
      const m = PLATFORM_MIGRATIONS.find((x) => x.version === a.version)!;
      expect(a.sqlSha256, `${a.version}`).toBe(sha256Hex(m.sql));
      expect(isGatedContract(m, a.version - 1), `${a.version} is really contract`).toBe(true);
      expect(a.rationale).toContain("ZENITH_ALLOW_CONTRACT_MIGRATIONS");
    }
    // A registry entry exists only for versions that are actually contract/unclassified.
    for (const a of CONTRACT_MIGRATION_APPROVALS) expect(isGatedContract(PLATFORM_MIGRATIONS.find((x) => x.version === a.version)!, a.version - 1), `${a.version}`).toBe(true);
  });

  it("every baseline: refused without confirmation (naming the exact list), admitted with exactly that list", () => {
    for (let baseline = 1; baseline < CURRENT; baseline++) {
      const pending = PLATFORM_MIGRATIONS.filter((m) => m.version > baseline);
      const required = requiredContractConfirmations(pending, { baseline });
      expect(() => assertPendingMigrationsCompatible(pending, { baseline, allowed: new Set(required) }), `baseline ${baseline}`).not.toThrow();
      if (required.length === 0) continue;
      let error: unknown;
      try { assertPendingMigrationsCompatible(pending, { baseline, allowed: new Set() }); } catch (e) { error = e; }
      expect(error, `baseline ${baseline}`).toBeInstanceOf(ContractMigrationRefusedError);
      expect((error as Error).message).toContain(`ZENITH_ALLOW_CONTRACT_MIGRATIONS=${required.join(",")} (the complete list`);
      expect((error as ContractMigrationRefusedError).details?.required).toEqual(required);
      // Any one missing version still refuses: the operator confirmation is per version (representative baselines).
      if ([1, 10, 15, 29, 30, 60].includes(baseline)) for (const v of required)
        expect(() => assertPendingMigrationsCompatible(pending, { baseline, allowed: new Set(required.filter((x) => x !== v)) })).toThrow(ContractMigrationRefusedError);
    }
  }, 120_000);

  it("the registry alone never admits: an approved legacy migration still needs the operator key", () => {
    const m28 = PLATFORM_MIGRATIONS.find((m) => m.version === 28)!;
    expect(() => assertPendingMigrationsCompatible([m28], { baseline: 27, allowed: new Set() })).toThrow("previous release is drained");
    expect(() => assertPendingMigrationsCompatible([{ ...m28, sql: `${m28.sql} ` }], { baseline: 27, allowed: new Set([28]) })).toThrow("SQL changed after approval");
  });

  it("does not weaken the gate for a new in-release contract migration", () => {
    const synthetic = { version: CURRENT + 1, name: "synthetic_drop", sql: "alter table platform.operations drop column summary;" };
    expect(() => assertPendingMigrationsCompatible([synthetic], { baseline: CURRENT, allowed: new Set([CURRENT + 1]) })).toThrow("no LIFE-10 approval");
  });
});

const SEEDS = [10, 15, 29, 30, 60];

describe.each(FRESH_LANES)("legacy upgrade path [$name]", (lane) => {
  // PGlite enforces the gate only on request; Postgres always does.
  const prior = process.env.ZENITH_ENFORCE_EXPAND_ONLY;
  beforeAll(() => { process.env.ZENITH_ENFORCE_EXPAND_ONLY = "1"; });
  afterAll(() => { if (prior === undefined) delete process.env.ZENITH_ENFORCE_EXPAND_ONLY; else process.env.ZENITH_ENFORCE_EXPAND_ONLY = prior; });

  it.each(SEEDS)("a database seeded at v%i is refused without confirmation, then upgrades with the printed list", async (seed) => {
    await lane.withFresh(async (open) => {
      const db = await open();
      // Seeding a fresh database is not gated (no N-1 exists).
      expect((await migratePlatformDb(db, upTo(seed), { allowContract: new Set() })).applied).toEqual(upTo(seed).map((m) => m.version));
      const seeded = await ledger(db);
      const status = await platformSchemaStatus(db);
      const plan = contractGatePlan(db.kind, status);
      expect(plan.enforced).toBe(true);
      expect(plan.baseline).toBe(seed);
      expect(plan.violations).toEqual([]);
      // 64, 66 and 67: PR #74's approved contract migrations (fix/github-connect), merged on integration/prod-2026-12-09.
      const expected = [...LEGACY, 42, 49, 51, 57, 58, 61, 64, 66, 67].filter((v) => v > seed);
      expect(plan.required).toEqual(expected);

      const error = await withEnv({ ZENITH_ALLOW_CONTRACT_MIGRATIONS: undefined }, () => migratePlatformDb(db).catch((e: unknown) => e));
      expect(error).toBeInstanceOf(ContractMigrationRefusedError);
      expect((error as Error).message).toContain(`ZENITH_ALLOW_CONTRACT_MIGRATIONS=${expected.join(",")}`);
      expect((error as Error).message).not.toContain("no LIFE-10 approval");
      expect(await ledger(db)).toEqual(seeded);

      // An incomplete list is still refused.
      const partial = await withEnv({ ZENITH_ALLOW_CONTRACT_MIGRATIONS: expected.slice(1).join(",") }, () => migratePlatformDb(db).catch((e: unknown) => e));
      expect(partial).toBeInstanceOf(ContractMigrationRefusedError);
      expect(await ledger(db)).toEqual(seeded);

      const result = await withEnv({ ZENITH_ALLOW_CONTRACT_MIGRATIONS: expected.join(",") }, () => migratePlatformDb(db));
      expect(result.applied).toEqual(ALL_VERSIONS.filter((v) => v > seed));
      await assertPlatformSchemaCurrent(db);
      expect((await platformSchemaStatus(db)).current).toBe(true);
      expect(await migratePlatformDb(db)).toEqual({ applied: [], alreadyApplied: ALL_VERSIONS });
    });
  }, 180_000);
});
