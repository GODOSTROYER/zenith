import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { FUNCTION_LIMIT_BYTES, measure, tracedBytes } from "../../scripts/ci/function-size.mjs";

const script = path.resolve("scripts/ci/function-size.mjs");
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }); });

/** A fake project with one route whose trace lists `traced` files of the given sizes (sparse, so cheap). */
function project(traced: Record<string, number>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "zenith-fn-size-"));
  dirs.push(root);
  const routeDir = path.join(root, ".next/server/app/api/x");
  fs.mkdirSync(routeDir, { recursive: true });
  fs.writeFileSync(path.join(routeDir, "route.js"), "module.exports = {};");
  for (const [file, size] of Object.entries(traced)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), "");
    fs.truncateSync(path.join(root, file), size);
  }
  const files = [...Object.keys(traced).map((f) => path.relative(routeDir, path.join(root, f))), "../../../../missing.json"];
  // A file listed twice is counted once.
  files.push(files[0]!);
  fs.writeFileSync(path.join(routeDir, "route.js.nft.json"), JSON.stringify({ version: 1, files }));
  return root;
}

describe("Vercel function size gate", () => {
  it("sums each traced regular file once, plus the entry, and ignores missing files", () => {
    const root = project({ "docs/a.json": 1_000, "node_modules/p/index.js": 2_000 });
    const trace = path.join(root, ".next/server/app/api/x/route.js.nft.json");
    expect(tracedBytes(trace)).toBe(3_000 + "module.exports = {};".length);
  });

  it("passes a function under the limit", () => {
    const root = project({ "node_modules/p/index.js": 10_000_000 });
    expect(measure(root).over).toEqual([]);
    const run = spawnSync(process.execPath, [script, root], { encoding: "utf8" });
    expect(run.status).toBe(0);
  });

  it("fails a function over Vercel's 250 MB limit", () => {
    const root = project({ "docs/huge.json": FUNCTION_LIMIT_BYTES });
    expect(measure(root).over.map((s: { trace: string }) => s.trace)).toEqual([".next/server/app/api/x/route.js.nft.json"]);
    const run = spawnSync(process.execPath, [script, root], { encoding: "utf8" });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("exceed the Vercel function size limit");
  });

  it("refuses to pass when there is no build to measure", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "zenith-fn-size-"));
    dirs.push(root);
    fs.mkdirSync(path.join(root, ".next/server"), { recursive: true });
    const run = spawnSync(process.execPath, [script, root], { encoding: "utf8" });
    expect(run.status).not.toBe(0);
  });
});
