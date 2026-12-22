/** Real 0041 worker claim + installed-repository 0037 witness and separately qualified managed authority.
 * Only DB reads/writes in transactions; signed source bytes/host/registry always read AFTER the transaction. */
import {digest} from "@/lib/controlplane/digest";
import type {Sql} from "@/lib/controlplane/types";
import type {StageClaim} from "../../execution-protocol/contracts";
import {readAuthorizedStage} from "../../execution-protocol/stages";
import {resolveExecutionRuntime} from "../../execution-config/runtime";
import {readReviewedGithubSource,type DraftGitSource} from "@/lib/sources/github/release-source-witness";
import {resolveConfigurationParts} from "../../execution-config/private";
import {approvedRelays} from "./egress";
import {readRetainedManagedContext} from "./retained";
import {readQualifiedManagedContext,type ManagedQualification} from "./policy";
import {readPreviouslyObserved,recordManagedObservation} from "./evidence";
import type {RuntimeCustody} from "./runtime";
import type {ManagedStageProof} from "./types";
export function createManagedDatabaseCustody(db:Sql,workerIdentity:string,sourceFor:(c:StageClaim,q:ManagedQualification)=>Promise<unknown>):RuntimeCustody{
 const authorized=async(tx:Sql,c:StageClaim)=>{
  if(c.mode!=="zenith-managed"||!await readAuthorizedStage(tx,c))return false;
  const a=await tx.query("select 1 from platform.operations where (workspace_id,project_id,environment_id,id,fence_token,lease_holder)=($1,$2,$3,$4,$5,$6) and status='running' and lease_until>clock_timestamp() for share",
    [c.workspaceId,c.projectId,c.environmentId,c.operationId,c.operationFence,workerIdentity]);return a.length===1;};
 return {
 async retained(c){return db.tx(async tx=>await authorized(tx,c)?readRetainedManagedContext(tx,c):null);},
 async context(c){if(c.rollback)return null;const v=await db.tx(async tx=>{
  if(!await authorized(tx,c))return null;
  const native=await readQualifiedManagedContext(tx,{workspaceId:c.workspaceId,projectId:c.projectId,environmentId:c.environmentId});
  if(!native||native.digest!==c.providerPolicyDigest||native.targetDigest!==c.targetDigest)return null;
  const r=await tx.query<{manifest:{services?:{id:string;source:DraftGitSource}[]},service_id:string}>(`select rm.manifest,q.service_id from zenith_execution.requests q
   join public.revision_manifests rm on (rm.workspace_id,rm.revision_id)=(q.workspace_id,q.revision_id)
   where(q.workspace_id,q.project_id,q.environment_id,q.operation_id,q.deployment_id,q.revision_id)=($1,$2,$3,$4,$5,$6)
   and q.mode='zenith-managed' for share of q,rm`,[c.workspaceId,c.projectId,c.environmentId,c.operationId,c.deploymentId,c.revisionId]);
  const svc=r[0]?.manifest?.services;if(r.length!==1||svc?.length!==1||svc[0].id!==r[0].service_id)return null;
  const w=await readReviewedGithubSource(tx,{workspaceId:c.workspaceId,projectId:c.projectId,serviceId:svc[0].id,source:svc[0].source},{expectedDigest:c.sourceDigest});
  if(!w.ok||w.digest!==c.sourceDigest)return null;
  const conf=await resolveConfigurationParts(tx,{workspaceId:c.workspaceId,projectId:c.projectId,environmentId:c.environmentId,serviceId:svc[0].id,commitSha:w.witness.commitSha,
   sourceDigest:c.sourceDigest,manifest:r[0].manifest,mode:"zenith-managed",accountId:native.assignment.operator.managedWorkloadAccountId,region:native.assignment.operator.region});
  if(!conf.ok||conf.summary.configDigest!==c.configDigest||conf.summary.requirementsDigest!==c.requirementsDigest||conf.summary.secretSetDigest!==c.secretSetDigest)return null;
  const relays=approvedRelays(native.assignment,native.qualification,conf.runtime.egress,c.configDigest,c.secretSetDigest);
  return relays?{...native,witness:w.witness,relays}:null;
 });if(!v)return null;const sourceAttestation=await sourceFor(c,v.qualification);return {...v,sourceAttestation};},
 async previous(c,stage){return db.tx(async tx=>await authorized(tx,c)?(await readPreviouslyObserved(tx,c,stage))?.evidence??null:null);},
 async record(c,e){return db.tx(async tx=>await authorized(tx,c)?recordManagedObservation(tx,c,e):{kind:"refused" as const});},
 async config(c){return db.tx(async tx=>await authorized(tx,c)?resolveExecutionRuntime(tx,c):null);},
 async previousServing(c){return db.tx(async tx=>{
  if(!c.previousRevisionId||!await authorized(tx,c))return null;
  const rs=await tx.query<{evidence:ManagedStageProof;scope_digest:string;receipt_digest:string}>(`select m.evidence,m.scope_digest,m.receipt_digest
   from zenith_execution.requests q join zenith_execution.stage_attempts s on s.operation_id=q.operation_id and s.stage='rollout' and s.state='observed'
   join zenith_beta_managed.execution_observation m on (m.operation_id,m.stage,m.generation,m.claim_id,m.receipt_digest)=(s.operation_id,s.stage,s.generation,s.claim_id,s.receipt_digest)
   where (q.workspace_id,q.project_id,q.environment_id,q.revision_id)=($1,$2,$3,$4) and q.mode='zenith-managed' and q.state='verified'
   and q.target_digest=$5 and ($6::text is null or q.deployment_id=$6) and m.evidence->'target'->>'imageDigest'=q.artifact_digest for share of q,s,m`,[c.workspaceId,c.projectId,c.environmentId,c.previousRevisionId,c.targetDigest,c.rollback?.currentDeploymentId??null]);
  const e=rs[0]?.evidence;return rs.length===1&&e?.type==="observed-rollout"&&digest(["zenith.managed.stage-proof.v1",rs[0].scope_digest,"rollout",e])===rs[0].receipt_digest?e.target:null;
 });},
 };
}
