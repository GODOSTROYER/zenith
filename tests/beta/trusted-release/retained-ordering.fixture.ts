import {verifyPendingRetainedLineage} from "./retained-pending.fixture";
/** Called only after two releases actually reached verified via the native worker
 * and the operator independently checked their known saved compatibility.
 * Two real transactions overlap around read-only simulated AWS transports. */
import {expect} from "vitest";
import type {PlatformDbHandle} from "@/lib/controlplane/db";
import type {ExecutionRef,ExecutionMode} from "@/lib/beta/execution-protocol/contracts";
import {readRollbackCandidate,refreshRetainedRollbackEvidence,type RetainedObserver} from "@/lib/beta/trusted-release/recovery";
import {ownedFixturePgEndpoint} from "../../../scripts/ops/fixtures/beta-release-intake/temporary-postgres";
function deferred(){let release!:()=>void;const p=new Promise<void>(r=>{release=r;});return {p,release};}
export async function verifyRetainedReadOrdering(sql:PlatformDbHandle,current:ExecutionRef,actorId:string,open:RetainedObserver){
 if(!ownedFixturePgEndpoint(sql))throw Error("This overlap test requires a local native PostgreSQL fixture.");
 const [saved]=await sql.query<{prior:string;mode:ExecutionMode;target:string}>(`select p.previous_revision_id prior,r.mode,r.target_digest target from zenith_execution.publications p join zenith_execution.requests r using(operation_id)
 where (r.workspace_id,r.project_id,r.environment_id,r.deployment_id,r.revision_id,r.operation_id)=($1,$2,$3,$4,$5,$6)`,[current.workspaceId,current.projectId,current.environmentId,current.deploymentId,current.revisionId,current.operationId]);
 if(!saved?.prior)throw Error("Two actual verified publications are required");
 const scope={workspaceId:current.workspaceId,projectId:current.projectId,environmentId:current.environmentId,servingRevisionId:current.revisionId,previousRevisionId:saved.prior,mode:saved.mode,targetDigest:saved.target,actorId};
 const read=()=>sql.tx(tx=>readRollbackCandidate(tx,scope));
 const prior=await read();expect(prior?.previousRevisionId).toBe(saved.prior);
 const waiting=deferred(),resume=deferred();let timer:ReturnType<typeof setTimeout>|undefined;
 const delayed=refreshRetainedRollbackEvidence(sql,current,actorId,async role=>{
  const c=await open(role);if(!c)throw Error("No synthetic archive");
  const ecr=Object.create(c.ecr,{send:{value:async (...params:unknown[])=>{const result=await Reflect.apply(c.ecr.send,c.ecr,params);
    if((params[0] as {constructor:{name:string}}).constructor.name==="BatchCheckLayerAvailabilityCommand"){waiting.release();await resume.p;}return result;}}});
  return {...c,ecr};
 });
 try{
  await Promise.race([waiting.p,delayed.then(r=>{throw Error("Older read never reached native registry: "+r.code);}),new Promise<never>((_,j)=>{timer=setTimeout(()=>j(Error("Older native read did not reach registry")),12000);})]);
  // Missing credentials or an interrupted check cannot leave an older "ready" action.
  expect(await read()).toBeNull();
  const missing:RetainedObserver=async()=>{throw Error("Read-only fixture observer became unavailable");};
  expect(await refreshRetainedRollbackEvidence(sql,current,actorId,missing)).toMatchObject({state:"not-verified",code:"retained-inputs-unavailable"});
  resume.release();
  expect(await delayed).toMatchObject({state:"not-verified",code:"changed-during-check"});
  expect(await read()).toBeNull();
 }finally{if(timer)clearTimeout(timer);resume.release();await delayed;}
 expect(await refreshRetainedRollbackEvidence(sql,current,actorId,open)).toMatchObject({state:"reviewable",previousRevisionId:saved.prior});
 const fresh=await read();expect(fresh?.previousRevisionId).toBe(saved.prior);expect(fresh?.receiptDigest).not.toBe(prior?.receiptDigest);
 await verifyPendingRetainedLineage(sql,current,scope,open);
}
