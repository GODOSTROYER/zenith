#!/usr/bin/env node
/**
 * Environment-variable inventory scanner (PROD-INFRA, fix/prod-infra).
 *
 *   node scripts/ops/env-inventory.mjs            summary on stdout
 *   node scripts/ops/env-inventory.mjs --json     full scan as JSON
 *   node scripts/ops/env-inventory.mjs --write    regenerate docs/ops/ENV-INVENTORY.md
 *   node scripts/ops/env-inventory.mjs --check    exit 1 if the doc is missing a scanned name
 *
 * It is a STATIC scan (no code is imported or executed). What counts as a read:
 *
 *  R1  process.env.NAME, process.env?.NAME, process.env["NAME"]
 *  R2  <obj>.NAME / <obj>?.NAME / <obj>["NAME"] where <obj> is an identifier (or
 *      call, e.g. `env()`) whose name ends in env/Env/ENV — the repo's injected
 *      `env: NodeJS.ProcessEnv` parameters, `this.env`, `deps.env`, `input.env`,
 *      and the validated `env()` view in src/lib/env.ts. (Cloudflare Worker
 *      bindings in workers/*-worker.ts are read the same way, so they are
 *      included and attributed to the edge-worker process.)
 *  R3  helper(env, "NAME", …): any call whose first argument is an *env object
 *      and whose second is a NAME literal (intFrom/bounded/whole/…).
 *  R4  dynamic-access files: a file that reads env with a COMPUTED key
 *      (`process.env[key]`, `env[name]`, `this.env[name]`) delegates the name to
 *      a helper (`present("X")`, `raw("X")`, `value("X")`, `need("X")`, …), a
 *      constant (`CRON_SECRET_ENV = "CRON_SECRET"`) or a key list (`RAW_KEYS`,
 *      `ENV_KEYS`). In such files every whole string literal that IS an env name
 *      with a known prefix (ENV_PREFIXES below) counts as a read. This is a
 *      heuristic: it can over-report a name that a dynamic-access file only
 *      mentions, which is the safe direction for an inventory.
 *  R5  Go (go/**): os.Getenv("NAME"), os.LookupEnv("NAME"), getenv("NAME").
 *  R6  Dockerfiles: `process.env.NAME` inside HEALTHCHECK one-liners (docker/*).
 *
 * Template-literal names (a per-provider name built as a template literal, e.g. the live-cloud gate family) cannot be resolved statically;
 * they are reported as `dynamic` patterns and listed in the doc as families.
 *
 * Process attribution ("Read by") is an IMPORT GRAPH walk from entrypoints:
 *   web       Next.js server: src/app/**, src/middleware.ts, src/instrumentation*.ts, next.config.ts
 *   worker    execution worker: workers/execution/entrypoint.ts + worker.ts (docker/worker.Dockerfile
 *             bundles entrypoint.ts → dist/execution/worker.cjs, which lazy-imports ./worker)
 *   migrator  scripts/platform/migrate.ts (deploy/k8s/platform-migrate-job.yaml)
 *   cli       src/cli/bin.ts (`npm run cli`, the zenith CLI)
 *   edge      workers/broker-worker.ts, workers/gateway-worker.ts (Cloudflare Workers; bindings)
 *   scripts   any other file under scripts/** (operator/CI/acceptance tooling)
 *   go        go/** binaries (zenith-runner, zenithd) — a separate process on customer hosts
 *   deploy    deploy/**: self-hosted gateway, plugin sandbox, acceptance harnesses
 *   build     NEXT_PUBLIC_* — inlined into the browser bundle by `next build`
 * Static `import … from`, `export … from`, `import("…")` and `require("…")` with
 * relative or `@/` specifiers are followed; bare package specifiers are not.
 * A file reached from no entrypoint is attributed by directory (src/lib → "lib
 * (unreached)"), which the doc shows as-is rather than guessing.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const DOC_PATH = path.join(ROOT, "docs", "ops", "ENV-INVENTORY.md");

/** Directories / files scanned. tests/, docs/, fixtures and *.test.* are excluded. */
export const SCAN_ROOTS = ["src", "workers", "scripts", "deploy", "policy", "go", "docker", "next.config.ts", "Dockerfile"];
const SELF = path.posix.join("scripts", "ops", "env-inventory.mjs");
const CODE_EXT = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".mjs", ".cjs"]);
const SKIP_DIR = new Set(["node_modules", ".next", "dist", "fixtures", "__tests__", "testdata", ".terraform"]);
const isTestFile = (rel) => /\.(test|spec|live\.test)\.[cm]?[jt]sx?$/.test(rel) || /_test\.go$/.test(rel);

/** Prefixes R4 accepts. Everything here is an operator-, platform- or CI-provided variable family. */
export const ENV_PREFIXES = [
  "ZENITH_", "NEXT_PUBLIC_", "SUPABASE_", "AWS_", "GITHUB_", "RUNNER_", "VERCEL_", "E2B_", "ANTHROPIC_",
  "CRON_", "STRIPE_", "OTEL_", "TEMPORAL_", "AZURE_", "ARM_", "GOOGLE_", "GCP_", "CLOUDSDK_", "OCI_",
  "CLOUDFLARE_", "DOCKER_", "KUBE", "NODE_", "DATABASE_", "POSTGRES_", "PG", "HOSTED_", "TF_", "SENTRY_",
];
const NAME = "[A-Z][A-Z0-9_]*[A-Z0-9]";
const NAME_RE = new RegExp(`^${NAME}$`);
const hasPrefix = (n) => ENV_PREFIXES.some((p) => n.startsWith(p)) && n.includes("_");

/**
 * Files where R4 (string literals in dynamic-access files) is switched off because
 * the literals are names the file WRITES into a child-process environment, not
 * names it reads. Direct reads (R1-R3) in them still count.
 */
export const LITERAL_SCAN_EXCLUDE = new Set([
  "src/lib/tofu/env.ts", // builds the OpenTofu child env from an allowlist (ARM_*, TF_*, GOOGLE_*, OCI_*); ADR-0005
]);

/* ------------------------------ file walking ------------------------------ */

function walk(rel, out) {
  const abs = path.join(ROOT, rel);
  let st;
  try { st = fs.statSync(abs); } catch { return; }
  if (st.isDirectory()) {
    for (const e of fs.readdirSync(abs)) {
      if (SKIP_DIR.has(e) || e.startsWith(".")) continue;
      walk(path.posix.join(rel, e), out);
    }
    return;
  }
  if (rel === SELF || isTestFile(rel)) return;
  const ext = path.extname(rel);
  const base = path.basename(rel);
  if (CODE_EXT.has(ext) || ext === ".go" || ext === ".sh" || /Dockerfile$/.test(base)) out.push(rel);
}

export function listFiles() {
  const out = [];
  for (const r of SCAN_ROOTS) walk(r, out);
  return out.sort();
}

/* --------------------------- comment stripping ---------------------------- */

/** Remove // and /* *\/ comments, keeping strings, templates and (heuristically) regex literals. */
export function stripComments(src) {
  let out = "";
  let i = 0;
  const n = src.length;
  let prevSig = ""; // last significant (non-space) char emitted, for regex detection
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === "/" && d === "/") { while (i < n && src[i] !== "\n") i++; continue; }
    if (c === "/" && d === "*") { const e = src.indexOf("*/", i + 2); i = e < 0 ? n : e + 2; out += " "; continue; }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < n && src[j] !== c) { if (src[j] === "\\") j++; else if (c !== "`" && src[j] === "\n") break; j++; }
      out += src.slice(i, j + 1); i = j + 1; prevSig = c; continue;
    }
    if (c === "/" && (prevSig === "" || "(,=:[!&|?{};+-*%<>~^".includes(prevSig))) {
      let j = i + 1, cls = false;
      while (j < n && src[j] !== "\n") {
        if (src[j] === "\\") { j += 2; continue; }
        if (src[j] === "[") cls = true; else if (src[j] === "]") cls = false;
        else if (src[j] === "/" && !cls) break;
        j++;
      }
      if (src[j] === "/") { out += src.slice(i, j + 1); i = j + 1; prevSig = "/"; continue; }
    }
    out += c;
    if (!/\s/.test(c)) prevSig = c;
    i++;
  }
  return out;
}

/* -------------------------------- extraction ------------------------------- */

const ENV_OBJ = String.raw`(?:\bprocess\.env|\b(?:[A-Za-z_$][\w$]*)?(?:env|Env|ENV)(?:\(\))?)`;
const RX = {
  dot: new RegExp(`${ENV_OBJ}\\??\\.(${NAME})\\b`, "g"),
  bracket: new RegExp(`${ENV_OBJ}\\??\\.?\\[\\s*(['"\`])(${NAME})\\1\\s*\\]`, "g"),
  helperEnvArg: new RegExp(`\\b[A-Za-z_$][\\w$]*\\(\\s*(?:this\\.|deps\\.|input\\.)?[A-Za-z_$]*(?:env|Env)\\s*,\\s*(['"\`])(${NAME})\\1(?:\\s*,\\s*([0-9][0-9_.]*)\\b)?`, "g"),
  shell: /\$\{?((?:ZENITH|SUPABASE|NEXT_PUBLIC|CRON)_[A-Z0-9_]*[A-Z0-9])\b/g,
  dynamic: /(?:\bprocess\.env|\b(?:[A-Za-z_$][\w$]*)?(?:env|Env|ENV))\??\.?\[\s*(?!['"`])[A-Za-z_$(][^\]]*\]/,
  literal: new RegExp(`(['"])(${NAME})\\1`, "g"),
  objectKey: new RegExp(`(?:^|[\\s{,(])(${NAME})\\??\\s*:`, "gm"),
  template: new RegExp(`${ENV_OBJ}\\??\\.?\\[\\s*\`([A-Z][A-Z0-9_]*\\$\\{[^\`]*)\``, "g"),
  go: new RegExp(`\\b(?:os\\.Getenv|os\\.LookupEnv|getenv|Getenv|lookupEnv)\\(\\s*"(${NAME})"`, "g"),
  goConst: new RegExp(`"(${NAME})"`, "g"),
};

const ENV_TYPE = String.raw`(?:Readonly<\s*)?(?:NodeJS\.ProcessEnv|ProcessEnv|HostEnv|ZenithEnv|Env|Record<\s*string\s*,\s*string\s*\|\s*undefined\s*>)`;
const ENV_IDENT_RES = [
  new RegExp(String.raw`\b([A-Za-z_$][\w$]*)\??\s*(?::[^=;{}()]*)?=\s*process\.env\b(?!\s*[.[])`, "g"),
  new RegExp(String.raw`\b([A-Za-z_$][\w$]*)\??\s*:\s*${ENV_TYPE}(?![\w<])`, "g"),
];
/** Identifiers in a file that hold an environment object (other than names ending in env, which R2 covers). */
export function envIdentifiers(src) {
  const ids = new Set();
  for (const re of ENV_IDENT_RES) for (const m of src.matchAll(re)) if (!/(?:env|Env|ENV)$/.test(m[1]) && m[1] !== "process") ids.add(m[1]);
  return ids;
}

/** Names a single file reads. Returns { names: Map<name, Set<rule>>, dynamic: string[], defaults: Map<name, string> }. */
export function scanSource(rel, text) {
  const names = new Map();
  const add = (n, rule) => {
    if (!NAME_RE.test(n)) return;
    const s = names.get(n) ?? new Set();
    s.add(rule);
    names.set(n, s);
  };
  const dynamic = [];
  const defaults = new Map();
  if (rel.endsWith(".sh")) {
    for (const m of text.matchAll(RX.shell)) add(m[1], "shell");
    return { names, dynamic, defaults };
  }
  if (rel.endsWith(".go")) {
    for (const m of text.matchAll(RX.go)) add(m[1], "go");
    // Go files that read env through a variable: count prefixed string constants.
    if (/os\.(?:Getenv|LookupEnv)\(\s*[a-zA-Z_]/.test(text)) {
      for (const m of text.matchAll(RX.goConst)) if (hasPrefix(m[1])) add(m[1], "go-dynamic");
    }
    return { names, dynamic, defaults };
  }
  const src = /Dockerfile$/.test(rel) ? text : stripComments(text);
  for (const m of src.matchAll(RX.dot)) add(m[1], "dot");
  // R2b: identifiers bound to an environment object by type or default (`host: HostEnv`, `e = process.env`).
  for (const id of envIdentifiers(src)) {
    const esc = id.replace(/\$/g, "\\$");
    for (const m of src.matchAll(new RegExp(`(?<![\\w$.])${esc}\\??\\.(${NAME})\\b`, "g"))) add(m[1], "typed-env");
    for (const m of src.matchAll(new RegExp(`(?<![\\w$.])${esc}\\??\\.?\\[\\s*(['"\`])(${NAME})\\1\\s*\\]`, "g"))) add(m[2], "typed-env");
  }
  for (const m of src.matchAll(RX.bracket)) add(m[2], "bracket");
  for (const m of src.matchAll(RX.helperEnvArg)) {
    add(m[2], "helper");
    if (m[3] !== undefined) defaults.set(m[2], m[3].replace(/_/g, ""));
  }
  for (const m of src.matchAll(RX.template)) dynamic.push(m[1].replace(/\$\{[^}]*\}/g, "<X>"));
  if (RX.dynamic.test(src) && !LITERAL_SCAN_EXCLUDE.has(rel)) {
    for (const m of src.matchAll(RX.literal)) if (hasPrefix(m[2])) add(m[2], "dynamic-file");
    // zod schemas / typed records keyed by the variable name (src/lib/hosted/config.ts: `Schema.shape`).
    for (const m of src.matchAll(RX.objectKey)) if (hasPrefix(m[1])) add(m[1], "dynamic-file");
  }
  return { names, dynamic, defaults };
}

/* ------------------------------ import graph ------------------------------ */

const IMPORT_RE = /(?:\bimport\s+(?:type\s+)?(?:[\w*{}\s,$]+\s+from\s+)?|\bexport\s+(?:type\s+)?[\w*{}\s,$]+\s+from\s+|\bimport\s*\(\s*|\brequire\s*\(\s*)(['"])([^'"]+)\1/g;

function resolveImport(fromRel, spec, fileSet) {
  let base;
  if (spec.startsWith("@/")) base = path.posix.join("src", spec.slice(2));
  else if (spec.startsWith(".")) base = path.posix.join(path.posix.dirname(fromRel), spec);
  else return undefined;
  base = path.posix.normalize(base);
  const stripped = base.replace(/\.(m?js|cjs)$/, "");
  const cands = [base, `${stripped}.ts`, `${stripped}.tsx`, `${stripped}.mts`, `${stripped}.mjs`, `${stripped}.js`, `${stripped}.cjs`,
    path.posix.join(base, "index.ts"), path.posix.join(base, "index.tsx"), path.posix.join(base, "index.mjs"), path.posix.join(base, "index.js")];
  return cands.find((c) => fileSet.has(c));
}

/** Entrypoints per process. Globs are evaluated against the scanned file list. */
export const PROCESSES = [
  { id: "web", label: "web/API (Next.js server)", entry: (f) => /^src\/app\//.test(f) || /^src\/(middleware|instrumentation[\w.-]*)\.tsx?$/.test(f) || f === "next.config.ts" },
  { id: "worker", label: "execution worker", entry: (f) => f === "workers/execution/entrypoint.ts" || f === "workers/execution/worker.ts" },
  { id: "migrator", label: "platform migrator", entry: (f) => f === "scripts/platform/migrate.ts" },
  { id: "cli", label: "zenith CLI", entry: (f) => f === "src/cli/bin.ts" },
  { id: "edge", label: "Cloudflare edge workers", entry: (f) => /^workers\/[^/]+-worker\.ts$/.test(f) },
  { id: "backup", label: "backup/restore job", entry: (f) => /^deploy\/backup\//.test(f) },
];

function buildGraph(files, sources) {
  const fileSet = new Set(files);
  const edges = new Map();
  for (const f of files) {
    if (!CODE_EXT.has(path.extname(f))) continue;
    const deps = new Set();
    for (const m of sources.get(f).matchAll(IMPORT_RE)) {
      const r = resolveImport(f, m[2], fileSet);
      if (r) deps.add(r);
    }
    edges.set(f, deps);
  }
  return edges;
}

function reach(edges, starts) {
  const seen = new Set(starts);
  const stack = [...starts];
  while (stack.length) {
    const f = stack.pop();
    for (const d of edges.get(f) ?? []) if (!seen.has(d)) { seen.add(d); stack.push(d); }
  }
  return seen;
}

function fallbackProcess(f) {
  if (f.startsWith("deploy/backup/")) return "backup";
  if (f.startsWith("scripts/") || (f.endsWith(".sh") && f.startsWith("go/"))) return "scripts";
  if (f.startsWith("go/")) return "go";
  if (f.startsWith("deploy/") || f.startsWith("docker/") || f === "Dockerfile" || f.startsWith("policy/")) return "deploy";
  if (f.startsWith("src/cli/")) return "cli";
  if (f.startsWith("workers/")) return "worker";
  return "lib (unreached)";
}

/* --------------------------------- scan ----------------------------------- */

export function scan() {
  const files = listFiles();
  const sources = new Map(files.map((f) => [f, fs.readFileSync(path.join(ROOT, f), "utf8")]));
  const edges = buildGraph(files, sources);
  const reachable = PROCESSES.map((p) => ({ id: p.id, set: reach(edges, files.filter(p.entry)) }));
  const defaults = new Map();
  const procsOf = (f) => {
    const ids = reachable.filter((r) => r.set.has(f)).map((r) => r.id);
    if (f.startsWith("scripts/") && !ids.includes("scripts")) ids.push("scripts");
    if (!ids.length) ids.push(fallbackProcess(f));
    return ids;
  };
  /** name -> { files: Set, processes: Set, rules: Set } */
  const vars = new Map();
  const dynamic = new Map();
  for (const f of files) {
    const { names, dynamic: dyn, defaults: defs } = scanSource(f, sources.get(f));
    for (const [n, d] of defs) defaults.set(n, d);
    if (!names.size && !dyn.length) continue;
    const procs = procsOf(f);
    for (const [n, rules] of names) {
      const v = vars.get(n) ?? { files: new Set(), processes: new Set(), rules: new Set() };
      v.files.add(f);
      for (const p of procs) v.processes.add(p);
      if (n.startsWith("NEXT_PUBLIC_")) v.processes.add("build");
      for (const r of rules) v.rules.add(r);
      vars.set(n, v);
    }
    for (const d of dyn) {
      const s = dynamic.get(d) ?? new Set();
      s.add(f);
      dynamic.set(d, s);
    }
  }
  return { files: files.length, vars, dynamic, defaults };
}

/** Plain-object form, sorted, for --json and the test. */
export function scanJson() {
  const { files, vars, dynamic, defaults } = scan();
  const out = {};
  for (const n of [...vars.keys()].sort()) {
    const v = vars.get(n);
    out[n] = { files: [...v.files].sort(), processes: [...v.processes].sort(), rules: [...v.rules].sort(),
      ...(defaults.has(n) ? { codeDefault: defaults.get(n) } : {}) };
  }
  const dyn = {};
  for (const d of [...dynamic.keys()].sort()) dyn[d] = [...dynamic.get(d)].sort();
  return { scannedFiles: files, count: Object.keys(out).length, vars: out, dynamic: dyn };
}

/** Names that have their own table row in the doc: a line starting with | `NAME`. */
export function documentedNames(doc = fs.existsSync(DOC_PATH) ? fs.readFileSync(DOC_PATH, "utf8") : "") {
  const s = new Set();
  for (const m of doc.matchAll(new RegExp(`^\\|\\s*\`(${NAME})\`[^|]*\\|`, "gm"))) s.add(m[1]);
  return s;
}

/* ------------------------------ annotations ------------------------------- */
/*
 * Hand-reviewed facts per variable: [required, default, secret, purpose, area?].
 * Anything not listed here is still rendered (the scan is the source of truth
 * for WHICH names exist); its Required cell then says "no†" (not individually
 * reviewed) or "n/a" (tooling only), and Secret is guessed from the name and
 * marked "?".
 *
 * Required vocabulary: "yes" (every production deployment that runs the
 * reading process), "yes (platform)" (self-hosted / k8s control-plane install:
 * docs/platform/operations/DEPLOYING.md, scripts/deploy/installation.mjs),
 * "yes (hosted)" (ZENITH_HOSTED_MODE=1: docs/hosted/RUNBOOK-DEPLOY.md),
 * "when …" (conditional), "no", "NEVER in prod" (dev/test switch), "n/a".
 */
const NEW = " *(added on fix/prod-infra)*";
const GH = "GitHub App (private repositories). Unset: the server boots, public repositories can still be inspected and the Source page says the App is not configured. Value is a path to a file owned by the service user, mode 0600; see docs/platform/operations/GITHUB-APP-SETUP.md. *(integration/prod-2026-12-09)*";
const INT = " *(integration/prod-2026-12-09)*";
export const META = {
  /* core */
  NODE_ENV: ["yes", "unset (images set `production`)", "no", "`production` turns on the fail-closed checks: Temporal payload key required (src/lib/workflows/codec.ts), broker refuses an implicit/PGlite or in-memory platform store (src/lib/capabilities/platform.ts), worker refuses unauthenticated Temporal (workers/execution/startup.ts), secure cookies.", "core"],
  ZENITH_DATA: ["yes (platform)", "`<cwd>/.data`", "no", "Data directory (file store, PGlite, artifacts). One process per directory. installation.mjs sets `/data` (api) and `/var/lib/zenith` (worker). src/lib/env.ts", "core"],
  ZENITH_SECRET_KEY: ["yes", "unset", "**yes**", "Product vault key + Temporal payload key root + plan fingerprint HKDF root. Worker refuses to start unless it is 64 hex chars (workers/execution/entrypoint.ts); web accepts 32 bytes base64/hex (src/lib/env.ts). Same value on web and every worker.", "core"],
  ZENITH_VAULT_PREVIOUS_SECRET_KEYS: ["no", "unset", "**yes**", "JSON array of previous vault keys, decrypt-only, during rotation (`npm run vault:rewrap`). src/lib/keycustody/registry.ts", "signing"],
  ZENITH_STORE: ["yes (platform)", "`file`", "no", "`file` or `postgres` product store; installation.mjs sets `postgres`. src/lib/env.ts", "core"],
  ZENITH_FAST: ["NEVER in prod", "`0`", "no", "`1` collapses simulated step durations (tests/smoke).", "devtest"],
  ZENITH_LOG_LEVEL: ["no", "`info`", "no", "debug/info/warn/error (also read by the Go runner agent).", "core"],
  ZENITH_STEP_TIMEOUT_MS: ["no", "`300000`", "no", "Per-step deadline for a simulated/product deployment step.", "core"],
  ZENITH_LOCALSTACK_ENDPOINT: ["NEVER in prod", "`http://localhost:4566`", "no", "LocalStack edge endpoint for the local AWS demo.", "devtest"],
  ZENITH_SERVERLESS: ["when serverless (non-Vercel)", "unset (`VERCEL` implies it)", "no", "`1` marks a serverless host: background timers off, tick routes drive work. src/lib/serverless.ts", "core"],
  VERCEL: ["n/a (set by Vercel)", "unset", "no", "Presence means serverless (src/lib/serverless.ts) and changes agent-link storage (src/lib/agent-access/link/protocol.ts).", "system"],
  CRON_SECRET: ["yes (Vercel / any host driving `/api/internal/tick/*`)", "unset → tick routes answer 503", "**yes**", "Bearer for internal tick + reconcile routes, constant-time compared. Same value in GitHub Actions secret `CRON_SECRET`. src/lib/server/cron.ts", "core"],
  ZENITH_DEMO_MODE: ["NEVER in prod", "unset", "no", "D1 fail-closed: with no Supabase keys a production server refuses to boot and every request gets 503 unless this is exactly `1` (then every visitor is the local admin and a banner shows). Read only by `demoModeFlag()` in src/lib/supabase/env.ts, which also gates the ephemeral demo control signing key (no Supabase variable and no configured key) and the compute snapshot fallback." + INT, "auth"],
  ZENITH_COMPUTE_SNAPSHOT_FALLBACK: ["no", "unset", "no", "Compute recommendations without a live catalog: unset uses the dated public price snapshot outside production evidence mode (and in demo); `1` opts production in (labelled `public_price_snapshot`); `0` disables it." + INT, "cloud"],
  ZENITH_API_KEY_RATE_LIMIT: ["no", "`300`", "no", "Requests per minute per workspace API key (`zk_`); over it → 429, limiter unavailable → 503. src/lib/api-keys/deps.ts" + INT, "auth"],
  ZENITH_POLICY_WASM: ["no", "`<cwd>/policy/dist/policy.wasm`", "no", "Compiled policy bundle path; missing/tampered bundle = deny everything. src/lib/policy/engine.ts", "core"],

  /* auth / Supabase */
  NEXT_PUBLIC_SUPABASE_URL: ["yes (build arg)", "unset → demo mode", "no", "Supabase URL, inlined into the browser bundle at `next build`; changing it is a rebuild. src/lib/supabase/env.ts", "auth"],
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: ["yes (build arg)", "unset", "no (public)", "Publishable (anon) key; public by design but must be set at build time. src/lib/supabase/env.ts", "auth"],
  NEXT_PUBLIC_SUPABASE_ANON_KEY: ["no (legacy alias)", "unset", "no (public)", "Legacy name for the publishable key, accepted as a fallback.", "auth"],
  NEXT_PUBLIC_SUPABASE_OAUTH_PROVIDERS: ["no", "empty (email+password only)", "no", "Comma list of OAuth buttons (`github`, `google`).", "auth"],
  NEXT_PUBLIC_SITE_URL: ["yes (build arg)", "`http://localhost:3400`", "no", "Public origin; installation.mjs requires https in production and derives ZENITH_AGENT_ORIGIN and ZENITH_OIDC_ISSUER from it.", "core"],
  SUPABASE_SERVICE_ROLE_KEY: ["yes", "unset", "**yes**", "Server-only Supabase admin key (postgres store, seeding, admin APIs). installation.mjs requires ≥32 chars and ≠ publishable key.", "auth"],
  SUPABASE_URL: ["yes (platform installer input)", "unset", "no", "Installer field (must equal NEXT_PUBLIC_SUPABASE_URL); read by scripts/deploy/installation.mjs and release drivers, not by the app.", "auth"],
  SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID: ["no", "unset", "no", "Local Supabase only (supabase/config.toml); hosted Supabase keeps it in its dashboard. Not read by Zenith code.", "auth", "supabase CLI"],
  SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET: ["no", "unset", "**yes**", "Local Supabase only (supabase/config.toml). Not read by Zenith code.", "auth", "supabase CLI"],

  /* platform DB + migrations */
  SUPABASE_DB_URL: ["yes (platform)", "unset", "**yes** (password)", "Supavisor TRANSACTION pooler URL (port 6543, `sslmode=verify-full` in prod per installation.mjs). Product/hosted Postgres store and fallback for ZENITH_PLATFORM_DB_URL; backup job fallback.", "platformdb"],
  ZENITH_PLATFORM_DB: ["yes (platform)", "`postgres` if a URL is set, else `pglite`", "no", "In production the broker refuses an implicit store (src/lib/capabilities/platform.ts:228); set `postgres` explicitly.", "platformdb"],
  ZENITH_PLATFORM_DB_URL: ["yes (platform)", "falls back to SUPABASE_DB_URL", "**yes** (password)", "Platform schema Postgres URL. Migrator gets the DIRECT 5432 URL (migration.env); api/worker the pooler URL. Backup job needs a DIRECT URL. src/lib/controlplane/db/open.ts", "platformdb"],
  ZENITH_PLATFORM_DB_MAX: ["no", "`5`", "no", "Pool size 1–100 (installation sets 5, migrator 1).", "platformdb"],
  ZENITH_PLATFORM_MIGRATION_URL: ["yes (platform installer input)", "unset", "**yes** (password)", "Installer field: direct (5432) URL rendered into migration.env as ZENITH_PLATFORM_DB_URL. Not read at runtime. scripts/deploy/installation.mjs", "platformdb"],
  ZENITH_HOSTED_STORE: ["yes (platform)", "`sqlite`", "no", "Hosted-apps authority: `sqlite` or `postgres`; installation.mjs sets `postgres`. src/lib/hosted/config.ts", "platformdb"],
  ZENITH_ALLOW_CONTRACT_MIGRATIONS: ["when applying a contract migration", "unset", "no", "Comma list of contract-migration versions the operator confirms are safe (previous release drained). Migrator. src/lib/controlplane/db/compat.ts" + NEW, "platformdb"],
  ZENITH_ENFORCE_EXPAND_ONLY: ["no", "unset (always enforced on Postgres)", "no", "`1` enforces expand-only migrations on PGlite too. src/lib/controlplane/db/migrator.ts" + NEW, "platformdb"],
  ZENITH_COMPAT_BASELINE_VERSION: ["no (CI/static checks)", "unset", "no", "Previous release's schema version for the N-1 compatibility check. src/lib/controlplane/db/compat.ts" + NEW, "platformdb"],
  ZENITH_MIGRATE_LOCK_TIMEOUT_MS: ["no", "`300000`", "no", "Bound on the migrator's wait for the migration advisory lock; fails with a named error instead of hanging. src/lib/controlplane/db/migrator.ts" + NEW, "platformdb"],
  ZENITH_MIGRATE_PREFLIGHT_REPAIRS: ["when a migration's pre-flight needs a data repair", "unset (no repairs)", "no", "Comma list of migration versions whose pre-flight data repair the operator authorises (two-key, like contract admission). src/lib/controlplane/db/preflight.ts" + NEW, "platformdb"],
  ZENITH_PLATFORM_BROKER_MEMORY: ["NEVER in prod", "unset", "no", "`1` = in-memory broker store; refused when NODE_ENV=production. src/lib/capabilities/platform.ts", "devtest"],
  ZENITH_RECONCILE_MEMORY: ["NEVER in prod", "unset", "no", "`1` = in-memory reconcile backend (dev/route smoke only).", "devtest"],

  /* Temporal + worker */
  ZENITH_TEMPORAL_ADDRESS: ["yes (platform)", "`localhost:7233`", "no", "Temporal frontend host:port; production install refuses loopback. src/lib/workflows/config.ts", "temporal"],
  ZENITH_TEMPORAL_NAMESPACE: ["yes (platform)", "`default`", "no", "Must be set explicitly on the worker (startup refuses otherwise) and must exist.", "temporal"],
  ZENITH_TEMPORAL_TLS: ["yes (platform)", "`false`", "no", "`true` required in production (installation.mjs); worker refuses unauthenticated TLS when NODE_ENV=production.", "temporal"],
  ZENITH_TEMPORAL_API_KEY: ["yes (platform) unless mTLS", "unset", "**yes**", "Temporal Cloud API key (forces TLS). Production needs this OR ZENITH_TEMPORAL_TLS_CERT_FILE+KEY_FILE.", "temporal"],
  ZENITH_TEMPORAL_TLS_CA_FILE: ["no", "unset (SDK roots)", "no (path)", "PEM server CA bundle path.", "temporal"],
  ZENITH_TEMPORAL_TLS_CERT_FILE: ["when mTLS", "unset", "no (path)", "Client cert chain path; requires KEY_FILE.", "temporal"],
  ZENITH_TEMPORAL_TLS_KEY_FILE: ["when mTLS", "unset", "**file→secret**", "Client private key path (file contents secret, 1 MiB bound).", "temporal"],
  ZENITH_TEMPORAL_TLS_SERVER_NAME: ["no", "address host", "no", "SNI / server-name override.", "temporal"],
  ZENITH_TEMPORAL_PAYLOAD_KEY: ["no", "falls back to ZENITH_SECRET_KEY", "**yes**", "Dedicated 64-hex Temporal payload root (PROD-OPS-05). src/lib/workflows/codec.ts", "temporal"],
  ZENITH_TEMPORAL_PREVIOUS_SECRET_KEYS: ["no (yes after a rotation)", "unset", "**yes**", "JSON array of previous payload keys, decrypt-only; same set on web and every worker.", "temporal"],
  ZENITH_WORKER_TASK_QUEUE: ["no", "`zenith-execution`", "no", "Leave alone: the client side is a constant. workers/execution/config.ts", "worker"],
  ZENITH_WORKER_SHUTDOWN_GRACE_MS: ["no", "`600000`", "no", "Activity drain after SIGTERM; keep pod/compose stop timeout above it (k8s 660 s).", "worker"],
  ZENITH_WORKER_WORKFLOW_BUNDLE: ["yes (image sets it)", "unset → bundles TS at start", "no", "Prebuilt workflow bundle; docker/worker.Dockerfile sets `/app/dist/execution/workflow-bundle.js`.", "worker"],
  ZENITH_WORKER_LOG_LEVEL: ["no", "`INFO`", "no", "Temporal SDK log level.", "worker"],
  ZENITH_WORKER_IDENTITY: ["no", "`zenith-exec-<host>-<pid>`", "no", "1–64 `[A-Za-z0-9._-]`; invalid explicit value refuses startup.", "worker"],
  ZENITH_WORKER_HEALTH_PORT: ["no", "`9464`", "no", "Loopback /healthz,/readyz port; k8s/compose probes read it.", "worker"],
  ZENITH_WORKER_PLAN_DIR: ["yes (platform)", "`<ZENITH_DATA>/platform-plans`", "no (dir holds secret plans)", "Worker-local binary plan dir (mode 0700); installation sets `/var/lib/zenith/plans`.", "worker"],
  ZENITH_WORKER_PLAN_MAX_AGE_HOURS: ["no", "`24`", "no", "Legacy inspection threshold (1–8760).", "worker"],
  ZENITH_WORKER_PLAN_RETENTION_PREVIEW: ["no", "unset (disabled)", "no", "Counts-only retention preview JSON; invalid value refuses worker start.", "worker"],
  ZENITH_WORKER_RECONCILE_SCHEDULE_MODE: ["no", "`observe`", "no", "`provision` lets the worker create/own the reconcile schedule.", "worker"],
  ZENITH_WORKER_VERSIONING: ["no (yes for versioned rollouts)", "`off`", "no", "`off`/`auto_upgrade`/`pinned`. src/lib/workflows/versioning.ts", "worker"],
  ZENITH_WORKER_BUILD_ID: ["when ZENITH_WORKER_VERSIONING≠off", "unset", "no", "Worker build id; refused when versioning is off.", "worker"],
  ZENITH_WORKER_DEPLOYMENT_NAME: ["no", "code default", "no", "Temporal worker-deployment name (1–100 `[A-Za-z0-9_-]`).", "worker"],
  ZENITH_TOFU_BIN: ["no", "`tofu` on PATH", "no", "Absolute OpenTofu path; must be exactly the pinned version. src/lib/tofu/binary.ts", "worker"],
  ZENITH_TOFU_IDENTITY_FILE: ["no (image default)", "packaged path when NODE_ENV=production", "no", "Checksum-verified OpenTofu identity; mismatch refuses polling.", "worker"],
  ZENITH_TOFU_PLUGIN_CACHE: ["no", "`<tmp>/zenith-tofu-plugin-cache`", "no", "Provider plugin cache; point at a persistent volume to avoid re-downloads.", "worker"],
  ZENITH_PACKAGED_ACCEPTANCE: ["NEVER in prod", "unset", "no", "Acceptance-only packaged target switch. workers/execution/packaged-target.ts", "devtest"],
  ZENITH_PLAN_ARTIFACT_KEY: ["yes (worker)", "unset", "**yes**", "Dedicated 64-hex plan-artifact key, ≠ ZENITH_SECRET_KEY; same on all workers; back up separately.", "signing"],
  ZENITH_PLAN_ARTIFACT_PREVIOUS_KEYS: ["no", "unset", "**yes**", "Decrypt-only previous artifact keys (JSON).", "signing"],

  /* signing keys */
  ZENITH_OIDC_ISSUER: ["yes (platform)", "request origin (web only)", "no", "Issuer URL customers pin in IAM; worker (minter) needs it explicitly. installation sets `<site>/api/oidc`.", "signing"],
  ZENITH_OIDC_SIGNING_JWK: ["yes (platform), or KMS id", "unset → JWKS 503", "**yes**", "RS256 private JWK (≥2048). Web serves JWKS, worker mints tokens.", "signing"],
  ZENITH_OIDC_KMS_KEY_ID: ["alternative to OIDC JWK", "unset", "no", "AWS KMS key for the OIDC signer; mutually exclusive with the JWK.", "signing"],
  ZENITH_OIDC_EXTRA_PUBLIC_JWKS: ["no", "unset", "no (public)", "Public keys to keep publishing during rotation; private members refused.", "signing"],
  ZENITH_CONTROL_SIGNING_JWK: ["yes (platform), or KMS id", "unset", "**yes**", "Ed25519 private JWK signing capability grants, runner jobs, machine requests. Worker requires a usable signer at startup.", "signing"],
  ZENITH_CONTROL_KMS_KEY_ID: ["alternative to control JWK", "unset", "no", "KMS alternative (not verified against real KMS).", "signing"],
  ZENITH_CONTROL_EXTRA_PUBLIC_JWKS: ["no", "unset", "no (public)", "Extra Ed25519 public keys verifiers accept (rotation).", "signing"],
  ZENITH_RUNNER_RESULT_KEY: ["no (recommended)", "HKDF from ZENITH_CONTROL_SIGNING_JWK", "**yes**", "base64url 32-byte key sealing runner/zenithd results; web and worker must match.", "signing"],
  ZENITH_RUNNER_RESULT_PREVIOUS_KEYS: ["no", "unset", "**yes**", "Previous result keys, decrypt-only.", "signing"],
  ZENITH_AUDIT_EXPORT_SIGNING_JWK: ["when audit export is used", "unset", "**yes**", "Ed25519 JWK for signed audit exports; must differ from control/OIDC keys. src/lib/audit-export/signer.ts", "signing"],
  ZENITH_RELEASE_KEY_FILE: ["NEVER on a prod process", "unset", "**file→secret**", "Release signing key; key custody reports it as an error if present in a runtime env (must stay offline). Read by go/build.sh release tooling.", "signing"],
  ZENITH_PLUGIN_TRUSTED_PUBLISHERS: ["no", "unset", "no (public keys)", "JSON map of publisher → Ed25519 public verify keys (web only).", "signing"],
  ZENITH_E2B_TEMPLATE_ATTESTATION_KEY_ID: ["when ZENITH_BUILD_RUNNER=e2b", "unset", "no", "Key id that signed the E2B template attestation.", "hosted"],
  ZENITH_E2B_TEMPLATE_ATTESTATION_PUBLIC_KEY: ["when ZENITH_BUILD_RUNNER=e2b", "unset", "no (public)", "Attestation verify key.", "hosted"],
  ZENITH_AWS_BROKER_PRINCIPAL_ARN: ["no", "unset", "no", "Zenith-side IAM role for AssumeRole connections.", "cloud"],
  ZENITH_AWS_CONNECTION_TEMPLATE_URL: ["no", "unset", "no", "Published CFN template URL for one-click connect.", "cloud"],
  ZENITH_AWS_CONNECTION_TEMPLATE_SHA256: ["no", "unset", "no", "Pins the template digest.", "cloud"],

  /* GitHub App */
  ZENITH_GITHUB_APP_ID: ["see owner", "unset", "no", GH, "github"],
  ZENITH_GITHUB_APP_PRIVATE_KEY_FILE: ["see owner", "unset", "**file→secret**", GH, "github"],
  ZENITH_GITHUB_APP_CLIENT_ID: ["see owner", "unset", "no", GH, "github"],
  ZENITH_GITHUB_APP_CLIENT_SECRET_FILE: ["see owner", "unset", "**file→secret**", GH, "github"],
  ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE: ["see owner", "unset", "**file→secret**", GH, "github"],

  /* cloud providers / builds */
  AWS_REGION: ["when KMS signers / S3 backups", "unset", "no", "Region hint for KMS and backup S3 fallback.", "cloud"],
  AWS_DEFAULT_REGION: ["no", "unset", "no", "Fallback for AWS_REGION.", "cloud"],
  AWS_ACCESS_KEY_ID: ["no (prefer IAM role)", "unset", "**yes**", "Zenith's own AWS SDK default chain (KMS, STS, S3 backups); presence-only flag in src/lib/env.ts.", "cloud"],
  AWS_SECRET_ACCESS_KEY: ["no (prefer IAM role)", "unset", "**yes**", "As above.", "cloud"],
  AWS_SESSION_TOKEN: ["no", "unset", "**yes**", "As above.", "cloud"],
  AWS_WEB_IDENTITY_TOKEN_FILE: ["no", "unset", "**file→secret**", "Go runner custody / SDK web-identity chain.", "runner"],
  AWS_EC2_METADATA_SERVICE_ENDPOINT: ["no", "unset", "no", "Go runner IMDS override.", "runner"],
  ZENITH_AWS_ALLOW_EXPERIMENTAL: ["no", "unset", "no", "`1` allows experimental AWS static-site builds.", "builds"],
  ZENITH_BUILD_ALLOW_OPEN_EGRESS: ["no (keep unset)", "unset", "no", "`1` records an exception letting builds run with open egress.", "builds"],
  ZENITH_RELEASE_MIN_PROVENANCE: ["no", "`pinned_digest`", "no", "Weakest provenance a release may carry.", "builds"],
  ZENITH_KUBERNETES_ALLOW_PRIVATE_SERVERS: ["NEVER in prod", "unset", "no", "Dev/test: allow private/loopback cluster servers.", "devtest"],
  ZENITH_PORTABILITY_ALLOW_PRIVATE_HOSTS: ["no (keep unset)", "unset", "no", "`1` allows portability engines to reach private hosts.", "cloud"],
  ZENITH_ISOLATED_BUILD_CONFIG: ["when source builds are enabled", "unset → builds refused", "no", "JSON declaring the owned isolated builder.", "builds"],
  ZENITH_ISOLATED_BUILD_PROFILES: ["when source builds are enabled", "unset", "no", "JSON per-tenant build profiles.", "builds"],
  ZENITH_GCP_BILLING_EXPORT_TABLES: ["no", "`{}`", "no", "JSON map project → BigQuery billing export table.", "cloud"],
  ZENITH_MYSQL_BIN: ["no", "`mysql`", "no", "Portability engine binary.", "cloud"],
  ZENITH_MYSQLDUMP_BIN: ["no", "`mysqldump`", "no", "Portability engine binary.", "cloud"],
  ZENITH_MYSQL_CA_FILE: ["no", "system roots", "no", "CA bundle for MySQL TLS.", "cloud"],
  MYSQL_PWD: ["n/a (child env)", "—", "**yes**", "Password passed into the mysql child process env by src/lib/portability/engines/mysql.ts; never operator-set.", "system"],

  /* hosted apps R3 */
  ZENITH_HOSTED_MODE: ["yes (hosted)", "`0`", "no", "`1` = hosted admission rules, fail-closed identity, app-host gateway.", "hosted"],
  ZENITH_CONTROL_ORIGIN: ["yes (hosted)", "`http://localhost:3400`", "no", "Origin browsers reach the control app on.", "hosted"],
  ZENITH_APP_DOMAIN: ["yes (hosted)", "`apps.localhost`", "no", "Apps at `<slug>.<domain>`; must be a different registrable domain.", "hosted"],
  ZENITH_APP_SCHEME: ["yes (hosted)", "`http`", "no", "`https` in production (`__Host-` cookie).", "hosted"],
  ZENITH_RUNTIME: ["no", "`local`", "no", "`local` or `cloudflare`.", "hosted"],
  ZENITH_BUILD_RUNNER: ["no", "`none` (refuses builds)", "no", "`none`/`recipe-local`/`e2b`/`docker`.", "hosted"],
  ZENITH_ARTIFACT_DIR: ["no", "`<ZENITH_DATA>/artifacts`", "no", "Local artifact dir.", "hosted"],
  ZENITH_ARTIFACT_BUCKET: ["no", "`zenith-artifacts`", "no", "Artifact bucket name.", "hosted"],
  ZENITH_CF_ACCOUNT_ID: ["when ZENITH_RUNTIME=cloudflare", "unset", "no", "Cloudflare account (32 hex).", "hosted"],
  ZENITH_CF_NAMESPACE: ["when ZENITH_RUNTIME=cloudflare", "unset", "no", "Workers for Platforms namespace.", "hosted"],
  ZENITH_CF_API_TOKEN: ["when ZENITH_RUNTIME=cloudflare", "unset", "**yes**", "Cloudflare API token.", "hosted"],
  ZENITH_CF_PROBE_URL: ["no", "unset", "no", "Candidate probe URL template.", "hosted"],
  ZENITH_CF_BROKER_MODULE: ["no", "unset", "no", "Bundled broker worker module path.", "hosted"],
  E2B_API_KEY: ["when ZENITH_BUILD_RUNNER=e2b", "unset", "**yes**", "E2B sandbox API key.", "hosted"],
  ZENITH_E2B_TEMPLATE: ["when ZENITH_BUILD_RUNNER=e2b", "unset", "no", "Bare E2B template id.", "hosted"],
  ZENITH_E2B_TEMPLATE_DIGEST: ["when ZENITH_BUILD_RUNNER=e2b", "unset", "no", "Template digest.", "hosted"],
  ZENITH_RECIPE_IMAGE: ["when ZENITH_BUILD_RUNNER=docker", "built-in", "no", "Recipe image override.", "hosted"],
  ZENITH_ALLOW_UNSANDBOXED_BUILDS_IN_HOSTED_MODE: ["NEVER in prod", "unset", "no", "Acknowledges recipe-local (same-host) builds in hosted mode.", "hosted"],
  ZENITH_POLICY_SHARED_SECRET: ["when ZENITH_RUNTIME=cloudflare", "unset → policy 503", "**yes**", "Shared secret the Cloudflare gateway presents (= edge binding POLICY_SECRET). src/app/api/hosted/policy/admit/route.ts", "hosted"],
  ZENITH_EVENTS_SALT: ["yes (hosted)", "unset → events without subject hash", "**yes**", "HMAC salt for pseudonymous activation subjects.", "hosted"],
  ZENITH_SPEND_ENVELOPE_USD: ["no", "`0` (alerts off)", "no", "Monthly envelope for spend alerts.", "hosted"],
  ZENITH_FOUNDER_SUBJECTS: ["no", "empty", "no", "User ids excluded from activation metrics.", "hosted"],
  ZENITH_TEST_SUBJECTS: ["no", "empty", "no", "User ids classified as test actors (metrics only).", "hosted"],
  ZENITH_INVITE_FROM: ["no", "ZENITH_ALERT_FROM", "no", "From address for app invitations.", "hosted"],

  /* zenith-managed substrate (docs/platform/MANAGED-PLATFORM.md) */
  ZENITH_MANAGED_CLUSTER_SERVER: ["when the managed provider is offered", "unset → substrate unconfigured", "no", "Managed cluster API server URL.", "managed"],
  ZENITH_MANAGED_KUBECONFIG_REF: ["when the managed provider is offered", "unset", "ref (`vault:`)", "Vault reference to the operator kubeconfig/token; inline values refused.", "managed"],
  ZENITH_MANAGED_APP_DOMAIN: ["when the managed provider is offered", "unset", "no", "Base domain for managed app hostnames.", "managed"],
  ZENITH_MANAGED_OPERATOR_CREDENTIAL_PREFIX: ["when tenant sessions are used", "unset", "ref (`vault:`)", "Per-tenant operator credential prefix.", "managed"],
  ZENITH_MANAGED_DB_API_KEY_REF: ["when ZENITH_MANAGED_DB_PROVIDER set", "unset", "ref (`vault:`)", "Managed DB API key reference.", "managed"],
  ZENITH_MANAGED_OBJECT_STORAGE_CREDENTIAL_REF: ["no", "unset", "ref (`vault:`)", "Platform object storage credential reference.", "managed"],
  ZENITH_MANAGED_OBJECT_STORAGE_ADMIN_CREDENTIAL_REF: ["no", "unset", "ref (`vault:`)", "IAM-admin credential reference for tenant principals.", "managed"],

  /* AI */
  ANTHROPIC_API_KEY: ["no", "unset", "**yes**", "Navigator language front-end and coding-agent runs (refused with `model_not_configured` without it).", "ai"],
  ZENITH_LLM_MODEL: ["no", "`claude-opus-5-5`", "no", "Model id when ANTHROPIC_API_KEY is set.", "ai"],

  /* billing */
  ZENITH_BILLING: ["no", "off", "no", "`managed` enables billing on a Zenith-operated install. src/lib/billing/config.ts", "billing"],
  ZENITH_BILLING_STRIPE_SECRET_KEY: ["when ZENITH_BILLING=managed", "unset", "**yes**", "Stripe TEST-mode key only (sk_test_/rk_test_); live keys refused.", "billing"],
  ZENITH_BILLING_STRIPE_WEBHOOK_SECRET: ["when ZENITH_BILLING=managed", "unset", "**yes**", "Stripe webhook signing secret. src/lib/billing/webhook.ts", "billing"],
  ZENITH_BILLING_STRIPE_API_BASE: ["NEVER in prod", "Stripe API", "no", "Only honoured for localhost (test stub).", "devtest"],

  /* observability + ops */
  ZENITH_OBSERVE_PROMETHEUS_URL: ["no", "unset", "**yes** (may embed creds)", "Prometheus source; redacted in errors.", "observability"],
  ZENITH_OBSERVE_PROMETHEUS_TOKEN: ["no", "unset", "**yes**", "Bearer for Prometheus.", "observability"],
  ZENITH_OBSERVE_LOKI_URL: ["no", "unset", "**yes** (may embed creds)", "Loki source.", "observability"],
  ZENITH_OBSERVE_LOKI_TOKEN: ["no", "unset", "**yes**", "Bearer for Loki.", "observability"],
  ZENITH_OBSERVE_LOKI_TENANT: ["no", "unset", "no", "X-Scope-OrgID.", "observability"],
  ZENITH_OTEL_EXPORTER_OTLP_ENDPOINT: ["no", "unset (export off)", "no", "OTLP endpoint (https; http only loopback). src/lib/ops/telemetry/otlp.ts", "observability"],
  ZENITH_OTEL_EXPORTER_OTLP_TOKEN_FILE: ["no", "unset", "**file→secret**", "File holding the OTLP bearer token.", "observability"],
  ZENITH_OTEL_EXPORT_INTERVAL_MS: ["no", "code default (1000–300000)", "no", "Metric export interval.", "observability"],
  ZENITH_OTEL_SERVICE_NAME: ["no", "`zenith-control-plane`", "no", "OTel service.name.", "observability"],
  ZENITH_OTEL_TRACE_SAMPLE_RATIO: ["no", "code default", "no", "Trace sample ratio 0–1.", "observability"],
  ZENITH_OPS_ADMIN_IDS: ["yes (to operate maintenance/admin routes)", "empty → nobody", "no", "Comma list of Supabase user UUIDs with platform-operator access.", "ops"],
  ZENITH_OPS_TRUSTED_IP_HEADER: ["when behind a proxy", "unset (shared bucket)", "no", "`x-forwarded-for`/`x-real-ip`/`x-vercel-forwarded-for`.", "ops"],
  ZENITH_MAINTENANCE_MODE: ["no", "`off`", "no", "`off`/`dispatch_paused`/`read_only`.", "ops"],
  ZENITH_MAINTENANCE_REASON: ["no", "unset", "no", "Message shown during maintenance.", "ops"],
  ZENITH_ALERT_WEBHOOK_ALLOW_INSECURE: ["NEVER in prod", "unset", "no", "Allows http webhook targets (dev).", "email"],
  ZENITH_ALERT_WEBHOOK_ALLOWED_PORTS: ["no", "443", "no", "Extra ports webhook targets may use.", "email"],
  ZENITH_DATA_MINIMIZE_APPLY: ["no", "unset (dry run)", "no", "`1` actually removes sealed results past retention.", "retention"],
  ZENITH_RESULT_RETENTION_HOURS: ["no", "unset (dry run)", "no", "1–720 h retention for sealed runner results.", "retention"],
  ZENITH_RETENTION_APPLY: ["no", "unset (dry run)", "no", "`1` applies the retention policy.", "retention"],
  ZENITH_RETENTION_POLICY: ["no", "DEC-RETENTION baseline", "no", "Inline policy JSON (at most one of _POLICY/_POLICY_FILE).", "retention"],
  ZENITH_RETENTION_POLICY_FILE: ["no", "DEC-RETENTION baseline", "no", "Policy file path.", "retention"],
  ZENITH_RETENTION_ARCHIVE_TARGET: ["no", "`none`", "no", "Archive storage kind.", "retention"],
  ZENITH_RETENTION_ARCHIVE_DIR: ["when archive target = filesystem", "unset", "no", "Archive directory.", "retention"],
  ZENITH_RETENTION_ARCHIVE_S3_BUCKET: ["when archive target = s3", "unset", "no", "Archive bucket.", "retention"],
  ZENITH_RETENTION_ARCHIVE_S3_REGION: ["when archive target = s3", "AWS_REGION", "no", "Archive bucket region.", "retention"],
  ZENITH_RETENTION_ARCHIVE_S3_ENDPOINT: ["no", "unset", "no", "S3-compatible endpoint.", "retention"],

  /* backups */
  ZENITH_BACKUP_TARGET: ["yes (hosted)", "`none`", "no", "Hosted R3 backups: `none`/`filesystem`/`s3`; `none` cannot satisfy G22/G23. src/lib/hosted/config.ts", "backups"],
  ZENITH_BACKUP_KEY: ["yes (hosted)", "unset", "**yes**", "Hosted R3 backup AES-256-GCM key; must differ from ZENITH_SECRET_KEY; custody independent of the host.", "backups"],
  ZENITH_BACKUP_S3_BUCKET: ["when ZENITH_BACKUP_TARGET=s3", "unset", "no", "Hosted R3 backup bucket.", "backups"],
  ZENITH_BACKUP_S3_REGION: ["when ZENITH_BACKUP_TARGET=s3 on AWS", "AWS_REGION, AWS_DEFAULT_REGION", "no", "Hosted R3 backup region.", "backups"],
  ZENITH_BACKUP_S3_ENDPOINT: ["no", "unset", "no", "S3-compatible endpoint (hosted R3 and the Postgres backup job).", "backups"],
  ZENITH_BACKUP_DIR: ["no", "hosted: `<ZENITH_DATA>/backups`; backup job: `/backups`" , "no", "Backup output dir. Two readers: hosted R3 (src/lib/hosted/config.ts) and the Postgres backup job (deploy/backup)." + NEW, "backups"],
  ZENITH_BACKUP_AGE_RECIPIENTS: ["yes (backup job)", "unset → job refuses", "no (age PUBLIC keys)", "age1… public recipients; one of _RECIPIENTS/_RECIPIENTS_FILE required." + NEW, "backups", "backup job"],
  ZENITH_BACKUP_AGE_RECIPIENTS_FILE: ["alt. to ZENITH_BACKUP_AGE_RECIPIENTS", "unset", "no (public keys; refuses a private key)", "Recipients file (age -R)." + NEW, "backups", "backup job"],
  ZENITH_BACKUP_RETENTION_DAYS: ["no", "`14`", "no", "Delete backups older than this." + NEW, "backups", "backup job"],
  ZENITH_BACKUP_KEEP_MIN: ["no", "`3`", "no", "Always keep this many newest." + NEW, "backups", "backup job"],
  ZENITH_BACKUP_INTERVAL_SECONDS: ["no", "`900`", "no", "Loop period (≥60)." + NEW, "backups", "backup job"],
  ZENITH_BACKUP_S3_URI: ["no (recommended: off-host copy)", "unset", "no", "`s3://bucket/prefix` offsite copy (needs aws CLI in image)." + NEW, "backups", "backup job"],
  ZENITH_BACKUP_SCHEMAS: ["no", "`platform agent public hosted`", "no", "Schemas to dump (`all` = whole DB)." + NEW, "backups", "backup job"],
  ZENITH_BACKUP_MAX_AGE_SECONDS: ["no", "`2×interval+600`", "no", "Health: max age of last success." + NEW, "backups", "backup job"],
  ZENITH_BACKUP_LIB: ["n/a (test seam)", "`lib.sh` next to the script", "no", "Overrides the sourced shell library (tests)." + NEW, "backups", "backup job"],
  ZENITH_BACKUP_AGE_IDENTITY_FILE: ["restore only", "unset", "**file→secret** (kept OFFLINE)", "age private identity; brought to the restore host only, never next to the DB." + NEW, "backups", "restore"],
  ZENITH_RESTORE_DB_URL: ["restore only", "unset", "**yes** (password)", "Target database URL for deploy/backup/restore.sh." + NEW, "backups", "restore"],
  ZENITH_PG_DUMP_BIN: ["no", "`pg_dump`", "no", "pg_dump path for recovery tooling. src/lib/ops/recovery/process.ts", "backups"],
  ZENITH_PG_RESTORE_BIN: ["no", "`pg_restore`", "no", "pg_restore path for recovery tooling.", "backups"],
  ZENITH_TEMPORAL_BIN: ["no", "`temporal`", "no", "Temporal CLI path for recovery tooling.", "backups"],
  ZENITH_AGE_BIN: ["no", "`age`", "no", "age binary path for recovery tooling (encrypted backups). src/lib/ops/recovery/process.ts" + NEW, "backups"],
  ZENITH_RPO_TARGET_SECONDS: ["no", "deploy/slo/slo-definitions.json", "no", "Recovery report RPO target override.", "backups"],
  ZENITH_RTO_TARGET_SECONDS: ["no", "deploy/slo/slo-definitions.json", "no", "Recovery report RTO target override.", "backups"],

  /* agent access */
  ZENITH_AGENT_CONTROL: ["yes (platform)", "off", "no", "`1` enables the v2 reviewed-operations control plane (installation sets 1).", "agent"],
  ZENITH_AGENT_WRITES: ["no", "off", "no", "`1` reviewed writes on the file store only.", "agent"],
  ZENITH_AGENT_READER: ["no", "off", "no", "`1` enables the v1 read-only reader.", "agent"],
  ZENITH_AGENT_ORIGIN: ["yes (platform)", "unset", "no", "Origin agent transports accept; installation sets NEXT_PUBLIC_SITE_URL.", "agent"],
  ZENITH_PLATFORM_ORIGIN: ["recommended (required for the GitHub App)", "ZENITH_AGENT_ORIGIN, then request origin", "no", "Exact public origin (https, no path) browser approvals, MFA step-up, waitlist and GitHub callbacks use. Empty or whitespace counts as unset (`configuredOriginSetting`, src/lib/auth/public-origin.ts); a non-empty malformed value refuses.", "agent"],
  ZENITH_AGENT_CREDENTIAL_FILE: ["when ZENITH_AGENT_READER=1", "unset", "**file→secret**", "POSIX credential file for the v1 reader.", "agent"],
  ZENITH_AGENT_OAUTH_ISSUER: ["no (pair with _JWKS)", "unset", "no", "External OAuth issuer (https).", "agent"],
  ZENITH_AGENT_OAUTH_JWKS: ["with _ISSUER", "unset", "no", "JWKS URL (https).", "agent"],
  ZENITH_AGENT_OAUTH_CLIENT_CLAIM: ["no", "`client_id`", "no", "`client_id` or `azp`.", "agent"],
  ZENITH_AGENT_OAUTH_SUBJECT_CLAIM: ["no", "`sub`", "no", "Subject claim name.", "agent"],

  /* waitlist + email */
  ZENITH_WAITLIST_ENABLED: ["no", "`0`", "no", "Public POST /api/waitlist intake.", "waitlist"],
  ZENITH_WAITLIST_GATE_ENABLED: ["no", "`0`", "no", "Platform access gating.", "waitlist"],
  ZENITH_WAITLIST_ADMIN_IDS: ["when waitlist used", "empty", "no", "Supabase user UUIDs allowed to administer the waitlist.", "waitlist"],
  ZENITH_WAITLIST_EXISTING_USERS_BEFORE: ["when gate enabled", "unset", "no", "ISO cutoff; earlier accounts keep access.", "waitlist"],
  ZENITH_WAITLIST_RATE_LIMIT_SECRET: ["when intake enabled", "unset", "**yes**", "≥32-char private string.", "waitlist"],
  ZENITH_WAITLIST_TRUSTED_IP_HEADER: ["when behind a proxy", "unset", "no", "Trusted client-IP header.", "waitlist"],
  ZENITH_SMTP_URL: ["when email alerts/invites", "unset", "**yes** (password in URL)", "smtp(s)://user:pass@host:port.", "email"],
  ZENITH_ALERT_FROM: ["with ZENITH_SMTP_URL", "unset", "no", "From address; required alongside SMTP.", "email"],

  /* CLI */
  ZENITH_URL: ["n/a (CLI input)", "unset", "no", "Server URL for the zenith CLI / plugin sandbox.", "cli"],
  ZENITH_TOKEN: ["n/a (CLI input)", "unset", "**yes**", "CLI bearer token.", "cli"],
  ZENITH_WORKSPACE: ["n/a (CLI input)", "unset", "no", "CLI workspace.", "cli"],
  ZENITH_CLI_ACL_PATH: ["n/a (internal)", "—", "no", "Set by the CLI for its Windows ACL helper child.", "cli"],
  ZENITH_CLI_ACL_ACTION: ["n/a (internal)", "—", "no", "As above.", "cli"],
  ZENITH_API_VERSION: ["n/a (plugin manifest)", "`3`", "no", "Only env key a plugin manifest may declare. src/cli/plugins/launcher.ts", "cli"],
  NODE_TLS_REJECT_UNAUTHORIZED: ["NEVER `0`", "unset", "no", "CLI plugin launcher refuses to run when it is `0`.", "system"],

  /* Go runner agent */
  ZENITH_CONTROL_PLANE_URL: ["yes (runner)", "config file", "no", "Control-plane URL for zenith-runner / zenithd. go/internal/agent/config.go", "runner"],
  ZENITH_CONFIG: ["no", "default path", "no", "Runner config file path.", "runner"],
  ZENITH_STATE_DIR: ["no", "config/default", "no", "Runner state dir.", "runner"],
  ZENITH_AGENT_NAME: ["no", "hostname", "no", "Runner name.", "runner"],
  ZENITH_LOG_FORMAT: ["no", "config/default", "no", "Runner log format.", "runner"],
  ZENITH_TLS_CA_FILE: ["no", "system roots", "no", "Runner CA bundle.", "runner"],
  ZENITH_TLS_CLIENT_CERT: ["no", "unset", "no", "Runner mTLS client cert path.", "runner"],
  ZENITH_TLS_CLIENT_KEY: ["no", "unset", "**file→secret**", "Runner mTLS client key path.", "runner"],
  ZENITH_REGISTRATION_TOKEN: ["first registration only", "unset", "**yes**", "One-time runner registration token (prefer the _FILE form).", "runner"],
  ZENITH_REGISTRATION_TOKEN_FILE: ["first registration only", "unset", "**file→secret**", "File holding the registration token.", "runner"],
  ZENITH_POLL_WAIT_SEC: ["no", "config/default", "no", "Runner long-poll wait.", "runner"],
  KUBERNETES_SERVICE_HOST: ["n/a (set by k8s)", "—", "no", "In-cluster API detection (runner k8shttp, managed builder).", "system"],
  KUBERNETES_SERVICE_PORT: ["n/a (set by k8s)", "—", "no", "As above.", "system"],

  /* Cloudflare edge bindings (workers/*-worker.ts; wrangler bindings, not process env) */
  POLICY_URL: ["yes (cloudflare runtime)", "—", "no", "Gateway worker binding: control policy API URL.", "edge"],
  POLICY_SECRET: ["yes (cloudflare runtime)", "—", "**yes**", "Gateway worker binding: same value as ZENITH_POLICY_SHARED_SECRET.", "edge"],
  DISPATCH: ["yes (cloudflare runtime)", "—", "no", "Gateway worker binding: dispatch namespace.", "edge"],
  DB: ["yes (cloudflare runtime)", "—", "no", "Broker worker binding: D1 database.", "edge"],
  ASSETS: ["n/a", "—", "no", "Per-app Worker module binding (generated). src/lib/hosted/runtime/cloudflare-worker-module.ts", "edge"],

  /* zenith-managed: rest of docs/platform/MANAGED-PLATFORM.md#configuration-zenith_managed_ */
  ZENITH_MANAGED_CLUSTER_CA_DATA: ["no", "unset", "no", "base64 PEM CA bundle.", "managed"],
  ZENITH_MANAGED_REGION: ["no", "`zenith-managed`", "no", "Region label.", "managed"],
  ZENITH_MANAGED_GATEWAY_MODE: ["no", "`gateway_api`", "no", "`gateway_api` or `ingress`.", "managed"],
  ZENITH_MANAGED_GATEWAY_CLASS: ["no", "`zenith`", "no", "GatewayClass.", "managed"],
  ZENITH_MANAGED_GATEWAY_NAMESPACE: ["no", "`zenith-gateway`", "no", "Gateway namespace.", "managed"],
  ZENITH_MANAGED_GATEWAY_NAME: ["no", "`zenith-gateway`", "no", "Gateway name.", "managed"],
  ZENITH_MANAGED_GATEWAY_LISTENER: ["no", "unset", "no", "Listener sectionName.", "managed"],
  ZENITH_MANAGED_INGRESS_CLASS: ["when gateway mode = ingress", "unset", "no", "IngressClass.", "managed"],
  ZENITH_MANAGED_CLUSTER_ISSUER: ["no", "`zenith-letsencrypt-dns01`", "no", "cert-manager ClusterIssuer.", "managed"],
  ZENITH_MANAGED_HTTP_CLUSTER_ISSUER: ["no", "unset (no custom domains)", "no", "HTTP-01 issuer for custom domains.", "managed"],
  ZENITH_MANAGED_INTERNAL_CIDRS: ["no", "unset", "no", "Extra CIDRs tenants must never reach.", "managed"],
  ZENITH_MANAGED_REGISTRY: ["no (yes for builds)", "unset", "no", "Platform registry host[:port][/prefix].", "managed"],
  ZENITH_MANAGED_OBJECT_STORAGE_ENDPOINT: ["no", "unset", "no", "S3-compatible endpoint (needs bucket).", "managed"],
  ZENITH_MANAGED_OBJECT_STORAGE_BUCKET: ["with _ENDPOINT", "unset", "no", "Shared bucket.", "managed"],
  ZENITH_MANAGED_OBJECT_STORAGE_PREFIX: ["no", "`tenants`", "no", "Key prefix root.", "managed"],
  ZENITH_MANAGED_OBJECT_STORAGE_REGION: ["no", "unset", "no", "Storage region.", "managed"],
  ZENITH_MANAGED_OBJECT_STORAGE_IAM_ENDPOINT: ["no", "AWS IAM", "no", "IAM-compatible API endpoint.", "managed"],
  ZENITH_MANAGED_OBJECT_STORAGE_ADMIN_CONNECTION: ["no", "unset", "no", "`<workspaceId>/<connectionId>` used to revoke tenant keys.", "managed"],
  ZENITH_MANAGED_DB_PROVIDER: ["no", "unset", "no", "`neon` only.", "managed"],
  ZENITH_MANAGED_DB_API_BASE: ["no", "`https://console.neon.tech/api/v2`", "no", "Managed DB API base.", "managed"],
  ZENITH_MANAGED_DB_REGION: ["with a DB provider", "unset", "no", "Provider region id.", "managed"],
  ZENITH_MANAGED_DB_ORG_ID: ["no", "unset", "no", "Provider organization id.", "managed"],
  ZENITH_MANAGED_DB_EGRESS: ["no", "empty (fail closed)", "no", "Comma list of cidr:port tenant DB egress.", "managed"],
  ZENITH_MANAGED_FQDN_ENGINE: ["no", "`none`", "no", "`none` or `cilium`.", "managed"],
  ZENITH_MANAGED_EGRESS_FQDNS: ["with FQDN engine cilium", "unset", "no", "Hostname egress allowlist.", "managed"],
  ZENITH_MANAGED_RUNTIME_CLASS: ["no (recommended: gVisor/Kata)", "unset", "no", "RuntimeClass every tenant pod must use.", "managed"],
  ZENITH_MANAGED_VAULT_SCOPE: ["no", "`zenith-platform`", "no", "Vault scope for platform credentials.", "managed"],
  ZENITH_MANAGED_DEFAULT_PLAN: ["no", "`free`", "no", "Tier while billing is disabled.", "managed"],
  ZENITH_MANAGED_BUILDER_IMAGE: ["for managed builds", "unset", "no", "Digest-pinned builder image.", "managed"],
  ZENITH_MANAGED_BUILD_NAMESPACE: ["no", "`zenith-build`", "no", "Build namespace.", "managed"],
  ZENITH_MANAGED_BUILD_PUSH_SECRET: ["no", "unset", "no (names a k8s Secret)", "dockerconfigjson Secret name.", "managed"],
  ZENITH_MANAGED_BUILD_REGISTRY_INSECURE: ["NEVER in prod", "unset", "no", "`1` = plain-http registry (local kind).", "managed"],
};

/** Family annotations for names not listed individually: [regex, required, secret, purpose]. Default comes from the scan. */
export const META_FAMILIES = [
  [/^ZENITH_OPS_/, "no", "no", "Admission / fairness / maintenance tuning (OPS-02); invalid values are ignored with an issue logged. src/lib/ops/config.ts"],
  [/^ZENITH_WORKER_FAIR_/, "no", "no", "Worker fair-queue tuning. src/lib/ops/config.ts"],
  [/^ZENITH_WORKER_/, "no", "no", "Execution worker tuning (bounded integer). workers/execution/config.ts, DEPLOYING.md §2.5/2.9"],
  [/^ZENITH_BILLING_(GRACE|NET)_DAYS$/, "no", "no", "Billing invoice timing (days)."],
  [/^(APPDATA|LOCALAPPDATA|PATH|PATHEXT|SYSTEMROOT|TEMP|TMP|USERPROFILE|HOME|USER|USERNAME|WINDIR|SHLVL|NODE_OPTIONS)$/, "n/a (OS)", "no", "OS-provided; read for binary lookup or to build a minimal child env."],
  [/^ZENITH_RELEASE_(BASE_URL|CHANNEL|KID|SEQ)$/, "n/a (release tooling)", "no", "go/build.sh release metadata."],
];

/**
 * Strings the scanner reports that are NOT variables. The renderer skips them;
 * tests/ops/env-inventory.test.ts carries the same list as its explicit allowlist.
 */
export const NOT_VARIABLES = new Set([
  "ZENITH_MANAGED_GATEWAY", "ZENITH_MANAGED_INGRESS", "ZENITH_MANAGED_KUBECONFIG", "ZENITH_MANAGED_OBJECT_STORAGE",
]);

/** Area order and titles. */
export const AREAS = [
  ["core", "Core runtime"],
  ["auth", "Auth / Supabase"],
  ["platformdb", "Platform database and migrations"],
  ["temporal", "Temporal"],
  ["worker", "Execution worker"],
  ["signing", "Signing keys and key custody"],
  ["github", "GitHub App"],
  ["cloud", "Cloud providers and portability"],
  ["builds", "Builds and release admission"],
  ["hosted", "Hosted apps (Revision 3)"],
  ["managed", "Zenith-managed substrate (`ZENITH_MANAGED_*`)"],
  ["ai", "AI"],
  ["billing", "Billing"],
  ["observability", "Observability"],
  ["ops", "Ops: admission, fairness, maintenance"],
  ["backups", "Backups and recovery"],
  ["retention", "Retention and data minimisation"],
  ["agent", "Agent access / MCP"],
  ["waitlist", "Waitlist"],
  ["email", "Email and alert delivery"],
  ["cli", "Operator CLI"],
  ["runner", "Go runner agent (zenith-runner / zenithd)"],
  ["edge", "Cloudflare edge worker bindings"],
  ["system", "Platform/OS-provided and child-process variables"],
  ["devtest", "Dev/test-only switches (never set in production)"],
  ["tooling", "Tooling only: scripts, CI, acceptance, release (never set on a production process)"],
];

const RUNTIME_PROCS = new Set(["web", "worker", "migrator", "cli", "edge", "build", "backup", "go"]);
const PROC_LABEL = { web: "web", worker: "worker", migrator: "migrator", cli: "cli", edge: "edge", build: "build", backup: "backup job",
  go: "go runner", scripts: "scripts", deploy: "deploy tooling", "lib (unreached)": "lib (unreached)" };

function autoArea(name, procs) {
  const runtime = procs.some((p) => RUNTIME_PROCS.has(p));
  if (!runtime) return /^ZENITH_TEST_/.test(name) ? "devtest" : "tooling";
  if (/^ZENITH_MANAGED_/.test(name)) return "managed";
  if (/^ZENITH_OPS_|^ZENITH_WORKER_FAIR_/.test(name)) return "ops";
  if (/^ZENITH_WORKER_/.test(name)) return "worker";
  if (/^ZENITH_TEMPORAL_/.test(name)) return "temporal";
  if (/^ZENITH_BILLING/.test(name)) return "billing";
  if (/^ZENITH_RELEASE_/.test(name)) return "tooling";
  if (/^(ARM|GOOGLE|OCI|TF)_|^AWS_/.test(name)) return "cloud";
  if (/^ZENITH_TEST_|_ALLOW_PRIVATE|MEMORY$/.test(name)) return "devtest";
  if (/^[A-Z]+$/.test(name) || /^(NODE|KUBERNETES)_/.test(name)) return "system";
  return "core";
}

const SECRET_RE = /(SECRET|TOKEN|PASSWORD|PASS$|PRIVATE|API_KEY|_JWK$|_KEY$|_KEYS$|DB_URL|DATABASE_URL|SMTP_URL|PGPASSWORD|CREDENTIAL)/;
function autoSecret(name) {
  if (/PUBLIC|_KEY_ID$|KMS/.test(name)) return "no?";
  if (/_FILE$/.test(name) && SECRET_RE.test(name.replace(/_FILE$/, ""))) return "file→secret?";
  if (/_REF$/.test(name)) return "ref?";
  return SECRET_RE.test(name) ? "**yes?**" : "no?";
}

const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/\n/g, " ");

/** Render docs/ops/ENV-INVENTORY.md from a scanJson() result. */
export function renderDoc(j) {
  const rows = new Map();
  const names = new Set([...Object.keys(j.vars), ...Object.keys(META)]);
  for (const n of [...names].sort()) {
    if (NOT_VARIABLES.has(n)) continue;
    const v = j.vars[n];
    const fam = META[n] ? undefined : META_FAMILIES.find(([re]) => re.test(n));
    const m = META[n] ?? (fam && [fam[1], v?.codeDefault !== undefined ? `\`${v.codeDefault}\`` : "—", fam[2], fam[3]]);
    const procs = v?.processes ?? [];
    const runtime = procs.some((p) => RUNTIME_PROCS.has(p));
    const area = m?.[4] ?? autoArea(n, procs);
    const readBy = m?.[5] ?? (procs.length ? procs.map((p) => PROC_LABEL[p] ?? p).join(", ") : "—");
    const files = v ? v.files.slice(0, 3).map((f) => `\`${f}\``).join(", ") + (v.files.length > 3 ? ` +${v.files.length - 3}` : "") : "none found by the scan (not read by code on this branch, or not yet)";
    let req, def, secret, purpose;
    if (m) [req, def, secret, purpose] = m;
    else {
      req = runtime ? "no†" : "n/a (tooling)";
      def = v?.codeDefault !== undefined ? `\`${v.codeDefault}\`` : "—";
      secret = autoSecret(n);
      purpose = "";
    }
    const note = [purpose, `Files: ${files}`].filter(Boolean).join(" ");
    const list = rows.get(area) ?? [];
    list.push(`| \`${n}\` | ${cell(req)} | ${cell(def)} | ${cell(secret)} | ${cell(readBy)} | ${cell(note)} |`);
    rows.set(area, list);
  }
  const total = Object.keys(j.vars).filter((n) => !NOT_VARIABLES.has(n)).length;
  const runtimeCount = Object.values(j.vars).filter((v) => v.processes.some((p) => RUNTIME_PROCS.has(p))).length;
  const out = [];
  out.push(`# Environment and secret inventory`, ``,
    `<!-- GENERATED by \`node scripts/ops/env-inventory.mjs --write\`. Edit annotations in that script (META), not here. -->`, ``,
    `Every environment variable Zenith's code reads, which process reads it, whether production needs it, and whether it is a secret.`,
    `The list is produced by a static scan (\`scripts/ops/env-inventory.mjs\`), and \`tests/ops/env-inventory.test.ts\` fails when code starts reading a variable that has no row here.`, ``,
    `**Scan result:** ${total} names (${runtimeCount} read by a runtime process: web, worker, migrator, CLI, edge, backup job, Go runner; the rest are scripts/CI/acceptance tooling).`, ``,
    PROD_MINIMUM, LEGEND);
  for (const [id, title] of AREAS) {
    const list = rows.get(id);
    if (!list?.length) continue;
    out.push(`## ${title}`, ``, `| Name | Required in prod | Default | Secret | Read by | Purpose / notes |`, `|---|---|---|---|---|---|`, ...list, ``);
  }
  const dyn = Object.entries(j.dynamic);
  if (dyn.length) {
    out.push(`## Dynamic name families`, ``, `Names built at run time (\`env[\\\`PREFIX_\${x}\\\`]\`); the scanner cannot expand them. All are acceptance tooling.`, ``,
      `| Pattern | Files |`, `|---|---|`, ...dyn.map(([d, fs]) => `| \`${cell(d)}\` | ${fs.map((f) => `\`${f}\``).join(", ")} |`), ``);
  }
  return `${out.join("\n")}\n`;
}

const PROD_MINIMUM = `## Production minimum (read this first)

\`.env.local.example\` is a **local demo** file: with it blank Zenith runs as one local admin. A production deployment needs, at least:

| Process | Must be set | Source of truth |
|---|---|---|
| web/API (api.env) | \`NODE_ENV=production\`, \`NEXT_PUBLIC_SUPABASE_URL\` + \`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY\` + \`NEXT_PUBLIC_SITE_URL\` (**build args**), \`SUPABASE_SERVICE_ROLE_KEY\`, \`SUPABASE_DB_URL\`, \`ZENITH_PLATFORM_DB=postgres\` + \`ZENITH_PLATFORM_DB_URL\`, \`ZENITH_STORE=postgres\`, \`ZENITH_HOSTED_STORE=postgres\`, \`ZENITH_SECRET_KEY\`, \`ZENITH_CONTROL_SIGNING_JWK\` (or \`_KMS_KEY_ID\`), \`ZENITH_OIDC_SIGNING_JWK\` (or \`_KMS_KEY_ID\`), \`ZENITH_OIDC_ISSUER\`, \`ZENITH_TEMPORAL_ADDRESS\` + \`_NAMESPACE\` + \`_TLS=true\` + (\`_API_KEY\` or mTLS files), \`ZENITH_AGENT_CONTROL=1\`, \`ZENITH_AGENT_ORIGIN\`, \`ZENITH_DATA\`; \`CRON_SECRET\` wherever \`/api/internal/tick/*\` is driven (always on Vercel) | \`environmentsFor()\` in scripts/deploy/installation.mjs; DEPLOYING.md §2 |
| execution worker (worker.env) | everything the web row lists except the build args and \`CRON_SECRET\`, plus \`ZENITH_PLAN_ARTIFACT_KEY\`, \`ZENITH_WORKER_PLAN_DIR\`; \`ZENITH_SECRET_KEY\` must be **64 hex** | workers/execution/entrypoint.ts, startup.ts; DEPLOYING.md §2.5 |
| platform migrator (migration.env) | \`NODE_ENV=production\`, \`ZENITH_PLATFORM_DB=postgres\`, \`ZENITH_PLATFORM_DB_URL\` (DIRECT 5432 URL), \`ZENITH_PLATFORM_DB_MAX=1\`; \`ZENITH_ALLOW_CONTRACT_MIGRATIONS\` only when applying a contract migration | scripts/platform/migrate.ts |
| backup job | \`ZENITH_PLATFORM_DB_URL\` (direct) or \`SUPABASE_DB_URL\`, \`ZENITH_BACKUP_AGE_RECIPIENTS\` (or \`_FILE\`); restore additionally \`ZENITH_BACKUP_AGE_IDENTITY_FILE\` (offline secret) + \`ZENITH_RESTORE_DB_URL\` | deploy/backup/*.sh *(added on fix/prod-infra)* |
| hosted apps (\`ZENITH_HOSTED_MODE=1\`) | \`ZENITH_CONTROL_ORIGIN\`, \`ZENITH_APP_DOMAIN\`, \`ZENITH_APP_SCHEME=https\`, \`ZENITH_BACKUP_TARGET\` + \`ZENITH_BACKUP_KEY\` (+ dir or S3), \`ZENITH_EVENTS_SALT\`; Cloudflare runtime adds \`ZENITH_CF_*\` + \`ZENITH_POLICY_SHARED_SECRET\` | docs/hosted/RUNBOOK-DEPLOY.md |
| auth fail-closed | Supabase config above; \`ZENITH_DEMO_MODE\` must stay unset | decision D1 (src/lib/supabase/env.ts, src/lib/server/auth-boot.ts) |

Secrets in that list: \`SUPABASE_SERVICE_ROLE_KEY\`, \`SUPABASE_DB_URL\`, \`ZENITH_PLATFORM_DB_URL\`, \`ZENITH_SECRET_KEY\`, \`ZENITH_PLAN_ARTIFACT_KEY\`, \`ZENITH_CONTROL_SIGNING_JWK\`, \`ZENITH_OIDC_SIGNING_JWK\`, \`ZENITH_TEMPORAL_API_KEY\` / \`ZENITH_TEMPORAL_TLS_KEY_FILE\` contents, \`CRON_SECRET\`, \`ZENITH_BACKUP_KEY\`, \`ZENITH_EVENTS_SALT\`, \`ZENITH_POLICY_SHARED_SECRET\`, \`ZENITH_CF_API_TOKEN\`, the age identity file, \`ZENITH_RESTORE_DB_URL\`. Keep them in a secret manager / k8s Secret (\`zenith-api-env\`, \`zenith-worker-env\`, \`zenith-migration-env\`), never in an image or a committed file.
`;

const LEGEND = `## How to read the tables

- **Required in prod**: \`yes\` = needed by every production deployment running the reading process; \`yes (platform)\` = the self-hosted/k8s control-plane install (installation.mjs, DEPLOYING.md); \`yes (hosted)\` = \`ZENITH_HOSTED_MODE=1\`; \`when …\` = conditional; \`no\` = optional (reviewed); **\`no†\`** = not individually reviewed — no fail-closed check was found by this audit and unset means the code default / feature off (check the file before relying on it); \`NEVER in prod\` = dev/test switch; \`n/a\` = not operator configuration.
- **Secret**: \`**yes**\` = the value is a secret; \`file→secret\` = the variable is a path, the file contents are secret; \`ref\` = a \`vault:\` reference (not secret itself); a trailing \`?\` means the column was inferred from the name only.
- **Read by** is the set of processes whose import graph (from their entrypoints) reaches a file that reads the variable: an upper bound, not proof the code path runs. Entrypoints: web = \`src/app/**\`, \`src/middleware.ts\`, \`next.config.ts\`; worker = \`workers/execution/entrypoint.ts\` + \`worker.ts\` (what docker/worker.Dockerfile bundles); migrator = \`scripts/platform/migrate.ts\`; cli = \`src/cli/bin.ts\`; edge = \`workers/*-worker.ts\`; backup job = \`deploy/backup/*\`; go runner = \`go/**\`; build = \`NEXT_PUBLIC_*\` (inlined at \`next build\`). \`lib (unreached)\` = a src/lib file no entrypoint imports statically (recovery tooling).
- *(added on fix/prod-infra)* marks variables introduced by parallel work on this branch.
`;

/* --------------------------------- CLI ------------------------------------ */

async function main(argv) {
  if (argv.includes("--json")) { process.stdout.write(`${JSON.stringify(scanJson(), null, 2)}\n`); return 0; }
  if (argv.includes("--write")) {
    fs.mkdirSync(path.dirname(DOC_PATH), { recursive: true });
    fs.writeFileSync(DOC_PATH, renderDoc(scanJson()));
    process.stdout.write(`wrote ${path.relative(ROOT, DOC_PATH)}\n`);
    return 0;
  }
  const j = scanJson();
  if (argv.includes("--check")) {
    const doc = documentedNames();
    const missing = Object.keys(j.vars).filter((n) => !doc.has(n) && !NOT_VARIABLES.has(n));
    if (missing.length) { process.stderr.write(`Undocumented env vars (add to docs/ops/ENV-INVENTORY.md):\n  ${missing.join("\n  ")}\n`); return 1; }
    process.stdout.write(`ok: ${j.count} env vars, all documented\n`);
    return 0;
  }
  const byProc = {};
  for (const v of Object.values(j.vars)) for (const p of v.processes) byProc[p] = (byProc[p] ?? 0) + 1;
  process.stdout.write(`${j.count - NOT_VARIABLES.size} env vars (+${NOT_VARIABLES.size} known non-variable strings) across ${j.scannedFiles} scanned files\n${JSON.stringify(byProc)}\n`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; });
}
