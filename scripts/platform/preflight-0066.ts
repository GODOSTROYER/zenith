/**
 * Read-only pre-flight for platform migration 66 (`coding_agent_jsonb_shapes`).
 *
 *     npx tsx scripts/platform/preflight-0066.ts            # human summary
 *     npx tsx scripts/platform/preflight-0066.ts --json     # machine-readable report
 *     npx tsx scripts/platform/preflight-0066.ts --url <postgres uri>
 *
 * Lists every `platform.coding_agent_runs` row migration 66 would repair (a
 * double-encoded JSON object) or refuse (malformed JSON string, non-object
 * field, missing or invalid limits/usage.spendMicroUsd), using the exact query
 * the migration itself runs (`MIGRATION_0066_PREFLIGHT_SQL`). It runs in a READ
 * ONLY transaction and never prints field values, only run ids, fields and
 * problem codes. The target is chosen exactly as `scripts/platform/migrate.ts`
 * chooses it (`platformDbConfigFromEnv`, `.env.local` read when present).
 *
 * Exit codes: 0 no refused rows, 2 refused rows found, 1 failure, 64 usage error.
 * See docs/platform/operations/GITHUB-SOURCE-MIGRATIONS.md.
 */
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import type { Sql } from "@/lib/controlplane/types";
import { openPlatformDb, platformDbConfigFromEnv } from "@/lib/controlplane/db/open";
import {
  MIGRATION_0066_BAD_ROWS_SETTING,
  MIGRATION_0066_PREFLIGHT_SQL,
  MIGRATION_0066_QUARANTINE_TABLE,
} from "@/lib/controlplane/db/migrations/0066_coding_agent_jsonb_shapes";

export type Preflight0066Problem = "double_encoded" | "malformed_json" | "not_object" | "spend_missing" | "spend_invalid";

export interface Preflight0066Finding {
  runId: string;
  workspaceId: string;
  field: "source" | "limits" | "usage" | "checkpoint" | "result";
  action: "repair" | "refuse";
  problem: Preflight0066Problem;
  detail: string;
}

export interface Preflight0066Report {
  /** false when `platform.coding_agent_runs` does not exist yet (schema < 36): nothing to check */
  applicable: boolean;
  /** migration 66 is already recorded in the ledger; its guards keep the table clean */
  alreadyApplied: boolean;
  totalRuns: number;
  /** distinct runs with at least one 'repair' finding and no 'refuse' finding */
  repairRunIds: string[];
  /** distinct runs migration 66 refuses (aborts on, or quarantines when opted in) */
  refuseRunIds: string[];
  findings: Preflight0066Finding[];
}

/** Run the pre-flight query in a read-only transaction. Writes nothing. */
export async function preflightMigration0066(db: Sql): Promise<Preflight0066Report> {
  return db.tx(async (tx) => {
    await tx.query("set transaction read only");
    const [state] = await tx.query<{ table: string | null; ledger: string | null }>(
      "select to_regclass('platform.coding_agent_runs')::text as table, to_regclass('platform.schema_migrations')::text as ledger",
    );
    if (!state?.table) return { applicable: false, alreadyApplied: false, totalRuns: 0, repairRunIds: [], refuseRunIds: [], findings: [] };
    const alreadyApplied = state.ledger
      ? (await tx.query("select 1 from platform.schema_migrations where version=66")).length > 0
      : false;
    const [{ count }] = await tx.query<{ count: string | number }>("select count(*) as count from platform.coding_agent_runs");
    const rows = await tx.query<{ run_id: string; workspace_id: string; field: Preflight0066Finding["field"]; action: Preflight0066Finding["action"]; problem: Preflight0066Problem; detail: string }>(MIGRATION_0066_PREFLIGHT_SQL);
    const findings = rows.map((r) => ({ runId: r.run_id, workspaceId: r.workspace_id, field: r.field, action: r.action, problem: r.problem, detail: r.detail }));
    const refuse = new Set(findings.filter((f) => f.action === "refuse").map((f) => f.runId));
    const repair = new Set(findings.filter((f) => f.action === "repair" && !refuse.has(f.runId)).map((f) => f.runId));
    return { applicable: true, alreadyApplied, totalRuns: Number(count), repairRunIds: [...repair].sort(), refuseRunIds: [...refuse].sort(), findings };
  });
}

export function formatPreflight0066(report: Preflight0066Report): string {
  if (!report.applicable) return "Migration 66 pre-flight: platform.coding_agent_runs does not exist yet; nothing to check.\n";
  const lines = [
    `Migration 66 pre-flight (read-only): ${report.totalRuns} coding-agent run(s) checked${report.alreadyApplied ? "; migration 66 is already applied" : ""}.`,
    `  would repair (double-encoded JSON decoded in place): ${report.repairRunIds.length} run(s)`,
    `  would refuse (cannot be repaired automatically):     ${report.refuseRunIds.length} run(s)`,
  ];
  const refused = report.findings.filter((f) => f.action === "refuse");
  if (refused.length > 0) {
    lines.push("", "Refused rows (run id | workspace | field | problem | detail):");
    for (const f of refused) lines.push(`  ${f.runId} | ${f.workspaceId} | ${f.field} | ${f.problem} | ${f.detail}`);
    lines.push(
      "",
      "Migration 66 aborts on these rows by default and changes nothing. Either repair them from authoritative evidence",
      `and re-run this check, or explicitly opt in to moving them into ${MIGRATION_0066_QUARANTINE_TABLE}:`,
      `  ALTER DATABASE <db> SET ${MIGRATION_0066_BAD_ROWS_SETTING} = 'quarantine';   -- then migrate, then:`,
      `  ALTER DATABASE <db> RESET ${MIGRATION_0066_BAD_ROWS_SETTING};`,
      "Take a backup first. See docs/platform/operations/GITHUB-SOURCE-MIGRATIONS.md.",
    );
  }
  const repaired = report.findings.filter((f) => f.action === "repair" && report.repairRunIds.includes(f.runId));
  if (repaired.length > 0) {
    lines.push("", "Repairable rows (run id | field):");
    for (const f of repaired) lines.push(`  ${f.runId} | ${f.field}`);
  }
  return `${lines.join("\n")}\n`;
}

type Output = { stdout: { write(text: string): unknown }; stderr: { write(text: string): unknown } };

export async function preflight0066Main(argv: string[], output: Output = process, open: typeof openPlatformDb = openPlatformDb): Promise<number> {
  const urlIndex = argv.indexOf("--url");
  const url = urlIndex >= 0 ? argv[urlIndex + 1] : undefined;
  const rest = argv.filter((a, i) => a !== "--url" && !(urlIndex >= 0 && i === urlIndex + 1));
  const unknown = rest.filter((a) => a !== "--json");
  if (unknown.length > 0 || (urlIndex >= 0 && (!url || url.startsWith("--")))) {
    output.stderr.write("Usage: npx tsx scripts/platform/preflight-0066.ts [--json] [--url <postgres uri>]\n");
    return 64;
  }
  const json = rest.includes("--json");
  try {
    if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");
  } catch {
    /* the real environment still applies */
  }
  const config = url ? { kind: "postgres" as const, url, dataDir: undefined } : platformDbConfigFromEnv();
  try {
    const db = await open({ kind: config.kind, url: config.url, dataDir: config.dataDir, max: 1, migrate: false });
    let report: Preflight0066Report;
    try {
      if (!json) output.stdout.write(`Platform control store: ${db.identity} (${db.kind})\n`);
      report = await preflightMigration0066(db);
    } finally {
      await db.close();
    }
    output.stdout.write(json ? `${JSON.stringify(report, null, 2)}\n` : formatPreflight0066(report));
    return report.refuseRunIds.length > 0 ? 2 : 0;
  } catch (err: unknown) {
    // Driver errors may carry the connection string: redact anything URL-shaped.
    const code = (err as { sqlstate?: string; code?: string })?.sqlstate ?? (err as { code?: string })?.code;
    const message = (err instanceof Error ? err.message : String(err)).replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<redacted-url>");
    output.stderr.write(`Migration 66 pre-flight failed${code ? ` (${String(code)})` : ""}: ${message}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  preflight0066Main(process.argv.slice(2)).then((code) => process.exit(code));
}
