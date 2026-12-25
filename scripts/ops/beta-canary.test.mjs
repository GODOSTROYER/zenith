// Only synthetic records. No cloud, DB, real approvals, certificate, operator or hostname is contacted.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, unlinkSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { check, digest, OBS, requiredChecks, REVIEW, template } from "./beta-canary.mjs";

const now = Date.parse("2026-01-10T12:00:00Z");
const at = min => new Date(Date.parse("2026-01-10T10:00:00Z")+60000*min).toISOString();
const put = (file, value) => { const text = JSON.stringify(value); writeFileSync(file,text); return digest(text); };
const isolation = s => s.ownershipMode === "customer-owned"
  ? ["customer-connection-isolation-readback",{connectionId:s.connectionId,assumedAccountId:s.awsAccountId,controlPlaneAccountId:s.controlPlaneAccountId,wrongExternalId:"refused",
      otherWorkspaceConnection:"refused",otherWorkspaceRead:"refused",unmanagedResourceChange:"refused"}]
  : ["managed-target-isolation-readback",{managedTargetId:s.managedTargetId,assumedAccountId:s.awsAccountId,controlPlaneAccountId:s.controlPlaneAccountId,otherTenantRead:"refused",
      otherTenantChange:"refused",otherTenantNetwork:"refused",otherTenantResourcesVisible:0}];
const managed = {ownershipMode:"zenith-managed",connectionId:null,managedTargetId:"managed-a"};
function bundle(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(),"zenith-canary-test-"));
  // Remove our own fixed fixture files only.
  const files = new Set();
  const store = (key, value) => { const path = join(dir,key+".json"); files.add(path); return put(path,value); };
  t.after(async () => {
    const { rmSync, rmdirSync } = await import("node:fs");
    for (const path of files) rmSync(path,{force:true});
    rmdirSync(dir);
  });
  const s = { ...template(), approvalId:"test-approval", ownershipMode:"customer-owned", connectionId:"conn-a", managedTargetId:null, controlPlaneAccountId:"999999999999", buildId:"build-7", sourceCommit:"d".repeat(40), runId:"run-local", releaseCommit:"a".repeat(40), releaseReceiptSha256:"1".repeat(64), resourcePlanSha256:"2".repeat(64),
    awsAccountId:"111111111111", region:"ap-south-1", workspaceId:"ws-pilot", environmentId:"env-pilot",
    serviceId:"portfolio", origin:"https://canary.zenith-unit.net", candidateRevision:"r2", rollbackRevision:"r1",
    operator:"operator-a", reviewer:"reviewer-b", stopOwner:"stop-c", cleanupOwner:"cleanup-d",
    windowStart:at(0), windowEnd:at(180), ceilingUsdCents:1000, maxActiveOperations:1, ...options.scope };
  const pins = {scopeFile:join(dir,"scope.json"),evidenceDir:dir,scopeDigest:store("scope",s)};
  const target = {runId:s.runId, ownershipMode:s.ownershipMode, connectionId:s.connectionId, managedTargetId:s.managedTargetId, buildId:s.buildId, sourceCommit:s.sourceCommit, releaseCommit:s.releaseCommit, awsAccountId:s.awsAccountId, region:s.region,
    workspaceId:s.workspaceId, environmentId:s.environmentId, serviceId:s.serviceId};
  const probe = rev => ({finalOrigin:s.origin, tlsVerified:true, httpStatus:200, followedRedirects:0, servedRevision:rev});
  const facts = {
    controls:["operator-control-readback",{access:"invite-only",data:"synthetic-only",maxActiveOperations:1,quotaAtLimit:"refused-before-claim",
      maxAppInstances:1,resourcePlanSha256:s.resourcePlanSha256,stopBudgetUsdCents:1000,budgetAlert:"routed",stopOwner:"stop-c"}],
    baseline:["external-https",probe("r1")],
    provider:["aws-resource-readback",{state:"ready",revision:"r2",runningAppInstances:1}],
    https:["external-https",probe("r2")],
    isolation:isolation(s),
    database:["disposable-postgres-readback",{sourceDatabaseId:"db-a",restoredCopyId:"db-copy",seedFingerprint:"a".repeat(64),
      readbackFingerprint:"a".repeat(64),sourceBindingUnchanged:true}],
    telemetry:["operator-monitor-readback",{revision:"r2",matchingLogEvents:2,healthySamples:3,alertDelivery:"delivered-and-acknowledged",acknowledgedBy:"stop-c"}],
    pause:["zenith-ops-readback",{mode:"dispatch_paused",newDispatch:"refused-before-claim",drained:true,
      queuedOperations:0,runningOperations:0,queuedRunnerJobs:0,activeRunnerJobs:0}],
    rollback:["rollback-and-external-https",{fromRevision:"r2",targetRevision:"r1",providerRevision:"r1",...probe("r1")}],
    cleanup:["operator-inventory-readback",{scope:"approved-account-region-and-global-dependencies",cleanupOwner:"cleanup-d",
      remainingBillableResources:0,unknownResources:0,accruedUsdCents:42,costAsOf:at(7),postWindowCostOwner:"cleanup-d"}],
  };
  const review = {format:REVIEW,scopeDigest:pins.scopeDigest,outcome:"reviewed-canary-evidence",
    reviewedBy:s.reviewer,reviewedAt:at(110),observations:{}};
  for (const [i,g] of requiredChecks(s).entries()) {
    const record = {format:OBS,gate:g,scopeDigest:pins.scopeDigest,target:{...target},source:facts[g][0],
      recordedBy:s.operator,observedAt:at(i+1),facts:{...facts[g][1]}};
    options.change?.(g,record);
    review.observations[g] = store(g,record);
  }
  options.review?.(review);
  pins.reviewDigest = store("review",review);
  return {dir,pins,run:(time=now)=>check(pins,time)};
}
const postgres = {dataProfile:"postgres-restore-copy",sourceDatabaseId:"db-a",restoreCopyId:"db-copy"};
for (const [label,scope,num] of [["stateless",{},9],["restore-to-copy",postgres,10],["zenith-managed",managed,9],["zenith-managed restore-to-copy",{...managed,...postgres},10]]) {
  test(label+": complete synthetic records demonstrate only the local verifier",t=>{
    const {run} = bundle(t,{scope}); const result = run();
    assert.equal(result.status,"CANARY_EVIDENCE_COMPLETE_FOR_HUMAN_REVIEW");
    assert.equal(result.checks.length,num);
    for (const key of ["authorizesProduction","authorizesCloudActions","authenticatesProvider","billingFinal"]) assert.equal(result[key],false);
  });
}
const failures = [
  ["wrong connection","provider",o=>o.target.connectionId="conn-b"], ["another build","provider",o=>o.target.buildId="build-8"], ["another source commit","https",o=>o.target.sourceCommit="e".repeat(40)],
  ["another workspace could read","isolation",o=>o.facts.otherWorkspaceRead="allowed"], ["external ID not tried","isolation",o=>o.facts.wrongExternalId="not-checked"], ["isolation of another connection","isolation",o=>o.facts.connectionId="conn-b"],
  ["public access","controls",o=>o.facts.access="public"], ["quota not enforced","controls",o=>o.facts.quotaAtLimit="unchecked"],
  ["wrong quota","controls",o=>o.facts.maxActiveOperations=2], ["no spend brake","controls",o=>o.facts.stopBudgetUsdCents=0],
  ["synthetic evidence source","provider",o=>o.source="fixture"], ["wrong commit","provider",o=>o.target.releaseCommit="c".repeat(40)],
  ["different AWS region","provider",o=>o.target.region="us-east-1"], ["different account","provider",o=>o.target.awsAccountId="222222222222"],
  ["wrong workspace","provider",o=>o.target.workspaceId="other"], ["wrong environment","provider",o=>o.target.environmentId="other"],
  ["different run","provider",o=>o.target.runId="other"], ["different service","provider",o=>o.target.serviceId="other"],
  ["out-of-window observation","provider",o=>o.observedAt=at(-5)], ["future observation","provider",o=>o.observedAt=at(125)],
  ["unordered evidence","provider",o=>o.observedAt=at(1)], ["approving different resources","controls",o=>o.facts.resourcePlanSha256="9".repeat(64)], ["second app instance","provider",o=>o.facts.runningAppInstances=2],
  ["plan only","provider",o=>o.facts.state="planned"],
  ["public URL not verified","https",o=>o.facts.tlsVerified=false], ["health response from old revision","https",o=>o.facts.servedRevision="r1"],
  ["redirect to another origin","https",o=>o.facts.followedRedirects=1], ["wrong origin","https",o=>o.facts.finalOrigin="https://wrong.unit.net"],
  ["wrong baseline","baseline",o=>o.facts.servedRevision="r2"], ["missing monitor samples","telemetry",o=>o.facts.healthySamples=0],
  ["unacknowledged alert","telemetry",o=>o.facts.alertDelivery="sent"], ["wrong on-call","telemetry",o=>o.facts.acknowledgedBy="other"],
  ["new dispatch not refused","pause",o=>o.facts.newDispatch="not-checked"], ["false drain","pause",o=>o.facts.queuedRunnerJobs=1],
  ["missing drain count","pause",o=>delete o.facts.queuedOperations], ["wrong rollback target","rollback",o=>o.facts.providerRevision="r2"],
  ["rollback HTTP mismatch","rollback",o=>o.facts.servedRevision="r2"], ["TLS failure after rollback","rollback",o=>o.facts.tlsVerified=false],
  ["unidentified residual","cleanup",o=>o.facts.unknownResources=1], ["billable residual","cleanup",o=>o.facts.remainingBillableResources=1],
  ["ceiling reached","cleanup",o=>o.facts.accruedUsdCents=1000], ["spend missing","cleanup",o=>o.facts.accruedUsdCents=null],
  ["stale runtime estimate","cleanup",o=>o.facts.costAsOf=at(1)], ["future runtime estimate","cleanup",o=>o.facts.costAsOf=at(120)],
  ["extra data in evidence","cleanup",o=>o.extra="discard"], ["missing fingerprint","database",o=>o.facts.readbackFingerprint="b".repeat(64)],
  ["restore to source","database",o=>o.facts.restoredCopyId=o.facts.sourceDatabaseId], ["binding changed","database",o=>o.facts.sourceBindingUnchanged=false],
];
for(const [label,expected,change] of failures) test(label,t=>{
  const {run} = bundle(t,{scope:expected==="database"?postgres:{},change:(g,o)=>{if(g===expected) change(o);}});
  const result = run(); assert.equal(result.status,"HOLD"); assert.ok(result.reasons.some(x=>x.startsWith(expected+":")));
});
for(const [label,scope] of [
  ["no ownership mode",{ownershipMode:null}], ["unknown ownership mode",{ownershipMode:"shared"}], ["customer mode without its connection",{connectionId:null}],
  ["customer mode with a managed target",{managedTargetId:"managed-a"}], ["managed mode without its target",{...managed,managedTargetId:null}], ["managed mode with a connection",{...managed,connectionId:"conn-a"}],
  ["target in the control-plane account",{controlPlaneAccountId:"111111111111"}], ["no build",{buildId:null}], ["short source commit",{sourceCommit:"abc1234"}],
  ["blank approval",{approvalId:null}], ["expired scope",{windowEnd:at(100)}], ["oversized window",{windowEnd:at(1500)}],
  ["wrong purpose",{purpose:"production"}], ["no independently pinned release receipt",{releaseReceiptSha256:"not-digest"}], ["same reviewer",{reviewer:"OPERATOR-A"}],
  ["invalid rollover date",{windowStart:"2026-02-31T00:00:00Z"}], ["rollback target unspecified",{rollbackRevision:"r2"}],
  ["unscoped DB",{dataProfile:"postgres-restore-copy"}], ["unknown profile",{dataProfile:"live-shared-db"}],
  ["credential in origin",{origin:"https://user:pass@canary.unit.net"}], ["local URL",{origin:"https://127.0.0.1"}], ["extra permission",{allowProduction:true}],
]) test(label,t=>{assert.equal(bundle(t,{scope}).run().status,"HOLD");});
test("customer AWS evidence cannot reuse HTTPS, rollback or cleanup observations from another account", t => {
  const customerAccount = "111111111111";
  const managedAccount = "222222222222";
  const {run} = bundle(t, {
    scope:{awsAccountId:customerAccount},
    change:(gate, record) => {
      // Keep the other target fields, origin, revision and observation digests
      // valid so the decision is specifically about the observed account.
      if (["https", "rollback", "cleanup"].includes(gate)) record.target.awsAccountId = managedAccount;
    },
  });
  assert.deepEqual(run(), {
    status:"HOLD", authorizesCloudActions:false, authorizesProduction:false, authenticatesProvider:false,
    reasons:["https:wrong-scope-or-format", "rollback:wrong-scope-or-format", "cleanup:wrong-scope-or-format"],
  });
});
for (const [label,from,to] of [["customer-owned evidence for a managed scope",{},managed],["managed evidence for a customer-owned scope",managed,{}]])
  test("refuses "+label, t => {
    // Every record is complete and correct for the other mode; only the approved scope differs.
    const source = bundle(t,{scope:from}), other = JSON.parse(readFileSync(join(source.dir,"https.json"),"utf8"));
    const isolationRecord = JSON.parse(readFileSync(join(source.dir,"isolation.json"),"utf8"));
    const {run} = bundle(t,{scope:to,change:(gate,record)=>{ record.target = other.target; if (gate === "isolation") Object.assign(record,{source:isolationRecord.source,facts:isolationRecord.facts}); }});
    const result = run(); assert.equal(result.status,"HOLD");
    assert.deepEqual(result.reasons, requiredChecks({dataProfile:"stateless"}).map(gate => gate+":wrong-scope-or-format"));
    // Relabelling the target is not enough: the isolation record still names the other mode's boundary.
    const relabelled = bundle(t,{scope:to,change:(gate,record)=>{ if (gate === "isolation") Object.assign(record,{source:isolationRecord.source,facts:isolationRecord.facts}); }});
    assert.deepEqual(relabelled.run().reasons,["isolation:unrecognized-source"]);
    const sameSource = bundle(t,{scope:to,change:(gate,record)=>{ if (gate === "isolation") record.facts = isolationRecord.facts; }});
    assert.deepEqual(sameSource.run().reasons,["isolation:criteria-not-met"]);
  });
test("a version 1 scope or observation is not accepted", t => {
  assert.deepEqual(bundle(t,{scope:{format:"zenith.disposable-aws-canary.scope/v1"}}).run().reasons,["scope-format"]);
  assert.deepEqual(bundle(t,{change:(g,o)=>{ if (g === "https") o.format = "zenith.disposable-aws-canary.observation/v1"; }}).run().reasons,["https:wrong-scope-or-format"]);
});
test("current clock after expiry cannot be backdated on CLI",t=>{assert.deepEqual(bundle(t).run(at(180)).reasons,["scope-window"]);});
test("review is independent, complete, and after the checks",t=>{
  for(const edit of [r=>r.reviewedBy="operator-a",r=>delete r.observations.https,r=>r.reviewedAt=at(1),r=>r.scopeDigest="0".repeat(64),r=>r.observations.unexpected="a".repeat(64)]){
    assert.equal(bundle(t,{review:edit}).run().status,"HOLD");
  }
});
test("missing and edited records identified separately; no raw path or source text reported",t=>{
  const b=bundle(t); unlinkSync(join(b.dir,"provider.json")); writeFileSync(join(b.dir,"https.json"),"{}");
  assert.deepEqual(b.run().reasons,["provider:missing-or-invalid","https:observation-pin-mismatch"]);
});
test("symlink is refused rather than followed",t=>{
  const b=bundle(t); unlinkSync(join(b.dir,"https.json")); symlinkSync(join(b.dir,"baseline.json"),join(b.dir,"https.json"));
  assert.deepEqual(b.run().reasons,["https:missing-or-invalid"]);
});
test("digest pin mismatch for either local independent record holds; no well-formed pin means HOLD",t=>{
  const b=bundle(t);
  for(const key of ["scopeDigest","reviewDigest"]){
    for (const value of ["", "f".repeat(64)]) assert.equal(check({...b.pins,[key]:value},now).status,"HOLD");
  }
});
test("review is mandatory",t=>{
  const b=bundle(t);unlinkSync(join(b.dir,"review.json"));assert.deepEqual(b.run().reasons,["independent-review-missing"]);
});
test("budget data older than an hour at cleanup holds even if otherwise in-scope",t=>{
  const b=bundle(t,{change:(g,o)=>{if(g==="cleanup"){o.observedAt=at(100);o.facts.costAsOf=at(5);}}});
  assert.deepEqual(b.run().reasons,["cleanup:criteria-not-met"]);
});
test("CLI template cannot pass; invalid invocation / missing evidence return nonzero",async ()=>{
  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const cli = fileURLToPath(new URL("./beta-canary.mjs",import.meta.url));
  const run = (...args) => spawnSync(process.execPath,[cli,...args],{encoding:"utf8"});
  const sample = run("template"); assert.equal(sample.status,0); assert.equal(JSON.parse(sample.stdout).approvalId,null);
  assert.equal(run("check","unused").status,2);
  const fail = run("check","nonexistent-scope","nonexistent-dir","a".repeat(64),"b".repeat(64));
  assert.equal(fail.status,1); assert.equal(JSON.parse(fail.stdout).status,"HOLD");
});
