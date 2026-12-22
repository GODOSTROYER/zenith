/** Held-only native worker. Its token can validate immutable input, never obtain an AWS/GitHub/Temporal credential. */
import type {Sql} from "@/lib/controlplane/types";
import {digest} from "@/lib/controlplane/digest";
import {allow,current,limits,member,type Limits,type Row} from "./authority";
import {dbNow,HeldRefusal,id,millis,n,refuse,transaction,type FailureCode,type IntakeReceipt,type ScopeInput,type Subject,type WorkerLease,type WorkerScope} from "./contracts";
import {storedEvidence} from "./evidence";
import {cancelParent,output} from "./ledger";

type Receipt=IntakeReceipt & {leaseToken?:string; leaseUntil?:string};
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const keys=(k:WorkerScope)=>{if(!k||![k.workspaceId,k.deploymentId,k.workerId].every(id))refuse("invalid_input");};
async function row(tx:Sql,w:string,d:string,lock=false){
 const r=await tx.query<Row>(`select * from public.beta_release_intake where workspace_id=$1 and deployment_id=$2`+(lock?" for update":""),[w,d]);
 if(r.length!==1)return refuse("denied");return r[0];
}
function userScope(r:Row){
 if(![r.workspace_id,r.requested_by,r.project_id,r.environment_id].every(id))return refuse("unavailable");
 return {s:{workspaceId:String(r.workspace_id),actorId:String(r.requested_by)},scope:{projectId:String(r.project_id),environmentId:String(r.environment_id)}};
}
async function lifecycle(tx:Sql,r:Row){
 const got=await tx.query<Row>(`select h.*,m.manifest retained_manifest from public.reviewed_deployment_outbox h
 join public.deployments d on (d.workspace_id,d.project_id,d.environment_id,d.id,d.revision_id)=(h.workspace_id,h.project_id,h.environment_id,h.deployment_id,h.revision_id)
 join public.revisions v on (v.workspace_id,v.project_id,v.id)=(h.workspace_id,h.project_id,h.revision_id)
 join public.revision_manifests m on (m.workspace_id,m.revision_id)=(h.workspace_id,h.revision_id)
 where (h.workspace_id,h.project_id,h.environment_id,h.deployment_id,h.revision_id)=($1,$2,$3,$4,$5)
 and h.state='held' and d.status='planning' and d.ended_at is null and h.requires_approval=false
 and d.data @> '{"guidedReviewHeld":true,"executor":"workflow","steps":[],"outputs":[]}'::jsonb and d.data->'steps'='[]' and d.data->'outputs'='[]'
 and not exists(select 1 from public.deployment_events ev where ev.deployment_id=h.deployment_id)
 and d.data - array['executor','guidedReviewHeld','previousRevisionId','actor','steps','outputs','changeSummary','estCostDeltaUsd']='{}'::jsonb
 and d.data->>'previousRevisionId' is not distinct from h.previous_revision_id and d.data#>>'{actor,id}'=h.requested_by
 for share of h,d,v,m`,[r.workspace_id,r.project_id,r.environment_id,r.deployment_id,r.revision_id]);
 if(got.length!==1||digest(got[0].retained_manifest)!==r.manifest_digest||got[0].review_token!==r.review_digest)return refuse("review_changed");return got[0];
}
async function recheck(tx:Sql,base:Row,heldLimits?:Limits){
 const {s,scope}=userScope(base);await member(tx,s);
 const l=heldLimits??await limits(tx,s.workspaceId);
 // Standard product order before parent/child (also used by legacy cancellation).
 const p=await tx.query(`select id from public.projects where workspace_id=$1 and id=$2 for update`,[s.workspaceId,scope.projectId]);
 const e=await tx.query(`select id from public.environments where workspace_id=$1 and project_id=$2 and id=$3 for update`,[s.workspaceId,scope.projectId,scope.environmentId]);
 if(!p.length||!e.length)return refuse("denied");
 const h=await lifecycle(tx,base),c=await current(tx,s,scope,storedEvidence,l,h);
 if(c.reviewDigest!==base.review_digest||c.basis!==base.release_basis||c.targetDigest!==base.target_digest||c.sourceDigest!==base.source_digest||
 c.manifestDigest!==base.manifest_digest||c.commitSha!==base.commit_sha||c.upper!==base.upper_cost_milli_usd||c.serviceId!==base.service_id||
 c.mode!==base.mode||c.globalPolicy!==base.global_policy_version||c.workspacePolicy!==base.workspace_policy_version||Math.min(c.expiry,millis(base.expiry))<=await dbNow(tx))return refuse("review_changed");
 return c;
}
async function unknown(tx:Sql,b:Row):Promise<Receipt>{
 const rows=await tx.query<Row>(`update public.beta_release_intake set state='reconciliation_required',worker_id=null,lease_token=null,lease_until=null,updated_at=clock_timestamp()
 where workspace_id=$1 and deployment_id=$2 and state='leased' and generation=$3 returning *`,[b.workspace_id,b.deployment_id,b.generation]);
 if(rows.length!==1)return refuse("lease_lost");return output(rows[0]);
}
/** A new claim uses the same dispatch identity; lease loss is never permission to send again. */
export function claimReleaseIntake(db:Sql,k:WorkerScope){
 return transaction<Receipt>(db,true,async tx=>{
  keys(k);const before=await row(tx,k.workspaceId,k.deploymentId);const fresh=await recheck(tx,before);
  const b=await row(tx,k.workspaceId,k.deploymentId,true),now=await dbNow(tx);
  if(b.state==="validated_held")return output(b);
  if(b.state==="leased"){
    if(millis(b.lease_until)<=now)return unknown(tx,b);
    // Never hand out a prior lease token, even to someone reusing a worker display name.
    return refuse("lease_lost");
  }
  if(b.state!=="reserved"||n(b.generation)>=3)return refuse(b.state==="reconciliation_required"?"needs_reconciliation":"lease_lost");
  const rows=await tx.query<Row>(`update public.beta_release_intake set state='leased',generation=generation+1,worker_id=$1,lease_token=gen_random_uuid(),
 lease_until=least(expiry,to_timestamp($5::double precision/1000),clock_timestamp()+interval '60 seconds'),updated_at=clock_timestamp()
 where workspace_id=$2 and deployment_id=$3 and state='reserved' and generation=$4 and least(expiry,to_timestamp($5::double precision/1000))>clock_timestamp() returning *`,[k.workerId,k.workspaceId,k.deploymentId,b.generation,fresh.expiry]);
  if(rows.length!==1||!uuid(rows[0].lease_token))return refuse("lease_lost");
  return {...output(rows[0]),leaseToken:rows[0].lease_token,leaseUntil:new Date(millis(rows[0].lease_until)).toISOString()};
 });
}
const stale=new Set<FailureCode>(["denied","source_unavailable","target_unavailable","unsupported_service","approval_required","policy_unavailable","review_changed"]);
/** Settlement never accepts "build succeeded", a caller-supplied artifact, or an AWS/HTTPS observation. */
export function settleHeldReleaseIntake(db:Sql,k:WorkerLease){
 return transaction<Receipt>(db,true,async tx=>{
  keys(k);if(!uuid(k.leaseToken)||!Number.isSafeInteger(k.generation)||k.generation<1||k.generation>3)return refuse("invalid_input");
  const before=await row(tx,k.workspaceId,k.deploymentId);
  // Run the potentially failing recheck inside a savepoint: a missing/mismatched authority cannot turn into success.
  let invalid=false;try{await tx.tx(t=>recheck(t,before));}catch(e){if(!(e instanceof HeldRefusal)||!stale.has(e.code))throw e;invalid=true;}
  const b=await row(tx,k.workspaceId,k.deploymentId,true);
  if(b.state!=="leased"||b.worker_id!==k.workerId||b.lease_token!==k.leaseToken||b.generation!==k.generation)return refuse("lease_lost");
  if(invalid||millis(b.lease_until)<=await dbNow(tx))return unknown(tx,b);
  const rows=await tx.query<Row>(`update public.beta_release_intake set state='validated_held',worker_id=null,lease_token=null,lease_until=null,updated_at=clock_timestamp()
 where workspace_id=$1 and deployment_id=$2 and state='leased' and worker_id=$3 and lease_token=$4::uuid and generation=$5 and least(expiry,lease_until)>clock_timestamp() returning *`,[k.workspaceId,k.deploymentId,k.workerId,k.leaseToken,k.generation]);
  return rows.length===1?output(rows[0]):unknown(tx,b);
 });
}
async function ownerRefs(tx:Sql,s:Subject,scope:ScopeInput&{deploymentId:string}){
 allow(s,scope);if(!id(scope.deploymentId))return refuse("invalid_input");const role=await member(tx,s);
 await tx.query(`select id from public.projects where workspace_id=$1 and id=$2 for update`,[s.workspaceId,scope.projectId]);
 await tx.query(`select id from public.environments where workspace_id=$1 and project_id=$2 and id=$3 for update`,[s.workspaceId,scope.projectId,scope.environmentId]);
 const b=await row(tx,s.workspaceId,scope.deploymentId,true);
 if(b.project_id!==scope.projectId||b.environment_id!==scope.environmentId||(s.actorId!==b.requested_by&&role!=="admin"))return refuse("denied");
 return b;
}
export function cancelReleaseIntake(db:Sql,s:Subject,scope:ScopeInput&{deploymentId:string}){
 return transaction<Receipt>(db,true,async tx=>{const b=await ownerRefs(tx,s,scope);
  if(b.state==="leased")return unknown(tx,b); // revoke the fence; pending exposure is still counted
  if(b.state==="reconciliation_required")return output(b);
  return cancelParent(tx,s,scope,b);});
}
/** Reconciliation is possible ONLY for protocol-v1 validation-only work. Its worker cannot submit to a provider,
 * and the native held-event trigger prevents deployment activity. No paid/external protocols may reuse this method. */
export function reconcileHeldReleaseIntake(db:Sql,s:Subject,scope:ScopeInput&{deploymentId:string;generation:number;intent:"retry"|"cancel"}){
 return transaction<Receipt>(db,true,async tx=>{
  if(!scope||!["retry","cancel"].includes(scope.intent)||!Number.isSafeInteger(scope.generation))return refuse("invalid_input");
  // Agree with reserve/worker lock order: member → global/workspace quota → project/env → release.
  // Cancellation never needs fresh quota/source authority and must remain possible after revocation.
  allow(s,scope);await member(tx,s);
  const heldLimits=scope.intent==="retry"?await limits(tx,s.workspaceId):undefined;
  const b=await ownerRefs(tx,s,scope);
  if(b.generation!==scope.generation)return refuse("lease_lost");
  if(b.state==="leased"&&millis(b.lease_until)<=await dbNow(tx))return unknown(tx,b);
  if(b.state!=="reconciliation_required")return refuse("needs_reconciliation");
  await lifecycle(tx,b); // proof of the isolated, never externally dispatched held record
  const cancelled=scope.intent==="cancel";
  if(!cancelled){if(n(b.generation)>=3)return refuse("needs_reconciliation");await recheck(tx,b,heldLimits);}
  const rows=await tx.query<Row>(`update public.beta_release_intake set state=$1,updated_at=clock_timestamp()
 where workspace_id=$2 and deployment_id=$3 and state='reconciliation_required' and generation=$4 and artifact_digest is null returning *`,
  [cancelled?"cancelled":"reserved",s.workspaceId,b.deployment_id,b.generation]);
  if(rows.length!==1)return refuse("lease_lost");
  return cancelled?cancelParent(tx,s,scope,rows[0]):output(rows[0]);
 });
}
