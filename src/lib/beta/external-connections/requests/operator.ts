/** Private server integration only. No public HTTP route/issuer/seed, no export from the user API.
 * A decision only records that a separately assigned human examined the same metadata. */
import type {NextRequest} from 'next/server';
import type {Sql} from '@/lib/controlplane/types';
import {digest} from '@/lib/controlplane/digest';
import {requireOpsOperator} from '@/lib/ops/operator';
import {configuredOriginSetting} from '@/lib/auth/public-origin';
import {dbNow,millis} from '../../release-intake/contracts';
import {captureProposal} from './snapshot';
import {transition,token,id,parse,failure,guarded,deny,selected,type Base} from './contract';

type OpBase=Base&{workspaceId:string;requestId:string;expectedVersion:number};
const opBase=transition.extend({workspaceId:id});
const decision=opBase.extend({operatorReviewToken:token});
async function verified(req:NextRequest):Promise<string|null>{
 try{
  const o=configuredOriginSetting(),site=req.headers.get('sec-fetch-site');
  if((site!==null&&site!=='same-origin'&&site!=='none')||['authorization','x-zenith-actor','x-zenith-actor-key'].some(k=>req.headers.has(k)))return null;
  if(req.method!=='POST'||!o||new URL(o).protocol!=='https:'||new URL(o).origin!==o||req.headers.get('origin')!==o||new URL(req.url).origin!==o)return null;
  const actor=await requireOpsOperator(req,true);return id.safeParse(actor.id).success?actor.id:null;
 }catch{return null;}
}
async function operatorSnapshot(tx:Sql,actor:string,q:OpBase){
 const {workspaceId,projectId,environmentId,serviceId,profile,requestId,expectedVersion}=q;
 // No information about an existing request before the independent human's live scoped mandate.
 const [m]=await tx.query<{version:number;fence:string;valid_until:string}>(`select version,xmin::text as fence,valid_until from zenith_external_review.reviewer_mandates
 where (workspace_id,project_id,environment_id,service_id,profile,reviewer_id)=($1,$2,$3,$4,$5,$6)
 and enabled and purpose='record-review-only' and valid_from<=clock_timestamp() and valid_until>clock_timestamp() for share`,[workspaceId,projectId,environmentId,serviceId,profile,actor]);
 if(!m)return deny('review_held');
 const [r]=await tx.query<{requested_by:string;state:string;version:number;selected_keys:string[];evidence_digest:string}>(`select requested_by,state,version,selected_keys,evidence_digest from zenith_external_review.requests
 where (workspace_id,project_id,environment_id,service_id,profile,request_id)=($1,$2,$3,$4,$5,$6::uuid) for update`,[workspaceId,projectId,environmentId,serviceId,profile,requestId]);
 if(!r||r.requested_by===actor)return deny('review_held');
 if(r.state!=='requested'||r.version!==expectedVersion)return deny('state_changed');
 // No stale approval of a new source, target or changed/missing metadata through an old request.
 const sc={projectId,environmentId,serviceId,profile},keys=parse(selected,r.selected_keys);
 const snap=await captureProposal(tx,{workspaceId,actorId:r.requested_by},sc,keys);
 if(snap.evidenceDigest!==r.evidence_digest)return deny('stale_proposal');
 const now=await dbNow(tx),end=Math.min(millis(m.valid_until),millis(snap.expiresAt));
 if(!Number.isFinite(end)||now>=end)return deny('review_held');
 const expiresAt=new Date(end).toISOString();
 const signature=digest({purpose:'external-request.operator-disposition-only.v1',actor,workspaceId,sc,requestId,expectedVersion,receipt:snap.evidenceDigest,mandate:[m.version,m.fence],expiresAt});
 return {operatorReviewToken:signature,expiresAt,mandateVersion:m.version,profile,selectedKeys:keys,setup:snap.setup,keyStates:snap.keyStates,finalGuard:snap.finalGuard};
}
export async function previewExternalConnectionOperatorReview(db:Sql,req:NextRequest,q:OpBase){
 const actor=await verified(req);if(!actor)return failure('review_held');
 return guarded(db,async tx=>{const b=parse(opBase,q),r=await operatorSnapshot(tx,actor,b);
  return {requestId:b.requestId,profile:r.profile,selectedKeys:r.selectedKeys,setup:r.setup,keyStates:r.keyStates,operatorReviewToken:r.operatorReviewToken,expiresAt:r.expiresAt,effect:'none' as const};});
}
export async function recordExternalConnectionOperatorReview(db:Sql,req:NextRequest,q:OpBase&{operatorReviewToken:string}){
 const actor=await verified(req);if(!actor)return failure('review_held');
 return guarded(db,async tx=>{const b=parse(decision,q),r=await operatorSnapshot(tx,actor,b);if(b.operatorReviewToken!==r.operatorReviewToken)return deny('stale_proposal');
  const saved=await tx.query(`update zenith_external_review.requests set state='operator-reviewed',version=version+1,updated_by=$7,mandate_version=$8
   where (workspace_id,project_id,environment_id,service_id,profile,request_id,version,state)=($1,$2,$3,$4,$5,$6::uuid,$9::bigint,'requested')
    and clock_timestamp()<$10::timestamptz and zenith_external_review.metadata_current($1,$2,$3,$4,$11::text::jsonb) returning request_id`,[b.workspaceId,b.projectId,b.environmentId,b.serviceId,b.profile,b.requestId,actor,r.mandateVersion,b.expectedVersion,r.expiresAt,JSON.stringify(r.finalGuard)]);
  if(saved.length!==1)return deny('review_held');
  return {requestId:b.requestId,state:'operator-reviewed' as const,version:2,effect:'none' as const};
 });
}
