#!/usr/bin/env node
// Read-only, offline review of one disposable AWS canary. No SDK, subprocess, registry, URLs or credentials.
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const SCOPE = "zenith.disposable-aws-canary.scope/v3";
export const OBS = "zenith.disposable-aws-canary.observation/v3";
export const REVIEW = "zenith.disposable-aws-canary.review/v3";
const DAY = 24 * 60 * 60 * 1000;
const LIMIT = 32 * 1024;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const shape = (obj, keys) => isObject(obj) && Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj, k));
const id = (s) => typeof s === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,95}$/.test(s);
const image = value => typeof value === "string" && /^sha256:[a-f0-9]{64}$/.test(value);
const resourceKeys = v => Array.isArray(v) && v.length > 0 && v.length <= 128 &&
  v.every(id) && new Set(v).size === v.length;
const sameKeys = (actual, expected) => resourceKeys(actual) && actual.length === expected.length &&
  actual.every(key => expected.includes(key));
const positive = (n) => Number.isSafeInteger(n) && n > 0;
const sha = (s) => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const git = (s) => typeof s === "string" && /^[a-f0-9]{40}$/.test(s);
export const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const same = (value, expected) => shape(value, Object.keys(expected)) && Object.keys(expected).every(k => value[k] === expected[k]);
function when(s) {
  // Reject impossible dates and timezone-less strings; compare in UTC.
  if (typeof s !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(s)) return NaN;
  const n = Date.parse(s);
  const normalized = s.includes(".") ? s : s.slice(0,-1) + ".000Z";
  return Number.isFinite(n) && new Date(n).toISOString() === normalized ? n : NaN;
}
function publicOrigin(value) {
  if (typeof value !== "string") return false;
  try {
    const u = new URL(value);
    const host = u.hostname;
    return u.protocol === "https:" && u.origin === value && !u.port && !/^[0-9.]+$/.test(host) &&
      host.length <= 253 && host.includes(".") && host.split(".").every(x => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x)) &&
      !/(?:^|\.)(?:localhost|local|internal|example|invalid|test)$|(?:^|\.)example\.(?:org|net|com)$/.test(host);
  } catch { return false; }
}
export function template() {
  return {
    format: SCOPE, purpose: "disposable-canary-only", dataProfile: "stateless", approvalId: null,
    runId: null, releaseCommit: null, releaseReceiptSha256: null, resourcePlanSha256: null, awsAccountId: null, region: null, workspaceId: null, environmentId: null,
    projectId: null, ownershipMode: null, targetBindingId: null, targetBindingVersion: null, edgeObserverId: null,
    candidateImageDigest: null, rollbackImageDigest: null, rollbackConfigDigest: null, expectedResourceKeys: [],
    serviceId: null, origin: null, sourceDatabaseId: null, restoreCopyId: null, candidateRevision: null, rollbackRevision: null, operator: null, reviewer: null,
    stopOwner: null, cleanupOwner: null, windowStart: null, windowEnd: null, ceilingUsdCents: null, stopBudgetUsdCents: null, maxActiveOperations: null,
  };
}
function validateScope(s, now) {
  if (!shape(s, Object.keys(template())) || s.format !== SCOPE || s.purpose !== "disposable-canary-only" ||
      !["stateless", "postgres-restore-copy"].includes(s.dataProfile)) return "scope-format";
  if (s.dataProfile === "stateless" ? s.sourceDatabaseId !== null || s.restoreCopyId !== null
    : !id(s.sourceDatabaseId) || !id(s.restoreCopyId) || s.sourceDatabaseId === s.restoreCopyId) return "scope-database";
  const fields = ["approvalId","runId","workspaceId","projectId","environmentId","serviceId","edgeObserverId","targetBindingId","candidateRevision","rollbackRevision",
    "operator","reviewer","stopOwner","cleanupOwner"];
  if (!fields.every(k => id(s[k])) || s.operator.toLowerCase() === s.reviewer.toLowerCase() ||
      s.candidateRevision === s.rollbackRevision || !git(s.releaseCommit) || !sha(s.releaseReceiptSha256) || !sha(s.resourcePlanSha256) || !publicOrigin(s.origin) ||
      typeof s.awsAccountId !== "string" || !/^(?!0{12}$)\d{12}$/.test(s.awsAccountId) ||
      typeof s.region !== "string" || !/^[a-z]{2}(?:-[a-z]+)+-[1-9]\d*$/.test(s.region) ||
      !["customer-owned","zenith-managed"].includes(s.ownershipMode) || !positive(s.targetBindingVersion) ||
      !image(s.candidateImageDigest) || !image(s.rollbackImageDigest) || !sha(s.rollbackConfigDigest) ||
      !resourceKeys(s.expectedResourceKeys) || !positive(s.ceilingUsdCents) || !positive(s.maxActiveOperations)) return "scope-values";
  if (!positive(s.stopBudgetUsdCents) || s.stopBudgetUsdCents >= s.ceilingUsdCents) return "scope-stop-threshold";
  // This drill proves an artifact rollback, not just a revision label change.
  if (s.candidateImageDigest === s.rollbackImageDigest) return "scope-images-not-distinct";
  const start = when(s.windowStart), end = when(s.windowEnd);
  if (!Number.isFinite(now) || !Number.isFinite(start) || !Number.isFinite(end) || end <= start || end-start > DAY ||
      now < start || now >= end) return "scope-window";
  return null;
}
// The named operator records the trusted gateway's independently cross-checked
// routing decision, not a revision header/body controlled by the workload.
const https = (s, revision, imageDigest) => ({ finalOrigin:s.origin, tlsVerified:true,
  httpStatus:200, followedRedirects:0, servedRevision:revision, servedImageDigest:imageDigest,
  identitySource:"gateway-release-binding", edgeObserverId:s.edgeObserverId });
const target = s => Object.fromEntries(["runId","releaseCommit","awsAccountId","region","workspaceId","projectId","environmentId","serviceId","ownershipMode","targetBindingId","targetBindingVersion"].map(k => [k,s[k]]));
const zeroDrain = {queuedOperations:0, runningOperations:0, queuedRunnerJobs:0, activeRunnerJobs:0};
// Facts are small, normalized readbacks, not an executable plan. No secret, free-form logs or response bodies.
const CHECKS = {
  controls: { source:"operator-control-readback", after:[], facts:(f,s) => same(f,{
    access:"invite-only", data:"synthetic-only", maxActiveOperations:s.maxActiveOperations,
    quotaAtLimit:"refused-before-claim", maxAppInstances:1, resourcePlanSha256:s.resourcePlanSha256, stopBudgetUsdCents:s.stopBudgetUsdCents, budgetAlert:"routed", stopOwner:s.stopOwner,
  }) },
  baseline: { source:"external-https", after:["controls"], facts:(f,s) => same(f,https(s,s.rollbackRevision,s.rollbackImageDigest)) },
  provider: { source:"aws-resource-readback", after:["baseline"], facts:(f,s) => same(f,{ state:"ready", revision:s.candidateRevision, imageDigest:s.candidateImageDigest, runningAppInstances:1 }) },
  https: { source:"external-https", after:["provider"], facts:(f,s) => same(f,https(s,s.candidateRevision,s.candidateImageDigest)) },
  database: { source:"disposable-postgres-readback", after:["provider"], facts:(f,s) =>
    shape(f,["sourceDatabaseId","restoredCopyId","seedFingerprint","readbackFingerprint","sourceBindingUnchanged"]) &&
    f.sourceDatabaseId === s.sourceDatabaseId && f.restoredCopyId === s.restoreCopyId &&
    sha(f.seedFingerprint) && f.readbackFingerprint === f.seedFingerprint && f.sourceBindingUnchanged === true },
  telemetry: { source:"operator-monitor-readback", after:["provider"], facts:(f,s) =>
    shape(f,["revision","matchingLogEvents","healthySamples","alertDelivery","acknowledgedBy"]) && f.revision === s.candidateRevision &&
    positive(f.matchingLogEvents) && positive(f.healthySamples) && f.alertDelivery === "delivered-and-acknowledged" && f.acknowledgedBy === s.stopOwner },
  pause: { source:"zenith-ops-readback", after:["https","telemetry","database"], facts:(f) =>
    isObject(f) && ["dispatch_paused","read_only"].includes(f.mode) && same(f,{
      mode:f.mode, newDispatch:"refused-before-claim", drained:true, ...zeroDrain,
    }) },
  rollback: { source:"rollback-and-external-https", after:["pause"], facts:(f,s) => same(f,{
    fromRevision:s.candidateRevision, targetRevision:s.rollbackRevision, providerRevision:s.rollbackRevision, providerImageDigest:s.rollbackImageDigest, restoredConfigDigest:s.rollbackConfigDigest, retainedSecretVersions:"resolved-exactly", ...https(s,s.rollbackRevision,s.rollbackImageDigest),
  }) },
  cleanup: { source:"operator-inventory-readback", after:["rollback"], facts:(f,s) =>
    shape(f,["scope","cleanupOwner","absentResourceKeys","remainingBillableResources","unknownResources","accruedUsdCents","costAsOf","postWindowCostOwner"]) &&
    f.scope === "approved-account-region-and-global-dependencies" && f.cleanupOwner === s.cleanupOwner &&
    sameKeys(f.absentResourceKeys,s.expectedResourceKeys) && f.remainingBillableResources === 0 && f.unknownResources === 0 && Number.isSafeInteger(f.accruedUsdCents) &&
    f.accruedUsdCents >= 0 && f.accruedUsdCents < s.ceilingUsdCents && f.postWindowCostOwner === s.cleanupOwner &&
    when(f.costAsOf) >= when(s.windowStart) },
};
export function requiredChecks(scope) {
  return Object.keys(CHECKS).filter(name => name !== "database" || scope.dataProfile === "postgres-restore-copy");
}
const nonAuthorizing = { authorizesCloudActions:false, authorizesProduction:false, authenticatesProvider:false };
const blocked = reasons => ({status:"HOLD", ...nonAuthorizing, reasons:[...new Set(reasons)]});

// One bounded regular file, fixed names under an explicitly chosen private directory. Never resolve a URL or a path from evidence.
function document(file) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size <= 0 || stat.size > LIMIT) throw Error("invalid-size-or-type");
    const bytes = Buffer.alloc(LIMIT+1);
    let n = 0;
    while (n < bytes.length) {
      const got = readSync(fd, bytes, n, bytes.length-n, null);
      if (!got) break;
      n += got;
    }
    if (n !== stat.size) throw Error("changed-or-oversized");
    const part = bytes.subarray(0,n);
    return { data:JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(part)), sha:digest(part) };
  } finally { closeSync(fd); }
}
export function check({scopeFile, evidenceDir, scopeDigest, reviewDigest}, now = Date.now()) {
  if (!sha(scopeDigest) || !sha(reviewDigest)) return blocked(["independent-digest-pins-required"]);
  let s;
  try {
    const scope = document(scopeFile);
    if (scope.sha !== scopeDigest) return blocked(["scope-pin-mismatch"]);
    s = scope.data;
  } catch { return blocked(["scope-unreadable"]); }
  const invalid = validateScope(s,now);
  if (invalid) return blocked([invalid]);
  try { if (!lstatSync(evidenceDir).isDirectory()) throw Error(); }
  catch { return blocked(["evidence-directory-unavailable"]); }
  let review;
  try {
    const r = document(join(evidenceDir,"review.json"));
    if (r.sha !== reviewDigest) return blocked(["independent-review-pin-mismatch"]);
    review = r.data;
  } catch { return blocked(["independent-review-missing"]); }
  const gates = requiredChecks(s);
  if (!shape(review,["format","scopeDigest","outcome","reviewedBy","reviewedAt","observations"]) || review.format !== REVIEW ||
      review.scopeDigest !== scopeDigest || review.outcome !== "reviewed-canary-evidence" || review.reviewedBy !== s.reviewer ||
      !shape(review.observations,gates) || !gates.every(g => sha(review.observations[g])))
    return blocked(["independent-review-invalid"]);
  const finish = when(review.reviewedAt), start = when(s.windowStart);
  if (!Number.isFinite(finish) || finish < start || finish > now) return blocked(["independent-review-time"]);
  const times = {}, issues = [];
  for (const gate of gates) {
    const spec = CHECKS[gate];
    let data;
    try {
      const raw = document(join(evidenceDir,gate+".json"));
      if (raw.sha !== review.observations[gate]) { issues.push(gate+":observation-pin-mismatch"); continue; }
      data = raw.data;
    } catch { issues.push(gate+":missing-or-invalid"); continue; }
    if (!shape(data,["format","gate","scopeDigest","target","source","recordedBy","observedAt","facts"]) ||
        data.format !== OBS || data.gate !== gate || data.scopeDigest !== scopeDigest || !same(data.target,target(s))) {
      issues.push(gate+":wrong-scope-or-format"); continue;
    }
    if (data.source !== spec.source || data.recordedBy !== s.operator) { issues.push(gate+":unrecognized-source"); continue; }
    const t = when(data.observedAt);
    if (!Number.isFinite(t) || t < start || t > finish) { issues.push(gate+":stale-or-future"); continue; }
    if (spec.after.some(p => p in times && t < times[p])) issues.push(gate+":out-of-order");
    times[gate] = t;
    if (!spec.facts(data.facts,s) || (gate === "cleanup" && (when(data.facts.costAsOf) > t ||
        when(data.facts.costAsOf) < times.provider || t - when(data.facts.costAsOf) > 60*60*1000))) issues.push(gate+":criteria-not-met");
  }
  return issues.length ? blocked(issues) : {
    status:"CANARY_EVIDENCE_COMPLETE_FOR_HUMAN_REVIEW", ...nonAuthorizing, checks:gates,
    billingFinal:false, note:"Matched independently supplied digests and scoped observations. Not provider authentication, final billing, or a release decision.",
  };
}
const usage = "Usage: node scripts/ops/beta-canary.mjs template | check SCOPE.json EVIDENCE_DIR APPROVED_SCOPE_SHA256 INDEPENDENT_REVIEW_SHA256";
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command,...a] = process.argv.slice(2);
  if (command === "template" && !a.length) console.log(JSON.stringify(template(),null,2));
  else if (command === "check" && a.length === 4) {
    const [scopeFile,evidenceDir,scopeDigest,reviewDigest] = a;
    const result = check({scopeFile,evidenceDir,scopeDigest,reviewDigest});
    console.log(JSON.stringify(result,null,2));
    if (result.status === "HOLD") process.exitCode = 1;
  } else if (command === "--help" && !a.length) console.log(usage);
  else { console.error(usage); process.exitCode = 2; }
}
