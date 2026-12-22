/**
 * Worker-owned inspection of synthetic scoped ports; there is no HTTP writer, SNS
 * subscription, provider client, DNS probe, credential resolver or signing facility.
 * Even a perfect match is a rehearsal, not a public address or a promotion receipt.
 */
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { Digest, Id, ImageDigest, Iso, Witness, allowedObservation, sameWitness, type ObservationCode,
  type ObservationSource, type ReleaseWitness } from "./contract";

const scoped={witness:Witness,observedAt:Iso,origin:z.literal("local-rehearsal")};
const Prepared=z.strictObject({...scoped,state:z.literal("validated_held"),cutoverAt:Iso,artifactDigest:ImageDigest,
  configDigest:Digest,secretSetDigest:Digest,originDigest:Digest});
const Probe=z.strictObject({...scoped,challenge:z.uuid(),originDigest:Digest,certificateValid:z.boolean(),
  redirected:z.boolean(),http:z.number().int().min(100).max(599)});
const Edge=z.strictObject({...scoped,challenge:z.uuid(),originDigest:Digest,target:Digest,responseCode:z.number().int(),unique:z.boolean()});
const Task=z.strictObject({...scoped,target:Digest,artifactDigest:ImageDigest,configDigest:Digest,secretSetDigest:Digest,
  sourceDigest:Digest,healthy:z.boolean()});
const BaseRef=z.strictObject({deploymentId:Id,revisionId:Id,artifactDigest:ImageDigest,configDigest:Digest,secretSetDigest:Digest});
const Prev=z.strictObject({...scoped,predecessor:BaseRef.nullable(),complete:z.boolean(),expectedActiveId:Id});
const Retained=z.strictObject({...scoped,retained:BaseRef,expectedActiveId:Id,allSecretVersionsAvailable:z.boolean(),
  currentAccessAllowed:z.boolean(),dataCompatible:z.boolean(),artifactPresent:z.boolean(),effectiveConfigPresent:z.boolean()});
const Inventory=z.strictObject({...scoped,scanId:z.uuid(),scanThrough:Iso,regionalAndGlobal:z.boolean(),ownershipConfirmed:z.boolean(),
  fullyPaginated:z.boolean(),active:z.number().int().min(0).max(100000),retained:z.number().int().min(0).max(100000)});
const LogEvent=z.strictObject({...scoped,source:z.enum(["build","rollout","monitor"]),streamDigest:Digest,
  sequence:z.number().int().min(1).max(2147483647),code:z.string().min(1).max(32)});
// Future paid-release path MUST use a separately bootstrapped auditor-controlled
// issuer, source, persistence role, readback and fresh current authority checks.
export type RehearsalExpectation=z.infer<typeof Prepared>;
export type RehearsalPorts = {
  expected:(w:ReleaseWitness)=>Promise<unknown>;
  probe?:(challenge:string)=>Promise<unknown>;
  readIngress?:(challenge:string)=>Promise<unknown>;
  readTarget?:(target:string)=>Promise<unknown>;
  predecessor?:()=>Promise<unknown>;
  retained?: (priorDeployment:string)=>Promise<unknown>;
  inventory?:()=>Promise<unknown>;
  expectedStream?:(source:"build"|"rollout"|"monitor")=>Promise<unknown>;
  event?:(source:"build"|"rollout"|"monitor",sequence:number)=>Promise<unknown>;
};
export type AppendResult="recorded"|"replayed"|"refused"|"stale"|"conflict"|"capped"|"unavailable";
export type RehearsalNote={source:ObservationSource;sequence:number;code:ObservationCode;observedAt:string;evidenceDigest:string};
export type AppendRehearsal=(witness:ReleaseWitness,note:RehearsalNote)=>Promise<AppendResult>;
const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const finiteSequence=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=1&&v<=2147483647;
function fresh(at:string,start:string,now:number) {
  const t=Date.parse(at),s=Date.parse(start);
  return Number.isFinite(t)&&Number.isFinite(s)&&s<=t&&t<=now+1000&&t>=now-300_000;
}
function scopedFresh(w:ReleaseWitness,at:string,row:{witness:ReleaseWitness;observedAt:string},now:number){
  return sameWitness(w,row.witness)&&fresh(row.observedAt,at,now);
}
type Result={code:ObservationCode;facts:readonly unknown[]};
async function evaluate(src:ObservationSource,s:number,w:ReleaseWitness,ex:RehearsalExpectation,ports:RehearsalPorts,now:()=>number):Promise<Result>{
  const result=(code:ObservationCode,...facts:unknown[]):Result=>({code,facts});
  if(src==="https"){
    if(!ports.probe||!ports.readIngress||!ports.readTarget)return result("not_observed");
    const challenge=randomUUID(),probe=Probe.safeParse(await ports.probe(challenge));
    if(!probe.success||!sameWitness(w,probe.data.witness))return result("not_observed");
    const p=probe.data;
    if(!fresh(p.observedAt,ex.cutoverAt,now()))return result("observation_stale");
    if(p.challenge!==challenge||p.originDigest!==ex.originDigest||p.http!==200||p.redirected||!p.certificateValid)return result("identity_mismatch");
    const edge=Edge.safeParse(await ports.readIngress(challenge));
    if(!edge.success)return result("reachability_only",p);
    const e=edge.data;
    if(!sameWitness(w,e.witness)||e.challenge!==challenge||e.originDigest!==ex.originDigest||e.responseCode!==200||!e.unique)return result("identity_mismatch");
    if(!fresh(e.observedAt,ex.cutoverAt,now())||Math.abs(Date.parse(p.observedAt)-Date.parse(e.observedAt))>30_000)return result("observation_stale");
    const task=Task.safeParse(await ports.readTarget(e.target));
    if(!task.success)return result("reachability_only",p,e);
    const t=task.data;
    if(!sameWitness(w,t.witness)||t.target!==e.target||!t.healthy||t.sourceDigest!==w.sourceDigest||
      t.artifactDigest!==ex.artifactDigest||t.configDigest!==ex.configDigest||t.secretSetDigest!==ex.secretSetDigest)return result("identity_mismatch");
    if(!fresh(t.observedAt,ex.cutoverAt,now())||Math.abs(Date.parse(t.observedAt)-Date.parse(p.observedAt))>30_000)return result("observation_stale");
    return result("identity_correlated",p,e,t);
  }
  if(src==="recovery"){
    const previous=Prev.safeParse(await ports.predecessor?.());
    if(!previous.success||!scopedFresh(w,ex.cutoverAt,previous.data,now())||!previous.data.complete||previous.data.expectedActiveId!==w.deploymentId)return result("recovery_not_proven");
    const p=previous.data.predecessor;
    if(!p)return result("no_predecessor");
    if(p.deploymentId===w.deploymentId)return result("recovery_not_proven");
    const rr=Retained.safeParse(await ports.retained?.(p.deploymentId));
    if(!rr.success||!scopedFresh(w,ex.cutoverAt,rr.data,now()))return result("retained_inputs_unavailable");
    const r=rr.data;
    if(r.expectedActiveId!==w.deploymentId||hash(r.retained)!==hash(p)||!r.allSecretVersionsAvailable||!r.currentAccessAllowed||
      !r.dataCompatible||!r.artifactPresent||!r.effectiveConfigPresent)return result("retained_inputs_unavailable");
    return result("prior_capsule_matched",p,r);
  }
  if(src==="cleanup"){
    const parsed=Inventory.safeParse(await ports.inventory?.());
    if(!parsed.success||!scopedFresh(w,ex.cutoverAt,parsed.data,now()))return result("inventory_unconfirmed");
    const i=parsed.data;
    if(!fresh(i.scanThrough,ex.cutoverAt,now())||Date.parse(i.scanThrough)>Date.parse(i.observedAt)||!i.regionalAndGlobal||!i.ownershipConfirmed||!i.fullyPaginated)return result("inventory_unconfirmed");
    return result(i.active||i.retained?"retained_assets":"absence_observed",i);
  }
  // Input is deliberately finite structured telemetry, never tenant stdout, app
  // messages, CloudWatch log text, arbitrary metric names, URLs or headers.
  const expected=Digest.safeParse(await ports.expectedStream?.(src)),event=LogEvent.safeParse(await ports.event?.(src,s));
  if(!expected.success||!event.success||!scopedFresh(w,ex.cutoverAt,event.data,now())||expected.data!==event.data.streamDigest||
    event.data.sequence!==s||event.data.source!==src||!allowedObservation(src,event.data.code))throw Error("No attributable structured event");
  return result(event.data.code as ObservationCode,event.data);
}
/** In-process mockable port; no fixture result can cross the ledger's fixed-origin SQL constraint. */
export async function recordReleaseRehearsal(input:Readonly<{
  witness:ReleaseWitness;source:ObservationSource;sequence:number;ports:RehearsalPorts;append:AppendRehearsal;now?:()=>number;
}>):Promise<AppendResult>{
 const {source,sequence,ports,append}=input,w=Witness.safeParse(input.witness),now=input.now??Date.now;
 if(!w.success||!finiteSequence(sequence)||!["build","rollout","https","monitor","recovery","cleanup"].includes(source))return "refused";
 try{
  const first=Prepared.safeParse(await ports.expected(w.data));
  if(!first.success||!scopedFresh(w.data,first.data.cutoverAt,first.data,now()))return "refused";
  const evaluated=await evaluate(source,sequence,w.data,first.data,ports,now);
  const end=Prepared.safeParse(await ports.expected(w.data));
  if(!end.success||!scopedFresh(w.data,end.data.cutoverAt,end.data,now())||
    hash({...first.data,observedAt:""})!==hash({...end.data,observedAt:""}))return "refused";
  // Use the authoritative source record timestamp for idempotent structured event replay.
  const structured=(source==="build"||source==="rollout"||source==="monitor")?LogEvent.safeParse(evaluated.facts[0]):undefined;
  const observedAt=structured?.success?structured.data.observedAt:new Date(now()).toISOString();
  return await append(w.data,{source,sequence,observedAt,code:evaluated.code,evidenceDigest:hash([w.data,source,sequence,evaluated.code,evaluated.facts])});
 }catch{return "unavailable";}
}
