import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { DOC_PATH, META, NOT_VARIABLES, documentedNames, scanJson, scanSource } from "../../scripts/ops/env-inventory.mjs";

/**
 * The env inventory (docs/ops/ENV-INVENTORY.md) must not silently rot: every
 * variable name the static scanner finds in runtime/tooling code needs its own
 * table row. When this fails, run `node scripts/ops/env-inventory.mjs --write`
 * (and annotate the new name in META in that script if a runtime process reads it).
 *
 * Intentionally undocumented — strings the scanner's dynamic-file heuristic (R4)
 * picks up that are NOT environment variables. Each is a name PREFIX passed to
 * `component([...])` in src/lib/providers/zenith/substrate.ts to group the real
 * ZENITH_MANAGED_* variables for the readiness report; no code reads them as a
 * variable. Keep this list tiny and justified.
 */
const ALLOWLIST: Record<string, string> = {
  ZENITH_MANAGED_GATEWAY: "prefix for the gateway component group in substrate.ts, not a variable",
  ZENITH_MANAGED_INGRESS: "prefix for the gateway component group in substrate.ts, not a variable",
  ZENITH_MANAGED_KUBECONFIG: "prefix for the cluster component group in substrate.ts (real var is ZENITH_MANAGED_KUBECONFIG_REF)",
  ZENITH_MANAGED_OBJECT_STORAGE: "prefix for the object-storage component group in substrate.ts, not a variable",
};

type ScannedVar = { files: string[]; processes: string[]; rules: string[]; codeDefault?: string };
const scan = scanJson() as unknown as { count: number; scannedFiles: number; vars: Record<string, ScannedVar>; dynamic: Record<string, string[]> };
const doc = fs.readFileSync(DOC_PATH, "utf8");
const rows = documentedNames(doc);

describe("env inventory", () => {
  it("finds a realistic number of variables", () => {
    expect(scan.count).toBeGreaterThan(300);
  });

  it("documents every env var name read by code (docs/ops/ENV-INVENTORY.md)", () => {
    const missing = Object.keys(scan.vars).filter((n) => !rows.has(n) && !(n in ALLOWLIST));
    expect(missing, `Undocumented env vars — run \`node scripts/ops/env-inventory.mjs --write\`:\n${missing.join("\n")}`).toEqual([]);
  });

  it("keeps the allowlist honest: each entry is still reported by the scanner and has no row", () => {
    for (const name of Object.keys(ALLOWLIST)) {
      expect(scan.vars[name], `${name} is no longer scanned; drop it from the allowlist`).toBeDefined();
      expect(rows.has(name)).toBe(false);
    }
    expect(new Set(Object.keys(ALLOWLIST))).toEqual(NOT_VARIABLES);
  });

  it("documents every hand-annotated variable, including ones added on fix/prod-infra before code reads them", () => {
    const missing = Object.keys(META).filter((n) => !rows.has(n));
    expect(missing).toEqual([]);
    for (const n of ["ZENITH_BACKUP_AGE_RECIPIENTS", "ZENITH_BACKUP_AGE_IDENTITY_FILE", "ZENITH_RESTORE_DB_URL", "ZENITH_MIGRATE_LOCK_TIMEOUT_MS", "ZENITH_DEMO_MODE"]) {
      expect(rows.has(n), n).toBe(true);
    }
  });

  it("catches the variables the audit found missing from .env.local.example", () => {
    for (const n of ["ZENITH_CONTROL_SIGNING_JWK", "ZENITH_GITHUB_APP_ID", "ZENITH_GITHUB_APP_PRIVATE_KEY_FILE", "ZENITH_TEMPORAL_ADDRESS",
      "ZENITH_TEMPORAL_API_KEY", "ZENITH_WORKER_TASK_QUEUE", "ZENITH_WORKER_SHUTDOWN_GRACE_MS", "ZENITH_PLAN_ARTIFACT_KEY", "ZENITH_TOFU_BIN"]) {
      expect(scan.vars[n], n).toBeDefined();
    }
  });

  it("attributes reads to the right process via the import graph", () => {
    expect(scan.vars.ZENITH_WORKER_MAX_CONCURRENT_ACTIVITIES.processes).toContain("worker");
    expect(scan.vars.ZENITH_WORKER_MAX_CONCURRENT_ACTIVITIES.processes).not.toContain("web");
    expect(scan.vars.ZENITH_POLICY_SHARED_SECRET.processes).toContain("web");
    expect(scan.vars.ZENITH_ALLOW_CONTRACT_MIGRATIONS.processes).toContain("migrator");
    expect(scan.vars.NEXT_PUBLIC_SUPABASE_URL.processes).toContain("build");
    expect(scan.vars.ZENITH_CONTROL_PLANE_URL.processes).toEqual(["go"]);
  });

  it("does not scan tests, docs or its own annotation tables", () => {
    for (const v of Object.values(scan.vars)) {
      for (const f of v.files) {
        expect(f.startsWith("tests/") || f.startsWith("docs/") || f === "scripts/ops/env-inventory.mjs" || /\.test\.[cm]?[jt]sx?$/.test(f), f).toBe(false);
      }
    }
  });
});

describe("scanSource read patterns", () => {
  const names = (rel: string, src: string) => [...scanSource(rel, src).names.keys()].sort();

  it("reads process.env and injected env objects", () => {
    expect(names("src/a.ts", `
      const a = process.env.ZENITH_A; const b = process.env["ZENITH_B"]; const c = env.ZENITH_C;
      const d = this.env?.ZENITH_D; const e = env().ZENITH_E; const f = deps.env["ZENITH_F"];
      function g(host: HostEnv) { return host.ZENITH_G; }
      // process.env.ZENITH_COMMENTED is only a comment
    `)).toEqual(["ZENITH_A", "ZENITH_B", "ZENITH_C", "ZENITH_D", "ZENITH_E", "ZENITH_F", "ZENITH_G"]);
  });

  it("reads names passed to env helpers and constants in dynamic-access files", () => {
    const res = scanSource("src/b.ts", `
      const NAME_ENV = "ZENITH_CONST";
      const present = (k: string) => process.env[k];
      present("ZENITH_HELPER");
      const n = intFrom(env, "ZENITH_INT", 8, 1, 10);
      const msg = "Set ZENITH_IN_A_SENTENCE please";
    `);
    expect([...res.names.keys()].sort()).toEqual(["ZENITH_CONST", "ZENITH_HELPER", "ZENITH_INT"]);
    expect(res.defaults.get("ZENITH_INT")).toBe("8");
  });

  it("reads Go getenv and shell ${VAR}", () => {
    expect(names("go/x.go", `v := os.Getenv("ZENITH_GO"); w := getenv("ZENITH_GO2")`)).toEqual(["ZENITH_GO", "ZENITH_GO2"]);
    expect(names("deploy/backup/x.sh", `DIR=\${ZENITH_BACKUP_X:-/b}; echo "$ZENITH_BACKUP_Y"`)).toEqual(["ZENITH_BACKUP_X", "ZENITH_BACKUP_Y"]);
  });
});
