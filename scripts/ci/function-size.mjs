#!/usr/bin/env node
// Fails when any traced Next.js server function would exceed Vercel's
// 250 MB uncompressed function limit. `next build` passes either way, so
// without this gate an oversized trace only shows up as a failed Vercel deploy
// (as it did when Next 16's Turbopack tracer pulled docs/ and tests/ into
// every function).
//
// Usage: node scripts/ci/function-size.mjs [projectDir]   (after `next build`)
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Vercel's documented limit, read as decimal megabytes to stay conservative. */
export const FUNCTION_LIMIT_BYTES = 250 * 1000 * 1000;

function* traceFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* traceFiles(full);
    else if (entry.name.endsWith(".nft.json")) yield full;
  }
}

/** Uncompressed bytes of every regular file one trace lists, plus its entry. */
export function tracedBytes(traceFile) {
  const dir = path.dirname(traceFile);
  const { files } = JSON.parse(readFileSync(traceFile, "utf8"));
  const unique = new Set([traceFile.slice(0, -".nft.json".length), ...files.map((f) => path.resolve(dir, f))]);
  let bytes = 0;
  for (const file of unique) {
    let stats;
    try { stats = statSync(file); } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    if (stats.isFile()) bytes += stats.size;
  }
  return bytes;
}

export function measure(projectDir, limit = FUNCTION_LIMIT_BYTES) {
  const serverDir = path.join(projectDir, ".next", "server");
  const traces = [...traceFiles(serverDir)];
  if (traces.length === 0) throw new Error(`No *.nft.json traces under ${serverDir}; run next build first.`);
  const sizes = traces.map((trace) => ({ trace: path.relative(projectDir, trace), bytes: tracedBytes(trace) }))
    .sort((a, b) => b.bytes - a.bytes);
  return { sizes, over: sizes.filter((s) => s.bytes > limit) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const projectDir = path.resolve(process.argv[2] ?? ".");
  const { sizes, over } = measure(projectDir);
  const mb = (bytes) => `${(bytes / 1e6).toFixed(1)} MB`;
  console.log(`${sizes.length} server functions; largest ${mb(sizes[0].bytes)} (${sizes[0].trace}); limit ${mb(FUNCTION_LIMIT_BYTES)}.`);
  if (over.length > 0) {
    for (const { trace, bytes } of over.slice(0, 20)) console.error(`  over limit: ${mb(bytes)} ${trace}`);
    console.error(`${over.length} server function(s) exceed the Vercel function size limit. Check outputFileTracingExcludes in next.config.ts.`);
    process.exit(1);
  }
}
