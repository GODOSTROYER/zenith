/** Workspace-admin bookkeeping. Nothing reads this queue to grant a credential, configure network or deploy. */
import type {Sql} from '@/lib/controlplane/types';
import {digest} from '@/lib/controlplane/digest';
import {authorizeProject,captureProposal,readBasis} from './snapshot';
import {base,subject,proposal,submission,lookup,transition,parse,guarded,deny,selected,uuid,
 type SafeRequest,type Subject,type Base,type KeyState} from './contract';
export type {SafeRequest,Subject as ExternalRequestSubject,Base as ExternalRequestScope,RequestProfile,Setup,KeyState,RequestError,Result} from './contract';
const only=(q:Base):Base=>({projectId:q.projectId,environmentId:q.environmentId,serviceId:q.serviceId,profile:q.profile});
const keyArgs=(s:Subject,q:Base)=>[s.workspaceId,q.projectId,q.environmentId,q.serviceId,q.profile];
type Row=Record<string,unknown>;
const safeDate=(x:unknown)=>{const t=x instanceof Date?x.getTime():typeof x==='string'?Date.parse(x):NaN;return Number.isFinite(t)?new Date(t).toISOString():deny('unavailable');};

function safeRequest(row:Row,who:Subject,q:Base):SafeRequest{
 const requestId=parse(uuid,row.request_id),keys=parse(selected,row.selected_keys);
 if(row.profile!==q.profile||!['requested','operator-reviewed','withdrawn'].includes(String(row.state))||!Number.isSafeInteger(row.version)||
    (row.state==='requested'?row.version!==1:row.version!==2)||!Array.isArray(row.missing_keys)||!Array.isArray(row.draft_only_keys)||
    (row.setup!=='metadata-missing'&&row.setup!=='metadata-present-unverified')||
    ![null,'by-requester','requester-no-longer-admin','older-than-seven-days'].includes(row.withdrawal_reason as string|null))return deny('unavailable');
 const missing=new Set(row.missing_keys),draft=new Set(row.draft_only_keys);
 const keyStates:KeyState[]=keys.map(key=>({key,state:missing.has(key)?'missing':draft.has(key)?'draft-only':'metadata-present'}));
 return {requestId,profile:q.profile,selectedKeys:keys,keyStates,setup:row.setup,
   state:row.state as SafeRequest['state'],version:row.version as number,requestedAt:safeDate(row.requested_at),updatedAt:safeDate(row.updated_at),
   withdrawalReason:row.withdrawal_reason as SafeRequest['withdrawalReason'],
   canWithdraw:row.state==='requested'&&(row.requested_by===who.actorId||row.orphaned===true||row.old_enough===true),effect:'none'};
}
const fields=`r.request_id,r.profile,r.selected_keys,r.missing_keys,r.draft_only_keys,r.setup,r.version,r.state,r.requested_at,r.updated_at,r.requested_by,r.withdrawal_reason,
 r.input_digest,r.evidence_digest,not exists(select 1 from public.members orig where orig.workspace_id=r.workspace_id and orig.id=r.requested_by and orig.role='admin') orphaned,
 r.requested_at<=clock_timestamp()-interval '7 days' as old_enough`;
async function getRequestRow(tx:Sql,s:Subject,q:Base,requestId?:string,lock=false){
 const rows=await tx.query<Row>(`select ${fields} from zenith_external_review.requests r where (workspace_id,project_id,environment_id,service_id,profile)=($1,$2,$3,$4,$5)
 ${requestId?'and request_id=$6::uuid':''} order by (r.state='requested') desc,r.requested_at desc,r.request_id limit 1 ${lock?'for update of r':''}`,[...keyArgs(s,q),...(requestId?[requestId]:[])]);
 return rows[0];
}
export function listExternalConnectionRequestKeys(db:Sql,s:Subject,q:Base){
 return guarded(db,async tx=>{const b=parse(base,q),r=await readBasis(tx,parse(subject,s),b);return {profile:b.profile,eligibleKeySets:r.eligibleKeySets,effect:'none' as const};});
}
export function proposeExternalConnectionRequest(db:Sql,s:Subject,q:Base&{selectedKeys:string[]}){
 return guarded(db,async tx=>{const b=parse(proposal,q),r=await captureProposal(tx,parse(subject,s),only(b),b.selectedKeys);
  return {profile:r.profile,selectedKeys:r.selectedKeys,keyStates:r.keyStates,setup:r.setup,proposalToken:r.proposalToken,expiresAt:r.expiresAt,effect:'none' as const};});
}
export function readExternalConnectionRequest(db:Sql,s:Subject,q:Base&{requestId?:string}){
 return guarded(db,async tx=>{const b=parse(lookup,q),who=parse(subject,s);await authorizeProject(tx,who,b);
  const row=await getRequestRow(tx,who,b,b.requestId);
  return {request:row?safeRequest(row,who,b):null};});
}
export function submitExternalConnectionRequest(db:Sql,s:Subject,q:Base&{selectedKeys:string[];proposalToken:string;requestId:string}){
 return guarded(db,async tx=>{
  const b=parse(submission,q),who=parse(subject,s),sc=only(b);await authorizeProject(tx,who,sc);
  const inputDigest=digest({purpose:'zenith.external-review.idempotence.v1',actor:who,input:b});
  // Repeating the *same* already-committed form returns its historical state, even after expiry or
  // withdrawal. It never repeats the transition. Current authorization still precedes every read.
  const replay=(r:Row)=>r.requested_by===who.actorId&&r.input_digest===inputDigest?{request:safeRequest(r,who,sc)}:deny('request_conflict');
  const existing=await getRequestRow(tx,who,sc,b.requestId,true);if(existing)return replay(existing);
  const captured=await captureProposal(tx,who,sc,b.selectedKeys);
  if(captured.proposalToken!==b.proposalToken)return deny('stale_proposal');
  const group=(state:KeyState['state'])=>JSON.stringify(captured.keyStates.filter(x=>x.state===state).map(x=>x.key));
  const result=await tx.query(`insert into zenith_external_review.requests(workspace_id,project_id,environment_id,service_id,profile,request_id,
   requested_by,selected_keys,missing_keys,draft_only_keys,setup,input_digest,evidence_digest,state,version,updated_by)
   select $1,$2,$3,$4,$5,$6::uuid,$7,array(select jsonb_array_elements_text($8::text::jsonb)),array(select jsonb_array_elements_text($9::text::jsonb)),
   array(select jsonb_array_elements_text($10::text::jsonb)),$11,$12,$13,'requested',1,$7
   where clock_timestamp()<$14::timestamptz and zenith_external_review.metadata_current($1,$2,$3,$4,$15::text::jsonb) on conflict do nothing returning request_id`,
   [...keyArgs(who,sc),b.requestId,who.actorId,JSON.stringify(b.selectedKeys),group('missing'),group('draft-only'),captured.setup,inputDigest,captured.evidenceDigest,captured.expiresAt,JSON.stringify(captured.finalGuard)]);
  const row=await getRequestRow(tx,who,sc,b.requestId);
  if(!row){if(!result.length){const [still]=await tx.query<{current:boolean}>("select clock_timestamp()<$1::timestamptz and zenith_external_review.metadata_current($2,$3,$4,$5,$6::text::jsonb) as current",[captured.expiresAt,who.workspaceId,sc.projectId,sc.environmentId,sc.serviceId,JSON.stringify(captured.finalGuard)]);if(still?.current!==true)return deny('stale_proposal');}return deny('request_conflict');}
  return replay(row);
 });
}
export function withdrawExternalConnectionRequest(db:Sql,s:Subject,q:Base&{requestId:string;expectedVersion:number}){
 return guarded(db,async tx=>{const b=parse(transition,q),who=parse(subject,s);await authorizeProject(tx,who,b);const row=await getRequestRow(tx,who,b,b.requestId,true);
  if(!row)return deny('not_found');const current=safeRequest(row,who,b);
  if(current.state!=='requested'||current.version!==b.expectedVersion)return deny('state_changed');
  if(!current.canWithdraw)return deny('not_authorized');
  const changed=await tx.query(`update zenith_external_review.requests set state='withdrawn',version=version+1,updated_by=$7
    where (workspace_id,project_id,environment_id,service_id,profile,request_id,version,state)=($1,$2,$3,$4,$5,$6::uuid,$8::bigint,'requested') returning request_id`,
    [...keyArgs(who,b),b.requestId,who.actorId,b.expectedVersion]);
  if(changed.length!==1)return deny('state_changed');const saved=await getRequestRow(tx,who,b,b.requestId);if(!saved)return deny('unavailable');return {request:safeRequest(saved,who,b)};
 });
}
