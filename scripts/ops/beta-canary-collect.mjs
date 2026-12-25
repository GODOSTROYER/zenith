#!/usr/bin/env node
// Turns real readings into canary observation records. It writes down what was observed, never what was hoped for:
// a wrong status or revision is recorded as such, and a reading that cannot be made writes nothing.
import { constants, openSync, closeSync, statSync, writeSync } from "node:fs";
import { request } from "node:https";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { digest, OBS, readDocument, readScope, sourceOf, target } from "./beta-canary.mjs";

const REVISION_HEADER = "x-zenith-canary-revision";
const REVISION_META = /<meta\s+name="zenith-canary-revision"\s+content="([A-Za-z0-9][A-Za-z0-9_.@-]{0,95})"\s*\/?>/gi;
const BODY_LIMIT = 64 * 1024;
const FRESH_MS = 10 * 60 * 1000;

/** One GET that follows nothing. Node verifies the certificate and host name; a failure rejects, so an answer means verified. */
export function probe(origin, options = {}) {
  return new Promise((resolve, reject) => {
    const req = request(`${origin}/`, { method: "GET", agent: false, headers: { accept: "text/html", "cache-control": "no-cache" }, ...options, rejectUnauthorized: true }, (res) => {
      const parts = []; let size = 0;
      res.on("data", (part) => { size += part.length; if (size > BODY_LIMIT) { req.destroy(Error("body-too-large")); return; } parts.push(part); });
      res.on("error", reject);
      res.on("end", () => resolve({ status: res.statusCode, header: res.headers[REVISION_HEADER], body: Buffer.concat(parts).toString("utf8"), tlsVerified: res.socket.authorized === true }));
    });
    req.setTimeout(10_000, () => req.destroy(Error("timed-out")));
    req.on("error", reject);
    req.end();
  });
}

export function servedRevision({ header, body }) {
  const found = new Set([...(typeof header === "string" ? [header] : []), ...[...body.matchAll(REVISION_META)].map((m) => m[1])]);
  if (found.size !== 1) throw Error(found.size ? "revision-marker-ambiguous" : "revision-marker-missing");
  return [...found][0];
}

export async function httpsFacts(scope, options) {
  let answer;
  try { answer = await probe(scope.origin, options); } catch { throw Error("https-reading-failed"); }
  if (!answer.tlsVerified) throw Error("https-reading-failed");
  return { finalOrigin: scope.origin, tlsVerified: true, httpStatus: answer.status, followedRedirects: 0, servedRevision: servedRevision(answer) };
}

/** `maintenance` is the answer of GET /api/admin/ops/maintenance; `refusal` is { status, body } of one real start tried while paused. */
export function pauseFacts(maintenance, refusal) {
  const drain = maintenance?.drain, mode = maintenance?.effective?.mode;
  const counts = ["queuedOperations", "runningOperations", "queuedRunnerJobs", "activeRunnerJobs"];
  if (typeof mode !== "string" || !drain || typeof drain.drained !== "boolean" || !counts.every((k) => Number.isSafeInteger(drain[k]))) throw Error("maintenance-reading-invalid");
  const code = refusal?.body?.error?.code ?? refusal?.body?.code;
  // Both codes are thrown before an operation is claimed (src/lib/ops/admission.ts).
  const refused = refusal?.status === 503 && ["maintenance_dispatch_paused", "maintenance_read_only"].includes(code);
  return { mode, newDispatch: refused ? "refused-before-claim" : "not-refused", drained: drain.drained, ...Object.fromEntries(counts.map((k) => [k, drain[k]])) };
}

export function writeObservation({ scope, scopeDigest, gate, facts, outDir }, now = Date.now()) {
  const record = { format: OBS, gate, scopeDigest, target: target(scope), source: sourceOf(gate, scope), recordedBy: scope.operator, observedAt: new Date(now).toISOString(), facts };
  const bytes = Buffer.from(`${JSON.stringify(record, null, 2)}\n`);
  const fd = openSync(join(outDir, `${gate}.json`), constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { writeSync(fd, bytes); } finally { closeSync(fd); }
  return { gate, sha256: digest(bytes), facts };
}

function freshDocument(file, now) {
  const age = now - statSync(file).mtimeMs;
  if (!(age >= -1000 && age <= FRESH_MS)) throw Error("reading-too-old");
  return readDocument(file);
}

const usage = `Usage: node scripts/ops/beta-canary-collect.mjs https baseline|https SCOPE.json APPROVED_SCOPE_SHA256 OUT_DIR
       node scripts/ops/beta-canary-collect.mjs pause MAINTENANCE.json REFUSAL.json SCOPE.json APPROVED_SCOPE_SHA256 OUT_DIR`;
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [kind, ...a] = process.argv.slice(2);
  try {
    if (kind === "https" && a.length === 4 && ["baseline", "https"].includes(a[0])) {
      const scope = readScope(a[1], a[2]);
      console.log(JSON.stringify(writeObservation({ scope, scopeDigest: a[2], gate: a[0], facts: await httpsFacts(scope), outDir: a[3] })));
    } else if (kind === "pause" && a.length === 5) {
      const scope = readScope(a[2], a[3]), now = Date.now();
      console.log(JSON.stringify(writeObservation({ scope, scopeDigest: a[3], gate: "pause", facts: pauseFacts(freshDocument(a[0], now), freshDocument(a[1], now)), outDir: a[4] })));
    } else if (kind === "--help") console.log(usage);
    else { console.error(usage); process.exitCode = 2; }
  } catch (error) {
    console.error(JSON.stringify({ status: "NOT_RECORDED", reason: /^[a-z-]+$/.test(error?.message ?? "") ? error.message : error?.code === "EEXIST" ? "record-already-exists" : "reading-failed" }));
    process.exitCode = 1;
  }
}
