import {describe,expect,it,vi} from "vitest";
import {readObservationSnapshot,type ReleaseWitness} from "@/lib/beta/release-evidence/contract";
import {recordReleaseRehearsal,type RehearsalPorts,type RehearsalNote} from "@/lib/beta/release-evidence/rehearsal";
const at="2026-02-10T12:00:05.000Z",since="2026-02-10T12:00:00.000Z",now=()=>Date.parse(at),h=(x:string)=>x.repeat(64);
const subject={workspaceId:"w1",projectId:"project",environmentId:"production",deploymentId:"attempt",revisionId:"revision"};
const modes=["customer-owned","zenith-managed"] as const;
function world(mode:ReleaseWitness["mode"]){
 const witness={...subject,mode,generation:1,reviewDigest:h("1"),sourceDigest:h("2"),targetDigest:h("3"),dispatchId:"bb666a44-cd9a-4b2d-805a-70bd20725fd6"};
 const base={witness,origin:"local-rehearsal" as const,observedAt:at},expected={...base,state:"validated_held",cutoverAt:since,artifactDigest:"sha256:"+h("4"),configDigest:h("5"),secretSetDigest:h("6"),originDigest:h("7")};
 const probe={...base,originDigest:expected.originDigest,certificateValid:true,redirected:false,http:200};
 const ingress={...base,originDigest:expected.originDigest,target:h("8"),responseCode:200,unique:true};
 const task={...base,target:h("8"),artifactDigest:expected.artifactDigest,configDigest:expected.configDigest,secretSetDigest:expected.secretSetDigest,sourceDigest:witness.sourceDigest,healthy:true};
 const prev={deploymentId:"previous",revisionId:"older",artifactDigest:"sha256:"+h("b"),configDigest:h("c"),secretSetDigest:h("d")};
 const prior={...base,predecessor:prev,complete:true,expectedActiveId:witness.deploymentId};
 const retained={...base,retained:prev,expectedActiveId:witness.deploymentId,allSecretVersionsAvailable:true,currentAccessAllowed:true,dataCompatible:true,artifactPresent:true,effectiveConfigPresent:true};
 const inventory={...base,scanId:"ac2055ce-bd50-4a45-82ea-78f4eb74e5b0",scanThrough:at,regionalAndGlobal:true,ownershipConfirmed:true,fullyPaginated:true,active:0,retained:0};
 const ports:RehearsalPorts={expected:async()=>expected,probe:async challenge=>({...probe,challenge}),readIngress:async challenge=>({...ingress,challenge}),
    readTarget:async()=>task,predecessor:async()=>prior,retained:async()=>retained,inventory:async()=>inventory,
   expectedStream:async()=>h("e"),event:async(source,sequence)=>({...base,source,sequence,streamDigest:h("e"),code:source==="build"?"build_started":source==="rollout"?"rollout_started":"health_reported"})};
 const notes:RehearsalNote[]=[],append=vi.fn(async(_w:ReleaseWitness,n:RehearsalNote)=>{notes.push(n);return "recorded" as const;});
 const run=(source:Parameters<typeof recordReleaseRehearsal>[0]["source"],patch:Partial<RehearsalPorts>={})=>recordReleaseRehearsal({witness,ports:{...ports,...patch},source,sequence:1,append,now});
 return {witness,base,expected,ports,probe,ingress,task,prev,prior,retained,inventory,notes,run,append};
}
describe.each(modes)("exact held %s worker",mode=>{
 it("requires matching expectation twice, independently read TLS/ingress/task, and never returns a serving receipt or raw fields",async()=>{
  const x=world(mode);expect(await x.run("https")).toBe("recorded");expect(x.notes[0]).toMatchObject({code:"identity_correlated",source:"https"});
  expect(Object.keys(x.notes[0]).sort()).toEqual(["code","evidenceDigest","observedAt","sequence","source"]);
  expect(await x.run("https",{readIngress:async()=>null})).toBe("recorded");expect(x.notes.at(-1)?.code).toBe("reachability_only");
  const replacement={...x.witness,sourceDigest:h("f")};
  expect(await x.run("https",{expected:vi.fn().mockResolvedValueOnce(x.expected).mockResolvedValueOnce({...x.expected,witness:replacement})})).toBe("refused");expect(x.notes).toHaveLength(2);
  for(const patch of [{http:204},{http:302},{redirected:true},{certificateValid:false},{originDigest:h("f")}]) {
   await x.run("https",{probe:async challenge=>({...x.probe,challenge,...patch})});expect(x.notes.at(-1)?.code).toBe("identity_mismatch");}
  for(const patch of [{unique:false},{challenge:"3f545b56-2565-4c61-bf34-a31fefe5ec37"},{witness:{...x.witness,workspaceId:"elsewhere"}}]){
   await x.run("https",{readIngress:async challenge=>({...x.ingress,challenge,...patch})});expect(x.notes.at(-1)?.code).toBe("identity_mismatch");}
  for(const patch of [{healthy:false},{artifactDigest:"sha256:"+h("f")},{secretSetDigest:h("f")},{configDigest:h("f")},{sourceDigest:h("f")},{target:h("f")},{witness:{...x.witness,revisionId:"sibling"}},{witness:{...x.witness,mode:mode===modes[0]?modes[1]:modes[0]}}]){
   await x.run("https",{readTarget:async()=>({...x.task,...patch})});expect(x.notes.at(-1)?.code).toBe("identity_mismatch");}
  await x.run("https",{probe:async challenge=>({...x.probe,challenge,observedAt:"2026-02-10T11:00:00.000Z"})});expect(x.notes.at(-1)?.code).toBe("observation_stale");
  await x.run("https",{readTarget:async()=>({...x.task,sensitive:"REDACTION_SENTINEL"})});expect(x.notes.at(-1)?.code).toBe("reachability_only");expect(JSON.stringify(x.notes)).not.toContain("REDACTION_SENTINEL");
 });
 it("pins the unique previous release's actual artifact, retained secret versions and effective config; missing is never replaced by latest",async()=>{
  const x=world(mode);await x.run("recovery");expect(x.notes.at(-1)?.code).toBe("prior_capsule_matched");
  await x.run("recovery",{predecessor:async()=>({...x.prior,predecessor:null})});expect(x.notes.at(-1)?.code).toBe("no_predecessor");
  for(const patch of [{allSecretVersionsAvailable:false},{currentAccessAllowed:false},{dataCompatible:false},{artifactPresent:false},{effectiveConfigPresent:false},{retained:{...x.prev,secretSetDigest:h("9")}},{retained:{...x.prev,deploymentId:"same-rev-different-run"}}]) {
   await x.run("recovery",{retained:async()=>({...x.retained,...patch})});expect(x.notes.at(-1)?.code).toBe("retained_inputs_unavailable");}
  await x.run("recovery",{predecessor:async()=>({...x.prior,complete:false})});expect(x.notes.at(-1)?.code).toBe("recovery_not_proven");
 });
 it("rejects partial/global/mixed-scope inventory and treats a paid asset as retained, not free",async()=>{
  const x=world(mode);await x.run("cleanup");expect(x.notes.at(-1)?.code).toBe("absence_observed");
  for(const patch of [{fullyPaginated:false},{regionalAndGlobal:false},{ownershipConfirmed:false},{witness:{...x.witness,projectId:"other"}},{scanThrough:"2099-01-01T00:00:00.000Z"}]){
   await x.run("cleanup",{inventory:async()=>({...x.inventory,...patch})});expect(x.notes.at(-1)?.code).toBe("inventory_unconfirmed");}
  await x.run("cleanup",{inventory:async()=>({...x.inventory,retained:1})});expect(x.notes.at(-1)?.code).toBe("retained_assets");
 });
 it("requires exact stream+run, finite structured event type and no raw stdout; repeats form a stable digest",async()=>{
  const x=world(mode);await x.run("build");await x.run("build");expect(x.notes[1]).toEqual(x.notes[0]);
  for(const patch of [{streamDigest:h("1")},{source:"monitor"},{sequence:2},{witness:{...x.witness,deploymentId:"foreign"}},{raw:"PRIVATE"},{code:"error: PRIVATE"}]){
   expect(await x.run("build",{event:async()=>({...x.base,source:"build",sequence:1,streamDigest:h("e"),code:"build_started",...patch})})).toBe("unavailable");}
  expect(x.notes).toHaveLength(2);
 });
});
it("never upgrades matching rehearsal records or raw/unscoped input into live serving/logs/rollback",()=>{
 const base={scope:subject,mode:modes[0],origin:"local-rehearsal",available:1,capped:false,entries:[{source:"https",code:"identity_correlated",sequence:1,observedAt:at}]};
 expect(readObservationSnapshot(base,subject)).toMatchObject({publicServing:"not-verified",providerOutput:"not-collected",rollback:"not-verified",cleanup:"not-verified"});
 for(const b of [{...base,origin:"provider"},{...base,url:"https://unused.invalid"},{...base,available:0},{...base,scope:{...subject,workspaceId:"other"}},{...base,entries:[{...base.entries[0],code:"AWS_LOG_TOKEN"}]}])expect(readObservationSnapshot(b,subject)).toBeUndefined();
});
