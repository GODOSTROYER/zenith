#!/usr/bin/env node
/**
 * `npm run dev:demo` / `npm run start:demo`: run Next with ZENITH_DEMO_MODE=1.
 *
 * D1 made the keyless, auth-off local demo an explicit opt-in: without
 * Supabase keys and without this flag every page and API answers 503, and a
 * production server refuses to start. This launcher is the opt-in for the
 * common "just try it on my laptop" case. It is a node script rather than
 * `ZENITH_DEMO_MODE=1 next dev` in package.json because that inline-env
 * syntax does not work in Windows shells, which this repo supports.
 *
 * Usage: node scripts/demo-mode.mjs <next args…>   e.g. `dev --turbopack -p 3400`
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const next = require.resolve("next/dist/bin/next");
const child = spawn(process.execPath, [next, ...process.argv.slice(2)], {
  stdio: "inherit",
  env: { ...process.env, ZENITH_DEMO_MODE: "1" },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
