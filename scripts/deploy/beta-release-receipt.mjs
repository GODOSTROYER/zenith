// Offline consistency gate only. This module never connects to a provider, registry or URL.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { RELEASE_FILES } from "./pin-digests.mjs";

const ROLES = Object.keys(RELEASE_FILES);
const field = (type, extra = {}) => ({ type, ...extra });
const string = field("string", { minLength: 1 });
const shape = (properties, optional = []) => ({
  type: "object", properties, required: Object.keys(properties).filter(k => !optional.includes(k)), additionalProperties: false,
});
const literal = value => ({ const: value });
const ref = shape({ file: field("string", { pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$" }), sha256: field("string", { pattern: "^[a-f0-9]{64}$" }) });
const sha = field("string", { pattern: "^[0-9a-f]{40}$" });
const image = shape({ pin: string, build: ref, manifest: ref, config: ref, index: ref }, ["index"]);
const triplet = schema => shape(Object.fromEntries(ROLES.map(k => [k, schema])));
export const schema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Zenith private beta release receipt (v1)",
  ...shape({ version: literal("zenith.beta-release-receipt/v1"), reviewedCommit: sha, target: string, platform: string,
    images: triplet(image), previous: ref, migration: ref, running: ref, https: ref, rollback: ref, restored: ref, restoredHttps: ref }),
};
const replicas = field("integer", { minimum: 1 });
const component = shape({ ready: literal(true), revision: string, manifestRef: string, desiredReplicas: replicas, readyReplicas: replicas, updatedReplicas: replicas });
const observation = (kind, fields) => shape({ kind: literal(kind), target: string, observedAt: string, ...fields });
const running = observation("running", { commit: sha, api: component, worker: component });
const migration = observation("migration", { commit: sha, jobId: string, manifestRef: string, completed: literal(true), exitCode: literal(0) });
const probe = observation("https", { url: string, finalUrl: string, httpStatus: literal(200), tlsVerified: literal(true), observedCommit: sha, observedApiRevision: string });
const rollback = observation("rollback", { operationId: string, fromCommit: sha, toCommit: sha, completed: literal(true) });
schema.$defs = { evidenceFile: ref, runningObservation: running, migrationObservation: migration, httpsObservation: probe, rollbackObservation: rollback };
const INDEX_TYPES = ["application/vnd.oci.image.index.v1+json", "application/vnd.docker.distribution.manifest.list.v2+json"];
const MANIFEST_TYPES = ["application/vnd.oci.image.manifest.v1+json", "application/vnd.docker.distribution.manifest.v2+json"];
const CONFIG_TYPES = ["application/vnd.oci.image.config.v1+json", "application/vnd.docker.container.image.v1+json"];
const MAX = 8 * 1024 * 1024;
const fail = msg => { throw new Error(msg); };
const check = (test, msg) => { if (!test) fail(msg); };
const hash = bytes => createHash("sha256").update(bytes).digest("hex");

function validateShape(s, v, p) {
  if ("const" in s) { check(v === s.const, p + ": unexpected value"); return; }
  if (s.type === "object") {
    check(v && typeof v === "object" && !Array.isArray(v), p + ": object required");
    for (const k of s.required) check(Object.hasOwn(v, k), p + "." + k + ": missing");
    for (const k of Object.keys(v)) {
      check(Object.hasOwn(s.properties, k), p + ": unexpected field");
      validateShape(s.properties[k], v[k], p + "." + k);
    }
  } else if (s.type === "integer") {
    check(Number.isSafeInteger(v) && v >= s.minimum, p + ": expected a positive integer");
  } else {
    check(typeof v === "string" && v.length > 0 && (!s.pattern || new RegExp(s.pattern).test(v)), p + ": invalid value");
  }
}
function readBytes(file, label) {
  const st = fs.lstatSync(file);
  check(st.isFile() && !st.isSymbolicLink() && st.size > 0 && st.size <= MAX, label + ": expected a nonempty, regular file under 8 MiB");
  return fs.readFileSync(file);
}
function json(bytes, label) {
  try { return JSON.parse(bytes); } catch { fail(label + ": invalid JSON"); }
}
function unfilled(value) { return /^(.)\1+$/.test(value) || /^(?:deadbeef|0123456789abcdef)+$/.test(value); }
function validSha(value) { return typeof value === "string" && /^[a-f0-9]{40}$/.test(value) && !unfilled(value); }
function digest(value) { return typeof value === "string" && /^sha256:[0-9a-f]{64}$/.test(value) && !unfilled(value.slice(7)); }
function identifier(value) {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/.test(value) &&
    !/(?:^|[-_.:/])(?:example|placeholder|unverified|unknown|pending|todo|tbd|none|noop|skipped|simulated|fake|mock|demo|fixture)(?:$|[-_.:/])/i.test(value);
}
function realHost(name) {
  return /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(name) && name.includes(".") &&
    !/^(?:\d+\.)+\d+$/.test(name) && !/(?:^|\.)(?:localhost|local|test|invalid|example)$/.test(name) &&
    !/(?:^|\.)example\.(?:org|net|com)$/.test(name);
}
function httpsUrl(value, p) {
  let u; try { u = new URL(value); } catch { fail(p + ": expected HTTPS URL"); }
  check(u.protocol === "https:" && realHost(u.hostname) && !u.username && !u.password && !u.search && !u.hash, p + ": expected a credential-free HTTPS URL on a non-placeholder hostname");
  return u;
}
// Digest is mandatory even when an operator's rendered manifest retains a descriptive tag.
function parsePin(value, p) {
  const m = typeof value === "string" && /^([a-z0-9.-]+(?::\d+)?\/[a-z0-9]+(?:[._/-][a-z0-9]+)*)(?::[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,127})?@(sha256:[0-9a-f]{64})$/.exec(value);
  check(m && realHost(m[1].split("/")[0].split(":")[0]) && digest(m[2]), p + ": real, fully qualified digest-pinned registry image required");
  return { name: m[1], digest: m[2], ref: m[1] + "@" + m[2] };
}
function utc(value, p) {
  const t = Date.parse(value);
  check(typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) && Number.isFinite(t) &&
    new Date(t).toISOString() === value.replace(/(?<=\d{2}:\d{2}:\d{2})Z$/, ".000Z"), p + ": invalid UTC timestamp");
  return t;
}
function pinnedManifest(root, role) {
  const lines = [...readBytes(path.join(root, RELEASE_FILES[role]), role).toString("utf8").matchAll(/^\s*image:\s*([^\s#]+)\s*(?:#.*)?$/gm)];
  check(lines.length === 1, role + ": expected exactly one image field in rendered manifest");
  return parsePin(lines[0][1], role + ".rendered").ref;
}
function checkedRun(statement, name, subject, sha, repository, p) {
  check(statement?._type === "https://in-toto.io/Statement/v1" && statement.predicateType === "https://slsa.dev/provenance/v1", p + ": SLSA v1 build statement required");
  const subjects = statement.subject?.filter?.(s => s?.name === name);
  check(subjects?.length === 1 && subjects[0].digest?.sha256 === subject.slice(7), p + ": image build subject differs from the published image (archive hashes are not image digests)");
  const deps = statement.predicate?.buildDefinition?.resolvedDependencies;
  const prefix = "git+https://github.com/" + repository.toLowerCase();
  const sources = Array.isArray(deps) ? deps.filter(d => {
    const uri = d?.uri?.toLowerCase?.() ?? "";
    return [prefix + "@", prefix + ".git@", prefix + "#", prefix + ".git#"].some(pre => uri.startsWith(pre));
  }) : [];
  check(sources.length === 1 && sources[0].digest?.gitCommit === sha, p + ": build input does not bind the reviewed repository and commit");
  const builder = statement.predicate?.runDetails?.builder?.id;
  const builderPrefix = "https://github.com/" + repository.toLowerCase() + "/.github/workflows/";
  check(typeof builder === "string" && builder.toLowerCase().startsWith(builderPrefix) &&
    /^[a-zA-Z0-9._-]+\.ya?ml@[^\s?#]+$/.test(builder.slice(builderPrefix.length)), p + ": expected an identifiable build workflow in the source repository");
  const metadata = statement.predicate?.runDetails?.metadata ?? {};
  const run = httpsUrl(metadata.invocationId, p + ".run");
  const parts = run.pathname.toLowerCase().split("/");
  check(run.origin === "https://github.com" && parts.slice(1, 3).join("/") === repository.toLowerCase() &&
    /^\/[^/]+\/[^/]+\/actions\/runs\/[1-9]\d*(?:\/attempts\/[1-9]\d*)?$/.test(run.pathname), p + ": expected the repository's exact Actions run");
  return utc(metadata.finishedOn, p + ".finishedOn");
}
function verifyRole({ role, entry, pinRoot, platform, blob, reviewedCommit, repository }) {
  const p = "images." + role;
  const pin = parsePin(entry.pin, p + ".pin");
  check(pin.ref === pinnedManifest(pinRoot, role), p + ": rendered deployment pin differs from receipt");
  const child = blob(entry.manifest, p + ".manifest");
  const cfg = blob(entry.config, p + ".config");
  const childDigest = "sha256:" + entry.manifest.sha256;
  check(child.schemaVersion === 2 && MANIFEST_TYPES.includes(child.mediaType) && Array.isArray(child.layers) && child.layers.length > 0 &&
    child.layers.every(layer => digest(layer?.digest) && Number.isSafeInteger(layer.size) && layer.size > 0) &&
    CONFIG_TYPES.includes(child.config?.mediaType) && child.config.digest === "sha256:" + entry.config.sha256, p + ": expected image manifest and its exact config blob (not a config ID in place of a manifest)");
  const [os, architecture, variant] = platform.split("/");
  check(cfg.os === os && cfg.architecture === architecture && ((cfg.variant ?? "") === (variant ?? "") || (variant && !cfg.variant && entry.index)), p + ": image config does not match target platform");
  if (entry.index) {
    const index = blob(entry.index, p + ".index");
    check(pin.digest === "sha256:" + entry.index.sha256 && index.schemaVersion === 2 && INDEX_TYPES.includes(index.mediaType) && Array.isArray(index.manifests), p + ": invalid published registry index");
    const matches = index.manifests.filter(m => m?.platform?.os === os && m.platform.architecture === architecture && (m.platform.variant ?? "") === (variant ?? ""));
    check(matches.length === 1 && matches[0].digest === childDigest && matches[0].mediaType === child.mediaType, p + ": no unique platform descriptor for observed manifest");
  } else { check(pin.digest === childDigest, p + ": digest mismatch; supply the raw published index if this is a multi-platform pin"); }
  const finishedAt = checkedRun(blob(entry.build, p + ".build"), pin.name, pin.digest, reviewedCommit, repository, p + ".build");
  return { actual: pin.name + "@" + childDigest, repository: pin.name, finishedAt };
}

/** Read only the explicitly supplied local evidence files and the three annotated release manifests. */
export function verifyReceipt({ receipt, evidenceDir, pinRoot, reviewedCommit, target, platform, origin, repository = "GODOSTROYER/zenith", now = Date.now() }) {
  validateShape(schema, receipt, "receipt");
  check(validSha(reviewedCommit) && receipt.reviewedCommit === reviewedCommit, "reviewedCommit: must match the independently reviewed full commit");
  check(identifier(target) && receipt.target === target, "target: wrong/private-beta scope missing");
  check(/^linux\/(amd64|arm64)(?:\/v[1-9]\d*)?$/.test(platform) && receipt.platform === platform, "platform: expected the approved AWS target architecture");
  check(/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repository), "repository: expected owner/name");
  const base = httpsUrl(origin, "origin"); check(base.origin === origin, "origin: supply an HTTPS origin only, without trailing slash or a path");
  const blob = (r, p) => {
    const bytes = readBytes(path.join(evidenceDir, r.file), p);
    check(!unfilled(r.sha256) && hash(bytes) === r.sha256, p + ": evidence bytes do not match their recorded digest");
    return json(bytes, p);
  };
  const roles = Object.fromEntries(ROLES.map(role => [role, verifyRole({ role, entry: receipt.images[role], pinRoot, platform, blob, reviewedCommit, repository })]));
  check(new Set(ROLES.map(k => roles[k].repository)).size === ROLES.length, "images: expected distinct API, worker and migrator repositories");
  const specs = { previous: running, migration, running, https: probe, rollback, restored: running, restoredHttps: probe };
  const observations = {}, times = {};
  for (const [key, spec] of Object.entries(specs)) {
    const record = blob(receipt[key], key);
    validateShape(spec, record, key);
    check(record.target === target, key + ": target/environment mismatch");
    observations[key] = record; times[key] = utc(record.observedAt, key);
    check(times[key] <= now, key + ": observation is in the future");
  }
  const o = observations;
  const old = o.previous.commit;
  check(validSha(old) && old !== reviewedCommit, "previous: need a distinct known-good commit observed before the drill");
  check(o.migration.commit === reviewedCommit && identifier(o.migration.jobId) && parsePin(o.migration.manifestRef, "migration").ref === roles.migrate.actual, "migration: not the candidate's completed migrator");
  check(o.running.commit === reviewedCommit && o.restored.commit === old, "running/restored: observed commit mismatch");
  for (const role of ["api", "worker"]) {
    const previous = o.previous[role], candidate = o.running[role], restored = o.restored[role];
    check([previous, candidate, restored].every(row => row.readyReplicas === row.desiredReplicas && row.updatedReplicas === row.desiredReplicas), role + ": mixed or incomplete rollout");
    check(identifier(previous.revision) && identifier(candidate.revision) && identifier(restored.revision), role + ": missing workload revision");
    const oldPin = parsePin(previous.manifestRef, "previous." + role);
    check(oldPin.name === roles[role].repository && parsePin(candidate.manifestRef, "running." + role).ref === roles[role].actual, role + ": observed runtime image is not the expected platform manifest");
    check(parsePin(restored.manifestRef, "restored." + role).ref === oldPin.ref && restored.revision === previous.revision, role + ": rollback did not restore the previously observed workload");
  }
  check(["api", "worker"].some(role => parsePin(o.previous[role].manifestRef, role).ref !== roles[role].actual), "rollback: drill would not exercise an image change");
  check(o.rollback.fromCommit === reviewedCommit && o.rollback.toCommit === old && identifier(o.rollback.operationId), "rollback: completed operation does not connect candidate to previous revision");
  for (const [proof, state] of [["https", "running"], ["restoredHttps", "restored"]]) {
    const r = o[proof];
    check(httpsUrl(r.url, proof).origin === origin && r.finalUrl === r.url && r.observedCommit === o[state].commit && r.observedApiRevision === o[state].api.revision,
      proof + ": endpoint did not identify the expected origin, commit and API revision");
  }
  check(o.https.url === o.restoredHttps.url, "restoredHttps: must recheck the very same endpoint after rollback");
  check(ROLES.every(role => roles[role].finishedAt <= times.migration) && Object.keys(specs).every((k, i, keys) => i === 0 || times[keys[i - 1]] <= times[k]) && times.https < times.rollback,
    "chronology: expected build complete / prior snapshot / migration / ready / HTTPS / rollback / restored ready / restored HTTPS");
  return { result: "consistent-offline", reviewedCommit, target, platform, restoredCommit: old };
}

export function main(argv) {
  if (argv.length === 1 && argv[0] === "--schema") { console.log(JSON.stringify(schema, null, 2)); return 0; }
  const flags = { "--receipt": "receiptPath", "--evidence-dir": "evidenceDir", "--pins-root": "pinRoot", "--reviewed-sha": "reviewedCommit", "--target": "target", "--platform": "platform", "--origin": "origin" };
  const args = {};
  try {
    for (let i = 0; i < argv.length; i += 2) {
      const key = flags[argv[i]]; check(key && !Object.hasOwn(args, key) && argv[i + 1] && !argv[i + 1].startsWith("--"), "Unknown, duplicate or missing option");
      args[key] = argv[i + 1];
    }
    check(Object.values(flags).every(k => Object.hasOwn(args, k)), "Required: " + Object.keys(flags).join(" "));
    const receipt = json(readBytes(args.receiptPath, "receipt"), "receipt");
    console.log(JSON.stringify(verifyReceipt({ ...args, receipt })));
    return 0;
  } catch (err) {
    // Invalid inputs are never printed: filesystem errors may contain private paths.
    console.error("Receipt blocked: " + (typeof err?.code === "string" ? "local input unavailable (" + err.code + ")" : err.message));
    return 1;
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
