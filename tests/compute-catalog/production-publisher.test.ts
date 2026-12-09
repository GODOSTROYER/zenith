import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";

it("schedules the paired publisher at the same root as the existing rollout override", () => {
  const unit = readFileSync("deploy/compute-catalog/zenith-compute-catalog.service", "utf8");
  expect(unit.split("\n").filter(line => line.startsWith("ExecStart="))).toEqual([
    "ExecStart=/opt/zenith/deploy/compute-catalog/refresh-reconciled.sh /etc/zenith/compute-catalog.json /var/lib/zenith/compute-catalog",
  ]);
  expect(unit).toContain("StateDirectory=zenith/compute-catalog\n");
});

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
    if [[ -n "$EXPECTED_SEED" ]]; then
      [[ -f "$last" && "$(cat -- "$last")" = "$EXPECTED_SEED" ]] || exit 91
    else
      [[ ! -e "$last" ]] || exit 92
    fi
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
    const run = (state: string, rows: number, expectedSeed = "") => spawnSync("bash", [resolve("deploy/compute-catalog/refresh-reconciled.sh"), join(dir, "plan"), publish],
      { encoding: "utf8", env: { ...process.env, PATH: join(dir, "bin") + ":" + process.env.PATH, REAL_NODE: process.execPath, OUTCOME: state, ROWS: String(rows), EXPECTED_SEED: expectedSeed } });
    execFileSync("bash", ["-n", resolve("deploy/compute-catalog/refresh-reconciled.sh")]);
    expect(run("blocked", 0).status).toBe(2);
    expect(existsSync(join(publish, "current"))).toBe(false);
    const legacy = join(publish, "catalog.sqlite");
    writeFileSync(legacy, "legacy publication");
    expect(run("partial", 1, "legacy publication").status).toBe(2);
    const active = readlinkSync(join(publish, "current"));
    expect(readFileSync(join(publish, "current/catalog.sqlite"), "utf8")).toContain("partial");
    expect(run("blocked", 0, "generation partial").status).toBe(2);
    expect(run("failed", 0, "generation partial").status).toBe(1);
    expect(readlinkSync(join(publish, "current"))).toBe(active);
    expect(run("verified", 1, "generation partial").status).toBe(0);
    expect(readlinkSync(join(publish, "current"))).not.toBe(active);
    expect(readFileSync(legacy, "utf8")).toBe("legacy publication");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
