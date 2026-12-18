// Synthetic, temporary in-process evidence only. Nothing here is provider evidence or a candidate receipt.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { schema, verifyReceipt } from "../../scripts/deploy/beta-release-receipt.mjs";
import { RELEASE_FILES } from "../../scripts/deploy/pin-digests.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const program = path.join(root, "scripts/deploy/beta-release-receipt.mjs");
const hash = (v, alg = "sha256") => createHash(alg).update(v).digest("hex");
const candidate = hash("synthetic candidate", "sha1");
const old = hash("synthetic known good", "sha1");
const target = "alpha-17", platform = "linux/arm64", origin = "https://beta.zenith.tools";
const repository = "GODOSTROYER/zenith";
const at = hour => "2020-01-01T" + String(hour).padStart(2, "0") + ":00:00Z";
const signedRef = (name, sum) => name + "@sha256:" + sum;
const CO = "application/vnd.oci.image.config.v1+json", MI = "application/vnd.oci.image.manifest.v1+json", LI = "application/vnd.oci.image.index.v1+json";
function make(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zenith-receipt-unit-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name, content) => {
    const bytes = JSON.stringify(content);
    fs.writeFileSync(path.join(dir, name + ".json"), bytes);
    return { file: name + ".json", sha256: hash(bytes) };
  };
  const receipt = { version: "zenith.beta-release-receipt/v1", target, platform, reviewedCommit: candidate, images: {} };
  const actual = {}, prior = {};
  const read = ref => JSON.parse(fs.readFileSync(path.join(dir, ref.file)));
  const mutate = (owner, key, fn) => { const ref = owner[key], obj = read(ref); fn(obj); owner[key] = write(ref.file.slice(0, -5), obj); };
  for (const role of Object.keys(RELEASE_FILES)) {
    const name = "ghcr.io/godostroyer/zenith-" + role;
    const config = write(role + "-config", { os: "linux", architecture: "arm64", config: { Labels: { role } } });
    const manifest = write(role + "-manifest", { schemaVersion: 2, mediaType: MI, config: { mediaType: CO, digest: "sha256:" + config.sha256 }, layers: [{size: 1, digest: "sha256:" + hash(role + " test layer")}] });
    const index = role === "worker" ? write(role + "-index", { schemaVersion: 2, mediaType: LI, manifests: [
      { platform: { os: "linux", architecture: "arm64" }, mediaType: MI, digest: "sha256:" + manifest.sha256 },
      { platform: { os: "linux", architecture: "amd64" }, mediaType: MI, digest: "sha256:" + hash("test amd64") },
    ] }) : undefined;
    const subject = (index ?? manifest).sha256;
    const build = write(role + "-build", { _type: "https://in-toto.io/Statement/v1", predicateType: "https://slsa.dev/provenance/v1",
      subject: [{ name, digest: { sha256: subject } }], predicate: { buildDefinition: { resolvedDependencies: [
        { uri: "git+https://github.com/" + repository + "@refs/heads/main", digest: { gitCommit: candidate } }] },
      runDetails: { builder: { id: "https://github.com/" + repository + "/.github/workflows/image-proof.yml@refs/heads/main" }, metadata: { invocationId: "https://github.com/" + repository + "/actions/runs/1001/attempts/2", finishedOn: at(1) } } } });
    receipt.images[role] = { pin: signedRef(name, subject), build, manifest, config, ...(index ? {index} : {}) };
    const file = path.join(dir, RELEASE_FILES[role]);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "  image: " + name + ":sha-from-operator@sha256:" + subject + "\n");
    actual[role] = signedRef(name, manifest.sha256);
    prior[role] = signedRef(name, hash("synthetic old " + role));
  }
  function state(commit, refs, hour) {
    return { kind: "running", commit, target, observedAt: at(hour), ...Object.fromEntries(["api", "worker"].map(k => [k, { ready: true, readyReplicas: 2, updatedReplicas: 2, desiredReplicas: 2, revision: k + "-" + commit.slice(0, 9), manifestRef: refs[k] }])) };
  }
  function probe(commit, hour) {
    return { kind: "https", target, observedAt: at(hour), url: origin + "/api/readyz", finalUrl: origin + "/api/readyz", httpStatus: 200, tlsVerified: true, observedCommit: commit, observedApiRevision: "api-" + commit.slice(0, 9) };
  }
  const updates = { previous: state(old, prior, 2),
    migration: {kind:"migration", target, observedAt:at(3), commit:candidate, jobId:"job-321", manifestRef:actual.migrate, completed:true, exitCode:0 },
    running: state(candidate, actual, 4), https: probe(candidate, 5),
    rollback: {kind:"rollback", target, observedAt:at(6), operationId:"roll-429", fromCommit:candidate, toCommit:old, completed:true },
    restored: state(old, prior, 7), restoredHttps: probe(old, 8) };
  for (const [k, v] of Object.entries(updates)) receipt[k] = write(k, v);
  const opts = { receipt, pinRoot:dir, evidenceDir:dir, reviewedCommit:candidate, target, platform, origin };
  const cli = (replace = {}) => {
    const receiptFile = path.join(dir, "receipt.json"); fs.writeFileSync(receiptFile, JSON.stringify(receipt));
    const args = { "--receipt":receiptFile, "--pins-root":dir, "--evidence-dir":dir, "--reviewed-sha":candidate, "--target":target, "--platform":platform, "--origin":origin, ...replace };
    return spawnSync(process.execPath, [program, ...Object.entries(args).flat()], {encoding:"utf8"});
  };
  return { dir, receipt, mutate, read, opts, cli, verify: () => verifyReceipt(opts) };
}
test("CLI accepts only a consistent synthetic single-platform plus index receipt; success is named offline", t => {
  const x = make(t), result = x.cli();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {result:"consistent-offline", reviewedCommit:candidate, target, platform, restoredCommit:old});
});
test("CLI rejects the actual unresolved release pins without resolving anything", t => {
  const x = make(t); const res = x.cli({"--pins-root":root});
  // A future, genuinely pinned repository must still refuse a different candidate's evidence.
  assert.equal(res.status, 1); assert.match(res.stderr, /rendered/);
});
test("inspectable schema contains all three roles, all required observations and no generated receipt", () => {
  const res = spawnSync(process.execPath, [program, "--schema"], {encoding:"utf8"});
  assert.equal(res.status, 0); assert.deepEqual(JSON.parse(res.stdout), schema);
  assert.deepEqual(new Set(schema.properties.images.required), new Set(["api","worker","migrate"]));
  assert.ok(schema.required.includes("restoredHttps")); assert.equal(schema.examples, undefined);
});
for (const [label, change, reason] of [
  ["missing migrator", x => {delete x.receipt.images.migrate;}, /migrate: missing/],
  ["unexpected key", x => {x.receipt.providerCredentials = {};}, /unexpected field/],
  ["receipt chosen SHA", x => {x.opts.reviewedCommit = old;}, /reviewedCommit/],
  ["zero SHA", x => {x.opts.reviewedCommit = x.receipt.reviewedCommit = "0".repeat(40);}, /reviewedCommit/],
  ["wrong environment", x => {x.opts.target = "sandbox-2";}, /target/],
  ["wrong architecture", x => {x.opts.platform = x.receipt.platform = "linux/amd64";}, /platform/],
  ["floating image tag", x => {x.receipt.images.api.pin = "ghcr.io/godostroyer/zenith-api:latest";}, /pinned/],
  ["zero image digest", x => {x.receipt.images.api.pin = signedRef("ghcr.io/godostroyer/zenith-api","0".repeat(64));}, /pinned/],
  ["placeholder registry", x => {x.receipt.images.api.pin = x.receipt.images.api.pin.replace("ghcr.io","registry.invalid");}, /pinned/],
  ["swapped workload pins", x => {x.receipt.images.api = x.receipt.images.worker;}, /rendered/],
  ["wrong build repository", x => x.mutate(x.receipt.images.api, "build", o => {o.predicate.buildDefinition.resolvedDependencies[0].uri = "git+https://github.com/unrelated/repo@main";}), /reviewed repository/],
  ["wrong build SHA", x => x.mutate(x.receipt.images.api, "build", o => {o.predicate.buildDefinition.resolvedDependencies[0].digest.gitCommit = old;}), /reviewed repository/],
  ["unrelated builder", x => x.mutate(x.receipt.images.api, "build", o => {o.predicate.runDetails.builder.id = "https://github.com/not-zenith/other/.github/workflows/images.yml@main";}), /identifiable build workflow/],
  ["unrelated build job", x => x.mutate(x.receipt.images.api, "build", o => {o.predicate.runDetails.metadata.invocationId = "https://github.com/not-zenith/other/actions/runs/4";}), /Actions run/],
  ["unpublished build archive", x => x.mutate(x.receipt.images.api, "build", o => {o.subject[0].name = "images/zenith.oci.tar";}), /build subject/],
  ["unproven index", x => {delete x.receipt.images.worker.index;}, /index/],
  ["unproven platform child", x => {x.receipt.images.worker.manifest = x.receipt.images.api.manifest; x.receipt.images.worker.config = x.receipt.images.api.config;}, /descriptor/],
  ["bytes of immutable record modified", x => fs.appendFileSync(path.join(x.dir,x.receipt.https.file), " "), /evidence bytes/],
  ["unsafe path", x => {x.receipt.previous.file = "../outside";}, /invalid value/],
  ["symlink input", x => {const p = path.join(x.dir,"linked.json"); fs.symlinkSync(x.receipt.previous.file,p); x.receipt.previous.file = "linked.json";}, /regular file/],
  ["missing observation", x => {delete x.receipt.rollback;}, /missing/],
  ["migration not completed", x => x.mutate(x.receipt,"migration",o=>{o.completed=false;}), /migration.completed/],
  ["wrong migrated image", x => x.mutate(x.receipt,"migration",o=>{o.manifestRef=x.receipt.images.api.pin;}), /completed migrator/],
  ["wrong workload runtime digest kind", x => x.mutate(x.receipt,"running",o=>{o.worker.manifestRef=x.receipt.images.worker.pin;}), /expected platform manifest/],
  ["partially rolled or mixed replicas", x=>x.mutate(x.receipt,"running",o=>{o.api.updatedReplicas=1;}), /incomplete rollout/],
  ["zero serving replicas", x=>x.mutate(x.receipt,"running",o=>{o.api.desiredReplicas=o.api.updatedReplicas=o.api.readyReplicas=0;}), /integer/],
  ["not ready", x => x.mutate(x.receipt,"running",o=>{o.worker.ready=false;}), /worker.ready/],
  ["wrong observation scope", x => x.mutate(x.receipt,"https",o=>{o.target="dev";}), /target/],
  ["unverified TLS", x => x.mutate(x.receipt,"https",o=>{o.tlsVerified=false;}), /tlsVerified/],
  ["redirected HTTPS", x => x.mutate(x.receipt,"https",o=>{o.finalUrl=origin+"/login";}), /origin, commit and API revision/],
  ["200 wrong commit", x => x.mutate(x.receipt,"https",o=>{o.observedCommit=old;}), /origin, commit and API revision/],
  ["200 wrong revision", x => x.mutate(x.receipt,"https",o=>{o.observedApiRevision="old-rs";}), /origin, commit and API revision/],
  ["credential-bearing endpoint", x => x.mutate(x.receipt,"https",o=>{o.url=origin+"/api?token=sensitive";}), /credential-free/],
  ["future or misordered proof", x => x.mutate(x.receipt,"running",o=>{o.observedAt=at(2);}), /chronology/],
  ["observation from future", x=>x.mutate(x.receipt,"running",o=>{o.observedAt="2099-01-01T00:00:00Z";}), /future/],
  ["replayed pre-drill snapshot", x=>{x.receipt.restored=x.receipt.previous;}, /chronology/],
  ["unexercised rollback", x=>x.mutate(x.receipt,"rollback",o=>{o.toCommit=candidate;}), /rollback/],
  ["prior release not restored", x=>x.mutate(x.receipt,"restored",o=>{o.api.manifestRef=x.receipt.images.api.pin;}), /restore/],
  ["restored probe checked another endpoint", x=>x.mutate(x.receipt,"restoredHttps",o=>{o.url=o.finalUrl=origin+"/other";}), /same endpoint/],
]) test("rejects " + label, t => { const x = make(t); change(x); assert.throws(x.verify, reason); });
