#!/usr/bin/env node
/**
 * Typecheck only the given files/folders (plus whatever they import).
 *
 *   node scripts/redesign/typecheck-paths.mjs src/components/ui src/lib/stubs
 *
 * The full `npm run typecheck` takes about three minutes; several workers running
 * it at once starve the machine. This checks a subset with the project's own
 * compiler options. The full typecheck is still the gate before a branch is done.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = process.cwd();
const targets = process.argv.slice(2);
if (targets.length === 0) {
  console.error("usage: node scripts/redesign/typecheck-paths.mjs <path> [<path>…]");
  process.exit(2);
}
const include = [path.join(root, "next-env.d.ts"), path.join(root, "src/**/*.d.ts")];
for (const target of targets) {
  const abs = path.resolve(root, target);
  if (!fs.existsSync(abs)) {
    console.error(`no such path: ${target}`);
    process.exit(2);
  }
  include.push(fs.statSync(abs).isDirectory() ? path.join(abs, "**/*") : abs);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zenith-tsc-"));
const config = path.join(dir, "tsconfig.json");
fs.writeFileSync(
  config,
  JSON.stringify({
    extends: path.join(root, "tsconfig.json"),
    compilerOptions: { incremental: false, noEmit: true, baseUrl: root, rootDir: root },
    include,
    exclude: [path.join(root, "node_modules")],
  })
);
const tsc = path.join(root, "node_modules/typescript/bin/tsc");
const result = spawnSync(process.execPath, [tsc, "--noEmit", "-p", config], { stdio: "inherit", cwd: root });
fs.rmSync(dir, { recursive: true, force: true });
process.exit(result.status ?? 1);
