import type {Sql} from "@/lib/controlplane/types";
import {allow,capacity,current,limits,member,type Current,type Row} from "./authority";
import {storedEvidence} from "./evidence";
import {hash,id,iso,n,refuse,sha,transaction,type HeldReview,type IntakeReceipt,type IntakeState,type ReleaseMode,type ScopeInput,type Subject} from "./contracts";

export function output(r:Row):IntakeReceipt{
 if(!r||!id(r.region)||!id(r.service_id)||!sha(r.commit_sha)||!id(r.deployment_id)||!id(r.revision_id)||!id(r.dispatch_id)||!hash(r.review_digest)||!["customer-owned","zenith-managed"].includes(String(r.mode))||
 !["reserved","leased","validated_held","reconciliation_required","cancelled","rejected"].includes(String(r.state))||!Number.isSafeInteger(n(r.generation))||
 r.build_slots!==1||r.runtime_tasks!==2||!Number.isSafeInteger(n(r.upper_cost_milli_usd)))return refuse("unavailable");
 return {ok:true,dispatchEnabled:false,deploymentId:r.deployment_id,revisionId:r.revision_id,dispatchId:r.dispatch_id,
 state:r.state as IntakeState,generation:n(r.generation),mode:r.mode as ReleaseMode,reviewDigest:r.review_digest,
 region:r.region,source:{serviceId:r.service_id,commitSha:r.commit_sha},validUntil:iso(r.expiry),reserved:{buildSlots:1,runtimeTasks:2,upperCostMilliUsd:n(r.upper_cost_milli_usd)}};
}
const projected=(r:Current):HeldReview=>({ok:true,dispatchEnabled:false,mode:r.mode,reviewDigest:r.reviewDigest,
 region:r.target.region,source:{serviceId:r.serviceId,commitSha:r.commitSha},validUntil:new Date(r.expiry).toISOString(),reserved:{buildSlots:1,runtimeTasks:2,upperCostMilliUsd:r.upper}});

/** db must be an authorized, co-located product+platform SQL authority. Subject must come from current signed request. */
export function reviewReleaseIntake(db:Sql,s:Subject,scope:ScopeInput){
 return transaction(db,false,async tx=>{allow(s,scope);await member(tx,s);
  const l=await limits(tx,s.workspaceId,true);const snap=await current(tx,s,scope,storedEvidence,l);await capacity(tx,s.workspaceId,l);
  return projected(snap);});
}
async function createParent(tx:Sql,c:Current){
 const {workspaceId:w,projectId:p,environmentId:e}=c.scope;
 // The already existing ordinary product AWS contract handles this variant; it never changes the serving pointer.
 if(c.target.kind==="customer-owned"){
  const rows=await tx.query<Row>(`select version,id,data->>'platformConnectionId' platform_id from public.connections where workspace_id=$1 and id=$2 and provider='aws' and status='healthy' and data->>'revokedAt' is null for share`,[w,c.env.connection_id]);
  if(rows.length!==1||rows[0].platform_id!==c.target.connectionId)return refuse("target_unavailable");
  const request={...c.scope,actorId:c.actorId,reviewedToken:c.reviewDigest,witness:{projectVersion:c.projectVersion,environmentVersion:c.environmentVersion,
   connectionVersion:rows[0].version,connectionId:rows[0].id,previousRevisionId:c.env.deployed_revision_id,estimatedCostDeltaUsd:0}};
  const [r]=await tx.query<{outcome:Record<string,unknown>}>(`select public.zenith_hold_reviewed_deployment($1::text::jsonb) as outcome`,[JSON.stringify(request)]);
  const ret=r?.outcome;if(ret?.outcome!=="held"||ret.state!=="held"||!id(ret.deploymentId)||!id(ret.revisionId))return refuse("environment_busy");
  // The legacy hold requires a numeric plan delta; a quota envelope is NOT a price estimate.
  // Never show its placeholder zero as the price of this release.
  await tx.query(`update public.deployments set data=data-'estCostDeltaUsd' where workspace_id=$1 and project_id=$2 and environment_id=$3 and id=$4 and revision_id=$5`,[w,p,e,ret.deploymentId,ret.revisionId]);
  return {d:ret.deploymentId,r:ret.revisionId};
 }
 // No fabricated customer connection for an operator-owned target, and no fallback if the environment also points to customer AWS.
 if(c.env.connection_id!==null)return refuse("target_unavailable");
 const live=await tx.query(`select 1 from public.deployments where workspace_id=$1 and project_id=$2 and environment_id=$3 and
   status in('planning','awaiting_approval','applying','verifying','rolling_back') limit 1`,[w,p,e]);
 const other=await tx.query(`select 1 from public.reviewed_deployment_outbox where workspace_id=$1 and project_id=$2 and environment_id=$3 and state='held' limit 1`,[w,p,e]);
 if(live.length||other.length)return refuse("environment_busy");
 const [{d,r,num}]=await tx.query<{d:string;r:string;num:number}>(`select 'dpl-'||gen_random_uuid()::text d,'rvw-'||gen_random_uuid()::text r,
  (coalesce(max(number),0)+1)::int num from public.revisions where workspace_id=$1 and project_id=$2`,[w,p]);
 const author=JSON.stringify({type:"user",id:c.actorId,name:"Workspace member"});
 await tx.query(`insert into public.revisions(id,workspace_id,project_id,number,created_at,data) values($1,$2,$3,$4,clock_timestamp(),jsonb_build_object('message','Reviewed managed AWS deployment (held)','author',$5::text::jsonb))`,[r,w,p,num,author]);
 // Always copy the SQL-held canonical manifest, never the HTTP/request document.
 await tx.query(`insert into public.revision_manifests(revision_id,workspace_id,manifest) select $1,$2,data->'workingManifest' from public.projects where workspace_id=$2 and id=$3`,[r,w,p]);
 await tx.query(`insert into public.deployments(id,workspace_id,project_id,environment_id,revision_id,status,created_at,data) values($1,$2,$3,$4,$5,'planning',clock_timestamp(),
 jsonb_strip_nulls(jsonb_build_object('executor','workflow','guidedReviewHeld',true,'previousRevisionId',$6::text,'actor',$7::text::jsonb,'steps','[]'::jsonb,'outputs','[]'::jsonb,'changeSummary','Reviewed managed AWS deployment (held)')))`,[d,w,p,e,r,c.env.deployed_revision_id,author]);
 const env=await tx.query(`update public.environments set active_deployment_id=$1, version=version+1,updated_at=clock_timestamp() where workspace_id=$2 and project_id=$3 and id=$4 and version=$5 and active_deployment_id is null returning id`,[d,w,p,e,c.environmentVersion]);
 if(env.length!==1)return refuse("review_changed");
 await tx.query(`insert into public.reviewed_deployment_outbox(workspace_id,project_id,environment_id,review_token,requested_by,revision_id,revision_number,deployment_id,
 previous_revision_id,connection_id,platform_connection_id,project_version,environment_version,connection_version,requires_approval,intake_mode)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,null,null,$10,$11,null,false,'zenith-managed')`,[w,p,e,c.reviewDigest,c.actorId,r,num,d,c.env.deployed_revision_id,c.projectVersion,c.environmentVersion]);
 await tx.query(`insert into public.workspace_versions as v(workspace_id,version,touched_projects,updated_at) values($1,1,jsonb_build_array($2::text),clock_timestamp())
 on conflict(workspace_id) do update set version=v.version+1,touched_projects=excluded.touched_projects,updated_at=excluded.updated_at`,[w,p]);
 return {d,r};
}
export function reserveReleaseIntake(db:Sql,s:Subject,scope:ScopeInput&{reviewDigest:string;expectedMode?:ReleaseMode}){
 return transaction(db,true,async tx=>{
  allow(s,scope);if(!hash(scope.reviewDigest)||(scope.expectedMode!==undefined&&!(["customer-owned","zenith-managed"] as const).includes(scope.expectedMode)))return refuse("invalid_input");await member(tx,s);
  const args=[s.workspaceId,scope.projectId,scope.environmentId,s.actorId,scope.reviewDigest];
  const read=()=>tx.query<Row>(`select * from public.beta_release_intake where (workspace_id,project_id,environment_id,requested_by,review_digest)=($1,$2,$3,$4,$5)`,args);
  const replay=(r:Row)=>scope.expectedMode!==undefined&&r.mode!==scope.expectedMode?refuse("review_changed"):output(r);
  const before=await read();if(before.length===1)return replay(before[0]); // no new authority on replay; works after cancel/policy expiry.
  const l=await limits(tx,s.workspaceId);
  const raced=await read();if(raced.length===1)return replay(raced[0]);
  const c=await current(tx,s,scope,storedEvidence,l);
  if(c.reviewDigest!==scope.reviewDigest||(scope.expectedMode!==undefined&&c.mode!==scope.expectedMode))return refuse("review_changed");
  await capacity(tx,s.workspaceId,l);
  const {d,r}=await createParent(tx,c);
  const rows=await tx.query<Row>(`insert into public.beta_release_intake(deployment_id,workspace_id,project_id,environment_id,revision_id,requested_by,mode,review_digest,manifest_digest,
   target_digest,source_digest,release_basis,commit_sha,service_id,expiry,upper_cost_milli_usd,global_policy_version,workspace_policy_version,region)
   select $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,to_timestamp($15::double precision/1000),$16,$17,$18,$19
   where clock_timestamp()<to_timestamp($15::double precision/1000) returning *`,
   [d,s.workspaceId,scope.projectId,scope.environmentId,r,s.actorId,c.mode,c.reviewDigest,c.manifestDigest,c.targetDigest,c.sourceDigest,c.basis,c.commitSha,c.serviceId,c.expiry,c.upper,c.globalPolicy,c.workspacePolicy,c.target.region]);
  if(rows.length!==1)return refuse("target_unavailable");return output(rows[0]);
 });
}
/** Existing public cancellation bundle remains authoritative: exact owner/admin and no movement of another revision. */
export async function cancelParent(tx:Sql,s:Subject,sco:ScopeInput,intake:Row){
 const [{result}]=await tx.query<{result:Record<string,unknown>}>(`select public.zenith_cancel_reviewed_hold($1::text::jsonb) result`,[JSON.stringify({workspaceId:s.workspaceId,actorId:s.actorId,projectId:sco.projectId,environmentId:sco.environmentId,deploymentId:intake.deployment_id,revisionId:intake.revision_id})]);
 if(result?.outcome!=="cancelled")return refuse(result?.outcome==="denied"?"denied":"needs_reconciliation");
 const [r]=await tx.query<Row>(`select * from public.beta_release_intake where workspace_id=$1 and deployment_id=$2`,[s.workspaceId,intake.deployment_id]);
 return output(r);
}

/** An already recorded local decision, NOT the current target/source, provider history, or permission to retry.
 * Return only an exact native parent/child and the current authorized subject; a lost response never needs
 * another reserve call just to view the accepted local history. */
export function readReleaseIntake(db:Sql,s:Subject,scope:ScopeInput&{deploymentId:string}){
 return transaction(db,false,async tx=>{
  allow(s,scope);if(!id(scope.deploymentId))return refuse("invalid_input");
  const role=await member(tx,s);
  const got=await tx.query<Row>(`select i.* from public.beta_release_intake i
   join public.reviewed_deployment_outbox h on (h.workspace_id,h.project_id,h.environment_id,h.deployment_id,h.revision_id,h.intake_mode,h.requested_by,h.review_token)=
    (i.workspace_id,i.project_id,i.environment_id,i.deployment_id,i.revision_id,i.mode,i.requested_by,i.review_digest)
   join public.deployments d on (d.workspace_id,d.project_id,d.environment_id,d.id,d.revision_id)=(i.workspace_id,i.project_id,i.environment_id,i.deployment_id,i.revision_id)
   join public.environments e on (e.workspace_id,e.project_id,e.id)=(i.workspace_id,i.project_id,i.environment_id)
   join public.projects p on (p.workspace_id,p.id)=(i.workspace_id,i.project_id)
   where (i.workspace_id,i.project_id,i.environment_id,i.deployment_id)=($1,$2,$3,$4)
   and ($5='admin' or i.requested_by=$6) and ((i.state='cancelled' and h.state='cancelled' and d.status='cancelled') or
    (i.state<>'cancelled' and h.state='held' and d.status='planning' and d.ended_at is null))
   for share of i,h,d,e,p`,[s.workspaceId,scope.projectId,scope.environmentId,scope.deploymentId,role,s.actorId]);
  return got.length===1?output(got[0]):refuse("denied");
 });
}
