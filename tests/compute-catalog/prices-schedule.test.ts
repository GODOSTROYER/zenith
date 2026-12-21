import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, readlink, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const exec = promisify(execFile);
it.skipIf(process.platform !== "linux")("hybrid timers keep the last tariff generation on failure and publish only explicit scoped inputs", async () => {
  const dir = await mkdtemp(join(tmpdir(), "zenith-prices-schedule-"));
  try {
    const bin = join(dir, "bin"), state = join(dir, "state"), log = join(dir, "calls");
    await mkdir(bin);
    // Exercise the installed command-line contracts using local test responses.
    const npm = join(bin, "npm");
    await writeFile(npm, `#!/usr/bin/env bash
set -eu
job=$3; shift 4
printf '%s %s\\n' "$job" "$*" >> "$LOG"
[[ "$job" != "$FAIL_JOB" ]] || exit 1
while (( "$#" )); do
  case "$1" in --out|--db) file=$2; if [[ "$job" == compute:prices || "$1" == --out ]]; then echo '[]' > "$file"; fi; shift 2 ;; *) shift;; esac
done
`);
    await chmod(npm, 0o700);
    const script = resolve("deploy/compute-prices/refresh.sh");
    const env = { ...process.env, PATH: bin + ":" + process.env.PATH, STATE_DIRECTORY: state, LOG: log, FAIL_JOB: "",
      ZENITH_COMPUTE_CATALOG_PATH: join(dir, "hardware"), ZENITH_COMPUTE_PRICE_BOOK_DIR: join(dir, "books"),
      ZENITH_PRICE_WORKSPACE_ID: "work", ZENITH_PRICE_ENVIRONMENT_ID: "env", ZENITH_PRICE_SOURCES: "aws azure",
      ZENITH_PRICE_OPTION_PROVIDERS: "azure", ZENITH_PRICE_AWS_SERVICE: "all", ZENITH_PRICE_AWS_SPOT_REGIONS: "us-east-1",
      ZENITH_PRICE_BINDINGS: join(dir, "bindings.json") };
    await exec("bash", [script, "tariffs"], { env });
    const initial = await readlink(join(state, "tariffs-current"));
    await expect(exec("bash", [script, "tariffs"], { env: { ...env, FAIL_JOB: "compute:native-options" } })).rejects.toThrow();
    expect(await readlink(join(state, "tariffs-current"))).toBe(initial);
    await exec("bash", [script, "publish"], { env });
    const calls = (await readFile(log, "utf8")).trim().split("\n");
    expect(calls[0]).toMatch(/compute:prices sync --provider aws/);
    expect(calls[0]).not.toContain("--service");
    expect(calls.at(-2)).toContain("compute:spot --regions us-east-1");
    expect(calls.at(-1)).toContain("publish --workspace work --environment env");
    expect(calls.at(-1)).toContain("tariffs-current/azure-options.json");
    expect(calls.at(-1)).toContain("--bindings " + env.ZENITH_PRICE_BINDINGS);
    expect(calls.at(-1)).not.toContain("aws-options.json");
  } finally { await rm(dir, { recursive: true, force: true }); }
});
