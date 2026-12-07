import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";

// Exercise real flock, staging, retention and atomic symlink switching without contacting a cloud.
it.skipIf(process.platform !== "linux")("publishes a partial receipt with admissions and preserves it across a blocked or failed refresh", () => {
  const dir = mkdtempSync(join(tmpdir(), "zenith-publish-")), publish = join(dir, "pub"), executable = join(dir, "bin/node");
  try {
    mkdirSync(join(dir, "bin"));
    writeFileSync(executable, `#!/usr/bin/env bash
set -eu
if [[ "$1" = --input-type=module ]]; then exec "$REAL_NODE" "$@"; fi
for last in "$@"; do :; done
case "$3" in
  *compute-catalog.ts)
    [[ "$OUTCOME" != failed ]] || exit 1
    echo "generation $OUTCOME" > "$last" ;;
  *reconcile-compute.ts)
    receipt=$last
    mkdir -p -- "$receipt"
    echo "{\\"state\\":\\"$OUTCOME\\",\\"admissions\\":{\\"rows\\":$ROWS}}" > "$receipt/coverage.json"
    [[ "$OUTCOME" = verified ]] || exit 2 ;;
  *) exit 64 ;;
esac
`);
    chmodSync(executable, 0o700);
    const run = (state: string, rows: number) => spawnSync("bash", [resolve("deploy/compute-catalog/refresh-reconciled.sh"), join(dir, "plan"), publish],
      { encoding: "utf8", env: { ...process.env, PATH: join(dir, "bin") + ":" + process.env.PATH, REAL_NODE: process.execPath, OUTCOME: state, ROWS: String(rows) } });
    execFileSync("bash", ["-n", resolve("deploy/compute-catalog/refresh-reconciled.sh")]);
    expect(run("blocked", 0).status).toBe(2);
    expect(existsSync(join(publish, "current"))).toBe(false);
    expect(run("partial", 1).status).toBe(2);
    const active = readlinkSync(join(publish, "current"));
    expect(readFileSync(join(publish, "current/catalog.sqlite"), "utf8")).toContain("partial");
    expect(run("blocked", 0).status).toBe(2);
    expect(run("failed", 0).status).toBe(1);
    expect(readlinkSync(join(publish, "current"))).toBe(active);
    expect(run("verified", 1).status).toBe(0);
    expect(readlinkSync(join(publish, "current"))).not.toBe(active);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
