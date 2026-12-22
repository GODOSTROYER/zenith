/** Production composition for the dedicated existing Temporal worker; a normal install has no commissioned mTLS mount and returns null.
 * No environment override, ambient AWS SDK credential chain, guest/publisher credential reuse, or privileged fallback. */
import {constants} from "node:fs";
import {open} from "node:fs/promises";
import {z} from "zod";
import type {Sql} from "@/lib/controlplane/types";
import {digest,sha256Hex} from "@/lib/controlplane/digest";
import type {StageClaim,StageOutcome,ExecutionStageAdapter} from "../../execution-protocol/contracts";
import {pinnedBroker,type OperatorMtls} from "./broker";
import {createManagedDatabaseCustody} from "./custody";
import {advanceManagedBuild} from "./pipeline";
import {advanceManagedRuntime} from "./runtime";
import {nativeRegistry,type BrokeredSession} from "./ecr";
import {nativeRuntime} from "./ecs";
import {readManagedBuildLogLocator} from "./evidence";
import {refDigest} from "./types";
import {recordSealedBuildJournal} from "../../trusted-release/journal";

const mounted=z.strictObject({profile:z.literal("zenith-managed-worker-mtls.v1"),workerIdentity:z.string().min(1).max(127),
 host:z.string().max(127),spki:z.string().regex(/^[a-f0-9]{64}$/),ca:z.string().min(64).max(24000),cert:z.string().min(64).max(16000),key:z.string().min(64).max(8192)});
const session=z.strictObject({roleArn:z.string().max(256),roleId:z.string().max(32),sessionName:z.string().max(64),accountId:z.string().max(12),region:z.string().max(24),
 accessKeyId:z.string().max(64),secretAccessKey:z.string().min(16).max(128),sessionToken:z.string().min(16).max(16384),expiration:z.string().max(48)});
function composed(db:Sql,identity:string,m:OperatorMtls):ExecutionStageAdapter{
 const custody=createManagedDatabaseCustody(db,identity,(c,q)=>pinnedBroker(m,q).readSource(c));
 const dispatch=async(c:StageClaim,send:boolean):Promise<StageOutcome>=>{
 try{
 if(c.mode!=="zenith-managed"||c.stage==="verify")return {kind:"refused"};
 const activeContext=()=>c.rollback?custody.retained?.(c):custody.context(c);
 const x=await activeContext();if(!x)return {kind:"refused"};const q=x.qualification,mtls=pinnedBroker(m,q);
 const issue={async session(role:string):Promise<BrokeredSession>{
  if(![q.publisherRole,q.runtimeRole,q.inspectorRole].includes(role)||role!==q.inspectorRole&&!send)throw Error("Role refused");
  if(role===q.publisherRole&&c.stage!=="publish"||role===q.runtimeRole&&!["provision","rollout"].includes(c.stage))throw Error("Stage refused");
  const active=await activeContext();if(!active||active.digest!==x.digest||Date.parse(c.validUntil)<=Date.now())throw Error("Fence changed");
  const sessionName="z-"+digest(["managed.role-session",refDigest(c),c.claimId,role]).slice(0,32);
  const s=session.parse(await mtls.json("PUT","/v1/sessions/"+refDigest(c),{role,sessionName,stage:c.stage,claimId:c.claimId,generation:c.generation,
    operationFence:c.operationFence,validUntil:c.validUntil,policyDigest:x.digest}));
  if(s.sessionName!==sessionName||s.roleArn!==role||Date.parse(s.expiration)>Date.parse(c.validUntil))throw Error("Wrong role session");return s;
 }};
 if(c.stage==="build"||c.stage==="publish"){
  const result=await advanceManagedBuild(c,{custody,broker:mtls.broker,validator:mtls.validator,readEgress:claim=>mtls.json("GET","/v1/runtime/"+refDigest(claim)+"/egress"),registry:nativeRegistry(issue,{publisher:q.publisherRoleId,inspector:q.inspectorRoleId})},Date.now,send);
  if(c.stage==="build"&&result.kind==="observed"){
   // Resource observation is independent of supplemental bounded, optional operator logs. Never make up missing stdout.
   try {const loc=await db.tx(tx=>readManagedBuildLogLocator(tx,c));if(loc?.logSeal){
     const bytes=await mtls.readLog(loc.jobId,loc.logSeal.byteLength);
     if(sha256Hex(bytes)===loc.logSeal.objectDigest)await recordSealedBuildJournal(db,c,{jobId:loc.jobId,...loc.logSeal},bytes);
   }}catch{/* Journal remains unavailable, never store the raw exception or bytes. */}
  }
  return result;
 }
 const rt=nativeRuntime(issue,q,(kind,claim)=>mtls.json("GET","/v1/runtime/"+refDigest(claim)+"/"+kind),async claim=>claim===c&&(await activeContext())?.digest===x.digest);
 return advanceManagedRuntime(c,custody,rt,Date.now,send);
 }catch{return{kind:"unknown"};}
 };
 return {execute:c=>dispatch(c,true),observe:c=>dispatch(c,false)};
}
export async function createManagedStageAdapterForWorker(db:Sql,workerIdentity:string):Promise<ExecutionStageAdapter|null>{
 const path="/run/secrets/zenith-managed-executor.json";
 try{const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
 try {const s=await handle.stat();if(!s.isFile()||s.uid!==0||(s.mode&0o077)!==0||s.size<32||s.size>65536)return null;
  const data=Buffer.alloc(s.size);const r=await handle.read(data,0,data.length,0);if(r.bytesRead!==data.length)return null;
  const cfg=mounted.safeParse(JSON.parse(data.toString("utf8")));if(!cfg.success||cfg.data.workerIdentity!==workerIdentity)return null;
  return composed(db,workerIdentity,cfg.data);
 }finally{await handle.close();}
 }catch{return null;}
}
