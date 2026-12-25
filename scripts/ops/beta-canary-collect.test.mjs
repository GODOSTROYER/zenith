// A local HTTPS server with a private certificate stands in for the canary app. Nothing outside this machine is contacted.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { digest, template } from "./beta-canary.mjs";
import { httpsFacts, pauseFacts, writeObservation } from "./beta-canary-collect.mjs";

const HOST = "canary.zenith-unit.net";
const now = Date.now(), at = (min) => new Date(now + min * 60_000).toISOString();
const scope = { ...template(), approvalId: "a", ownershipMode: "zenith-managed", managedTargetId: "managed-a", controlPlaneAccountId: "999999999999", buildId: "b-1", sourceCommit: "d".repeat(40),
  runId: "run", releaseCommit: "a".repeat(40), releaseReceiptSha256: "1".repeat(64), resourcePlanSha256: "2".repeat(64), awsAccountId: "111111111111", region: "eu-west-1", workspaceId: "ws", environmentId: "env",
  serviceId: "web", origin: `https://${HOST}`, candidateRevision: "r2", rollbackRevision: "r1", operator: "op-a", reviewer: "rev-b", stopOwner: "stop-c", cleanupOwner: "clean-d", windowStart: at(-30), windowEnd: at(60), ceilingUsdCents: 1000, maxActiveOperations: 1 };
async function app(t, answer) {
  const dir = mkdtempSync(join(tmpdir(), "zenith-collect-"));
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", `/CN=${HOST}`, "-addext", `subjectAltName=DNS:${HOST}`, "-keyout", join(dir, "k"), "-out", join(dir, "c")], { stdio: "ignore" });
  const ca = readFileSync(join(dir, "c"));
  const server = createServer({ key: readFileSync(join(dir, "k")), cert: ca }, (_req, res) => answer(res));
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true }); });
  const lookup = (_h, o, cb) => o.all ? cb(null, [{ address: "127.0.0.1", family: 4 }]) : cb(null, "127.0.0.1", 4);
  return { dir, options: { ca, port: server.address().port, lookup } };
}
const page = (revision) => (res) => res.end(`<html><meta name="zenith-canary-revision" content="${revision}"></html>`);

test("records the revision the origin really served", async (t) => {
  const { options } = await app(t, page("r2"));
  assert.deepEqual(await httpsFacts(scope, options), { finalOrigin: scope.origin, tlsVerified: true, httpStatus: 200, followedRedirects: 0, servedRevision: "r2" });
});
test("records a redirect or an error as it is, without following it", async (t) => {
  const { options } = await app(t, (res) => { res.writeHead(302, { location: "https://elsewhere.zenith-unit.net/", "x-zenith-canary-revision": "r1" }); res.end(); });
  assert.deepEqual(await httpsFacts(scope, options), { finalOrigin: scope.origin, tlsVerified: true, httpStatus: 302, followedRedirects: 0, servedRevision: "r1" });
});
test("no reading without a trusted certificate, a marker, or one unambiguous marker", async (t) => {
  const good = await app(t, page("r2"));
  await assert.rejects(httpsFacts(scope, { ...good.options, ca: undefined }), /https-reading-failed/);
  await assert.rejects(httpsFacts(scope, { ...good.options, ca: undefined, rejectUnauthorized: false }), /https-reading-failed/);
  await assert.rejects(httpsFacts(scope, (await app(t, (res) => res.end("ok"))).options), /revision-marker-missing/);
  await assert.rejects(httpsFacts(scope, (await app(t, (res) => { res.setHeader("x-zenith-canary-revision", "r1"); page("r2")(res); })).options), /revision-marker-ambiguous/);
  await assert.rejects(httpsFacts(scope, (await app(t, (res) => res.end("x".repeat(70_000)))).options), /https-reading-failed/);
});
const view = (mode = "dispatch_paused", drain = {}) => ({ effective: { mode }, drain: { queuedOperations: 0, runningOperations: 0, queuedRunnerJobs: 0, activeRunnerJobs: 0, drained: true, busiest: [], ...drain } });
const refused = { status: 503, body: { error: { code: "maintenance_dispatch_paused" } } };
test("a pause is recorded from both readings, including one that did not hold", () => {
  assert.equal(pauseFacts(view(), refused).newDispatch, "refused-before-claim");
  assert.equal(pauseFacts(view(), { status: 200, body: {} }).newDispatch, "not-refused");
  assert.equal(pauseFacts(view(), { status: 429, body: { error: { code: "rate_limited" } } }).newDispatch, "not-refused");
  assert.deepEqual(pauseFacts(view("off", { runningOperations: 1, drained: false }), refused), { mode: "off", newDispatch: "refused-before-claim", drained: false, queuedOperations: 0, runningOperations: 1, queuedRunnerJobs: 0, activeRunnerJobs: 0 });
  assert.throws(() => pauseFacts({ effective: { mode: "off" } }, refused), /maintenance-reading-invalid/);
});
test("records are private, never overwritten, and name the exact ownership target", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "zenith-collect-")); t.after(() => rmSync(dir, { recursive: true }));
  const scopeDigest = "f".repeat(64), input = { scope, scopeDigest, gate: "pause", facts: pauseFacts(view(), refused), outDir: dir };
  const written = writeObservation(input), bytes = readFileSync(join(dir, "pause.json"));
  assert.equal(written.sha256, digest(bytes));
  assert.equal(statSync(join(dir, "pause.json")).mode & 0o777, 0o600);
  const { target } = JSON.parse(bytes);
  assert.deepEqual([target.ownershipMode, target.managedTargetId, target.connectionId, target.buildId], ["zenith-managed", "managed-a", null, "b-1"]);
  assert.throws(() => writeObservation(input), { code: "EEXIST" });
});
test("the command needs the approved scope and recent readings", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "zenith-collect-")); t.after(() => rmSync(dir, { recursive: true }));
  const file = (name, value) => { const text = JSON.stringify(value); writeFileSync(join(dir, name), text); return digest(text); };
  const pin = file("scope", scope); file("m", view()); file("r", refused);
  const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL("./beta-canary-collect.mjs", import.meta.url)), ...args], { encoding: "utf8" });
  const pause = (sha) => run("pause", join(dir, "m"), join(dir, "r"), join(dir, "scope"), sha, dir);
  assert.match(pause("0".repeat(64)).stderr, /scope-pin-mismatch/);
  utimesSync(join(dir, "r"), new Date(now - 3_600_000), new Date(now - 3_600_000));
  assert.match(pause(pin).stderr, /reading-too-old/);
  file("r", refused);
  assert.equal(pause(pin).status, 0);
  assert.match(pause(pin).stderr, /record-already-exists/);
  assert.equal(run("https", "rollback", "x", "y", "z").status, 2);
});
