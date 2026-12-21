/**
 * `npm run setup` — one command between `git clone` and a running Zenith.
 *
 * It reports rather than requires: Node and Docker are checked and named, but
 * nothing here refuses to finish. Everything it does is idempotent and
 * non-destructive — an existing .env.local is never overwritten, and an
 * existing database is never re-seeded (seeding wipes the data directory, so
 * "the directory already has a state.json" is a hard stop, not a prompt).
 *
 * Run: npm run setup
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { isSupabaseConfigured } from "../src/lib/supabase/env";
import { nodeIsSupported, SUPPORTED_NODE_RANGE } from "../src/lib/node-runtime";

const root = process.cwd();
const ENV_FILE = path.join(root, ".env.local");
const ENV_EXAMPLE = path.join(root, ".env.local.example");

const ok = (msg: string) => console.log(`✓ ${msg}`);
const note = (msg: string) => console.log(`! ${msg}`);
/** A problem and the way out, always together. */
const problem = (msg: string, fix: string) => console.log(`✗ ${msg}\n  Fix: ${fix}`);

/* ------------------------------- environment ------------------------------- */

function checkNode(): void {
  if (nodeIsSupported(process.versions.node)) return ok(`Node v${process.versions.node}`);
  problem(
    `Node v${process.versions.node} is unsupported — Zenith requires ${SUPPORTED_NODE_RANGE} for the locked toolchain.`,
    "Install supported Node 22 from https://nodejs.org (or `nvm install 22.23.3`), then run `npm install && npm run setup` again."
  );
}

/** Optional everywhere: `npm run dev` never needs Docker. */
function checkDocker(): boolean {
  // `version` round-trips to the daemon; `--version` would only prove the CLI
  // is installed, which is exactly the case that fails later at `compose up`.
  const res = spawnSync("docker", ["version", "--format", "{{.Server.Version}}"], {
    encoding: "utf8",
    timeout: 6_000,
  });

  if (res.error && (res.error as NodeJS.ErrnoException).code === "ENOENT") {
    note(
      "Docker not found — that is fine. It is only needed for LocalStack (real S3/SQS) and the container run; install Docker Desktop later if you want either."
    );
    return false;
  }
  if (res.signal || res.error) {
    problem(
      "`docker version` did not answer within 6s — the daemon is wedged or still starting.",
      "On Windows this is usually the stale-socket crash: quit Docker Desktop, rename %LOCALAPPDATA%\\Docker\\run to run.stale, relaunch. See docs/RUNNING.md → Troubleshooting. Zenith runs without it."
    );
    return false;
  }
  if (res.status !== 0) {
    note("Docker is installed but the daemon is not running — start Docker Desktop when you want LocalStack or the container run.");
    return false;
  }
  ok(`Docker daemon ${res.stdout.trim()}`);
  return true;
}

/* --------------------------------- .env.local ------------------------------- */

function ensureEnvFile(): void {
  if (fs.existsSync(ENV_FILE)) return ok(".env.local already exists — left untouched.");
  if (!fs.existsSync(ENV_EXAMPLE))
    return problem(
      ".env.local.example is missing, so there is nothing to copy from.",
      "Restore it from git (`git checkout .env.local.example`) and run `npm run setup` again. Without .env.local, `npm run dev:demo` runs the auth-off local demo."
    );
  fs.copyFileSync(ENV_EXAMPLE, ENV_FILE);
  ok("created .env.local from .env.local.example — every value in it is optional and blank by design.");
}

/* ---------------------------------- seeding --------------------------------- */

/**
 * Seed only into a directory with no database in it. `npm run seed` calls
 * resetDb() and wipes what is there, so an existing state.json means somebody
 * has work here and setup must not touch it.
 */
function seedIfEmpty(): void {
  const dir = path.resolve(process.env.ZENITH_DATA?.trim() || path.join(root, ".data"));
  if (fs.existsSync(path.join(dir, "state.json")))
    return ok(`data directory ${dir} already has a database — not re-seeding (that would wipe it).`);

  console.log(`… seeding the demo workspace into ${dir}`);
  // npm is npm.cmd on Windows, which Node refuses to spawn without a shell.
  // Passed as one string rather than a command plus args array: with `shell`
  // set, an args array is concatenated unescaped and Node deprecates it.
  const res = spawnSync("npm run seed", { stdio: "inherit", shell: true });
  if (res.status === 0) return ok('seeded the "Kepler Labs" demo workspace.');
  problem(
    `seeding failed (npm run seed exited ${res.status ?? "on a signal"}).`,
    "Read the output above. Most often it is a stale .data directory — delete it and run `npm run seed` again. Zenith also starts empty and walks you through /onboarding."
  );
}

/* --------------------------------- next steps ------------------------------- */

function nextSteps(dockerUp: boolean): void {
  // D1: without keys `npm run dev` answers 503 everywhere; the keyless demo is
  // an explicit opt-in, so the first command offered is the one that works.
  const steps: string[][] = [];
  if (isSupabaseConfigured()) {
    steps.push(["npm run dev", "start Zenith on http://localhost:3400"]);
    steps.push(["npm run seed:users", "create the shared test accounts (Supabase keys are configured)"]);
  } else {
    steps.push(["npm run dev:demo", "start the auth-off local demo on http://localhost:3400 (no sign-in, you are admin)"]);
    steps.push([
      "(or) add Supabase keys to .env.local, then npm run dev",
      "sign-in and multi-user; plain `npm run dev` without keys or ZENITH_DEMO_MODE=1 answers 503",
    ]);
  }

  if (dockerUp)
    steps.push(["npm run localstack:up", "start LocalStack, so S3 buckets and SQS queues provision for real"]);

  steps.push(["npm run doctor", "re-check everything above at any time"]);

  const width = Math.max(...steps.map(([cmd]) => cmd.length));
  console.log("\nNext:\n");
  for (const [cmd, why] of steps) console.log(`  ${cmd.padEnd(width)}   # ${why}`);
  console.log("\nFull instructions: docs/RUNNING.md");
}

/* ----------------------------------- main ----------------------------------- */

console.log("\nZenith setup\n");
checkNode();
const dockerUp = checkDocker();
ensureEnvFile();
seedIfEmpty();
nextSteps(dockerUp);
