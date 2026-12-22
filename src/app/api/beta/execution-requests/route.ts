/** Private human execution ingress. No AWS client, executor boot, secret read,
 * POST-to-GET promotion, or implicit release of a Phase B rehearsal hold. */
import {z} from 'zod';
import type {NextRequest} from 'next/server';
import {ApiError,currentRequest,json,route} from '@/lib/server/context';
import {reviewManagedAwsDestination,selectManagedAwsDestination} from '@/lib/beta/release-intake';
import {reviewCustomerAwsDestination,selectCustomerAwsDestination} from '@/lib/beta/customer-execution/destination';
import {safeCloudLabel} from '@/lib/view/cloud-label';
import {withIsolatedExecutionDestination} from '@/lib/beta/isolated-execution-destination';
import {executionIngress} from '@/lib/beta/execution-ingress';
import {isSupabaseConfigured} from '@/lib/supabase/env';
import {platformDb} from '@/lib/controlplane/db/open';
import {assertDefaultMcpProductTopology} from '@/lib/controlplane/db/repos/workflow-start-deploy-authority';
import {assertBrowserSession} from '@/app/api/platform/v1/_lib/browser';
import {isBrokerError} from '@/lib/capabilities/errors';
import {requireStepUp} from '@/lib/auth/mfa';
import {readWaitlistJson} from '@/lib/waitlist/http';
import {reviewExecutionApproval,approveExecutionRequest,reviewExecutionRequest,requestExecution,readExecutionRequest,cancelExecutionRequest} from '@/lib/beta/execution-protocol';

export const dynamic='force-dynamic';export const runtime='nodejs';
const id=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
const uuid=z.string().regex(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
const mode=z.enum(['customer-owned','zenith-managed']);
const scope=z.strictObject({workspaceId:id,principalId:id,projectId:id,environmentId:id});
const read=scope.extend({requestId:uuid.optional(),view:z.enum(['managed-target','customer-target','approval']).optional(),operationId:id.optional(),productConnectionId:id.optional(),intent:z.literal('rollback').optional(),currentDeploymentId:id.optional()}).refine(v=>{
 if(v.view==='approval')return !!v.operationId&&!v.intent&&!v.currentDeploymentId&&!v.requestId&&!v.productConnectionId;
 if(v.operationId)return false;
 if(v.intent==='rollback')return !!v.currentDeploymentId&&!v.requestId&&!v.view&&!v.productConnectionId;
 return !v.currentDeploymentId&&(!v.view||!v.requestId)&&((v.view==='customer-target')===(v.productConnectionId!==undefined));
});
const write=z.discriminatedUnion('operation',[
 scope.extend({operation:z.literal('deploy'),requestId:uuid,expectedMode:mode,executionReviewToken:z.string().regex(/^[0-9a-f]{64}$/)}),
 scope.extend({operation:z.literal('select-customer-target'),productConnectionId:id,choiceDigest:z.string().regex(/^[0-9a-f]{64}$/)}),
 scope.extend({operation:z.literal('select-managed-target'),choiceDigest:z.string().regex(/^[a-f0-9]{64}$/)}),
 scope.extend({operation:z.literal('approve'),operationId:id,executionReviewToken:z.string().regex(/^[a-f0-9]{64}$/)}),
 scope.extend({operation:z.literal('rollback'),requestId:uuid,currentDeploymentId:id,priorRevisionId:id,expectedMode:mode,executionReviewToken:z.string().regex(/^[a-f0-9]{64}$/)}),
 scope.extend({operation:z.literal('cancel'),requestId:uuid})
]);
const response=(v:unknown,status=200)=>{const r=json(v,status);r.headers.set('cache-control','no-store, private');return r;};
const refusal=(code:string,status:number)=>response({ok:false,code},status);
const wrap=(e:unknown)=>{const status=e instanceof ApiError||isBrokerError(e)?e.status:503;return refusal(e instanceof ApiError&&e.platformCode==='mfa_required'?'mfa_required':status===401||status===403?'denied':status===400?'invalid_input':'unavailable',status);};
async function current(req:NextRequest,s:z.infer<typeof scope>,mutation:boolean,adminOnly=false){
 const actual=currentRequest();
 if(!isSupabaseConfigured()||!actual?.user||actual.user.id!==s.principalId||actual.workspace?.id!==s.workspaceId||actual.member?.id!==actual.user.id||actual.member.workspaceId!==s.workspaceId||!['admin','editor'].includes(actual.member.role)||adminOnly&&actual.member.role!=='admin')throw new ApiError('Access unavailable.',403);
 const proof=await assertBrowserSession(req,{mutation});if(proof.principal.kind!=='user'||proof.principal.id!==actual.user.id||proof.workspaceId!==s.workspaceId)throw new ApiError('Access unavailable.',403);
 if(mutation)await requireStepUp(req,{subject:actual.user.id,workspaceId:s.workspaceId});
 req.signal.throwIfAborted();
 const db=await platformDb();await assertDefaultMcpProductTopology(db);req.signal.throwIfAborted();
 return {db,subject:{workspaceId:s.workspaceId,actorId:actual.user.id},act:{projectId:s.projectId,environmentId:s.environmentId}};
}
// The customer sees only the human-readable region/kind and fenced decision. Operator slot IDs can encode account numbers.
function managed(v:Awaited<ReturnType<typeof reviewManagedAwsDestination>>){
 if(!v.ok)return {ok:false,code:v.code};
 return {ok:true,dispatchEnabled:false,mode:v.mode,state:v.state,region:v.region,previousRegion:v.previousRegion,previousDestination:v.previousDestination,
  validUntil:v.validUntil,bindingVersion:v.bindingVersion,choiceDigest:v.choiceDigest,requestEnabled:executionIngress()?.stage==='request'};
}
function customer(v:Awaited<ReturnType<typeof reviewCustomerAwsDestination>>){
 if(!v.ok)return {ok:false,code:v.code};
 if(!/^\d{4}$/.test(v.accountSuffix)||!id.safeParse(v.productConnectionId).success)return {ok:false,code:'target_unavailable'};
 return {ok:true,dispatchEnabled:false,mode:v.mode,state:v.state,region:v.region,previousRegion:v.previousRegion,previousDestination:v.previousDestination,
  validUntil:v.validUntil,productConnectionId:v.productConnectionId,accountLabel:safeCloudLabel(v.accountLabel,'Customer AWS account'),accountSuffix:v.accountSuffix,choiceDigest:v.choiceDigest,requestEnabled:executionIngress()?.stage==='request'};
}
const get=route({storedRecordReadOnly:true,existingMembershipRead:true,workspaceRole:'editor',errorResponse:wrap},async req=>{
 const q=req.nextUrl.searchParams,p=read.safeParse(Object.fromEntries(q));
 if(!p.success||q.size!==Object.keys(p.data).length)throw new ApiError('Invalid scope.',400);
 const {requestId,view,operationId,productConnectionId,intent,currentDeploymentId,...s}=p.data,{db,subject,act}=await current(req,s,false,view==='customer-target'||view==='managed-target');
 if(view==='approval'&&operationId){const v=await reviewExecutionApproval(db,subject,{...act,operationId});return response({...s,...v,requestEnabled:executionIngress()?.stage==='request'});}
 if(view==='customer-target'&&productConnectionId)return response({...s,...customer(await withIsolatedExecutionDestination(db,s.workspaceId,false,tx=>reviewCustomerAwsDestination(tx,subject,{...act,productConnectionId})))});
 if(view==='managed-target')return response({...s,...managed(await withIsolatedExecutionDestination(db,s.workspaceId,false,tx=>reviewManagedAwsDestination(tx,subject,act)))});
 const result=requestId?await readExecutionRequest(db,subject,{...act,requestId}):await reviewExecutionRequest(db,subject,intent==='rollback'&&currentDeploymentId?{...act,intent,currentDeploymentId}:act);
 return response({...s,...result,requestEnabled:executionIngress()?.stage==='request'});
});
const post=route({betaExecutionIntakeWrite:true,workspaceRole:'editor',errorResponse:wrap},async req=>{
 if(req.nextUrl.search||!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')??''))throw new ApiError('Invalid request.',400);
 const p=write.safeParse(await readWaitlistJson(req,4096));if(!p.success)throw new ApiError('Invalid request.',400);
 const s={workspaceId:p.data.workspaceId,principalId:p.data.principalId,projectId:p.data.projectId,environmentId:p.data.environmentId};
 const {db,subject,act}=await current(req,s,true,p.data.operation==='select-managed-target'||p.data.operation==='select-customer-target');
 // Stopping new requests never silently withdraws an existing one. Explicit cancel stays usable in read-only intake mode.
 const cfg=executionIngress();if(!cfg||cfg.origin!==req.nextUrl.origin || (p.data.operation!=='cancel'&&cfg.stage!=='request'))return refusal('not_enrolled',403);
 if(p.data.operation==='select-customer-target'){const {choiceDigest,productConnectionId}=p.data;return response({...s,...customer(await withIsolatedExecutionDestination(db,s.workspaceId,true,tx=>selectCustomerAwsDestination(tx,subject,{...act,productConnectionId,choiceDigest})))});}
 if(p.data.operation==='select-managed-target'){const {choiceDigest}=p.data;return response({...s,...managed(await withIsolatedExecutionDestination(db,s.workspaceId,true,tx=>selectManagedAwsDestination(tx,subject,{...act,choiceDigest})))});}
 if(p.data.operation==='approve'){
  const {operationId,executionReviewToken}=p.data;const v=await approveExecutionRequest(db,subject,{...act,operationId,executionReviewToken});return response({...s,...v});
 }
 if(p.data.operation==='rollback'){
  const {requestId,currentDeploymentId,priorRevisionId,expectedMode,executionReviewToken}=p.data;
  const result=await requestExecution(db,subject,{...act,intent:'rollback',requestId,currentDeploymentId,priorRevisionId,expectedMode,executionReviewToken});return response({...s,...result});
 }
 const result=p.data.operation==='cancel'?await cancelExecutionRequest(db,subject,{...act,requestId:p.data.requestId}):await requestExecution(db,subject,{...act,expectedMode:p.data.expectedMode,requestId:p.data.requestId,executionReviewToken:p.data.executionReviewToken});
 return response({...s,...result});
});
type Ctx={params:Promise<Record<string,string>>};
const available=(req:NextRequest)=>executionIngress()?.origin===req.nextUrl.origin;
export const GET=(req:NextRequest,ctx:Ctx)=>available(req)?get(req,ctx):refusal('not_enrolled',404);
export const POST=(req:NextRequest,ctx:Ctx)=>available(req)?post(req,ctx):refusal('not_enrolled',404);
