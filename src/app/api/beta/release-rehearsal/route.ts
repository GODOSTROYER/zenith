/** An authenticated, explicitly enabled local database hold. No provider or runner is booted. */
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { ApiError,currentRequest,json,route } from '@/lib/server/context';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { localRehearsalOrigin,localReleaseRehearsalEnabled,localRehearsalPlatformTarget } from '@/lib/beta/local-release-rehearsal';
import { platformDb,isOpenedPlatformPostgresTarget } from '@/lib/controlplane/db/open';
import { assertBrowserSession } from '@/app/api/platform/v1/_lib/browser';
import { isBrokerError } from '@/lib/capabilities/errors';
import { readWaitlistJson } from '@/lib/waitlist/http';
import { requireStepUp } from '@/lib/auth/mfa';
import { reviewReleaseIntake,reserveReleaseIntake,cancelReleaseIntake,readReleaseIntake,reviewManagedAwsDestination,selectManagedAwsDestination } from '@/lib/beta/release-intake';

export const dynamic='force-dynamic'; export const runtime='nodejs';
const id=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
const match=z.strictObject({workspaceId:id,principalId:id,projectId:id,environmentId:id});
const op=z.discriminatedUnion('operation',[
  match.extend({operation:z.literal('reserve'),reviewDigest:z.string().regex(/^[a-f0-9]{64}$/),expectedMode:z.enum(['customer-owned','zenith-managed'])}),
  match.extend({operation:z.literal('cancel'),deploymentId:id}),
  match.extend({operation:z.literal('select-managed-target'),choiceDigest:z.string().regex(/^[a-f0-9]{64}$/)}),
]);
const safe=(data:unknown,status=200)=>{const r=json(data,status);r.headers.set('cache-control','private, no-store');return r;};
function error(e:unknown){const status=e instanceof ApiError?e.status:isBrokerError(e)?e.status:503;return safe({ok:false,code:e instanceof ApiError&&e.platformCode==='mfa_required'?'mfa_required':status===401||status===403?'denied':'unavailable',dispatchEnabled:false},status);}
async function subject(req:NextRequest,s:z.infer<typeof match>,write:boolean){
  const member=currentRequest()?.member,user=currentRequest()?.user,ws=currentRequest()?.workspace;
  if(!isSupabaseConfigured()||!user||user.id!==s.principalId||!member||member.id!==user.id||!['admin','editor'].includes(member.role)||member.workspaceId!==s.workspaceId||ws?.id!==s.workspaceId)throw new ApiError('Unavailable rehearsal scope.',403);
  const proof=await assertBrowserSession(req,{mutation:write});
  if(proof.principal.kind!=='user'||proof.principal.id!==user.id||proof.workspaceId!==ws.id)throw new ApiError('Unavailable rehearsal scope.',403);
  if(write) await requireStepUp(req,{subject:user.id,workspaceId:ws.id});
  req.signal.throwIfAborted();return {workspaceId:ws.id,actorId:user.id};
}
async function localDatabase(){
 const target=localRehearsalPlatformTarget(); if(!target)throw new ApiError('Native local data unavailable.',503);
 const db=await platformDb();
 // Do not rely on a kind string or mutable environment alone. Check the driver opener's actual bound native target.
 if(!isOpenedPlatformPostgresTarget(db,target.host,target.port,target.database,target.username))throw new ApiError('Native local data unavailable.',503);
 return db;
}
// Operator-defined slot names can contain account IDs. Only the chosen region, finite previous
// kind, and a comparison ref derived from the existing scoped decision reach the browser.
function managedProjection(result:Awaited<ReturnType<typeof reviewManagedAwsDestination>>){
 if(!result.ok)return result;
 return {ok:true,dispatchEnabled:false,state:result.state,mode:result.mode,region:result.region,
   previousDestination:result.previousDestination,previousRegion:result.previousRegion,bindingVersion:result.bindingVersion,
   choiceDigest:result.choiceDigest,validUntil:result.validUntil};
}
const get=route({storedRecordReadOnly:true,existingMembershipRead:true,workspaceRole:'editor',errorResponse:error},async req=>{
 const q=req.nextUrl.searchParams,view=q.get('view'),params=new URLSearchParams(q);
 if(view!==null){
   if(!['attempt','managed-target'].includes(view)||q.getAll('view').length!==1)throw new ApiError('Invalid rehearsal selection.',400);
   params.delete('view');
 }
 const attemptId=view==='attempt'?id.safeParse(q.get('deploymentId')):undefined;
 if(view==='attempt'){
   if(!attemptId?.success||q.getAll('deploymentId').length!==1)throw new ApiError('Invalid rehearsal selection.',400);
   params.delete('deploymentId');
 }
 const parsed=match.safeParse(Object.fromEntries(params));if(params.size!==4||!parsed.success)throw new ApiError('Invalid rehearsal selection.',400);
 const s=parsed.data,who=await subject(req,s,false);
 if(view==='managed-target'&&currentRequest()?.member?.role!=='admin')throw new ApiError('Unavailable rehearsal scope.',403);
 const db=await localDatabase(),sc={projectId:s.projectId,environmentId:s.environmentId};
 if(attemptId?.success){
   const record=await readReleaseIntake(db,who,{...sc,deploymentId:attemptId.data});
   return safe({...s,...record,...(record.ok?{canCancel:record.deploymentId===attemptId.data&&['reserved','validated_held','leased'].includes(record.state)}:{})});
 }
 const result=view?managedProjection(await reviewManagedAwsDestination(db,who,sc)):await reviewReleaseIntake(db,who,sc);return safe({...s,...result});
});
const post=route({localReleaseRehearsalWrite:true,workspaceRole:'editor',errorResponse:error},async req=>{
 if(req.nextUrl.search||!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')??''))throw new ApiError('Invalid rehearsal request.',400);
 const parsed=op.safeParse(await readWaitlistJson(req,4096));if(!parsed.success)throw new ApiError('Invalid rehearsal request.',400);
 const {operation,workspaceId,principalId,projectId,environmentId}=parsed.data,s={workspaceId,principalId,projectId,environmentId},sc={projectId,environmentId};
 const who=await subject(req,s,true);
 if(operation==='select-managed-target'&&currentRequest()?.member?.role!=='admin')throw new ApiError('Unavailable rehearsal scope.',403);
 const db=await localDatabase();
 if(operation==='select-managed-target')return safe({...s,...managedProjection(await selectManagedAwsDestination(db,who,{...sc,choiceDigest:parsed.data.choiceDigest}))});
 if(operation==='cancel')return safe({...s,...await cancelReleaseIntake(db,who,{...sc,deploymentId:parsed.data.deploymentId})});
 const {expectedMode,reviewDigest}=parsed.data;
 // One native transaction checks the exact mode, digest, role, sources and target.
 // A second preflight would incorrectly refuse an idempotent replay of a committed hold.
 req.signal.throwIfAborted();
 return safe({...s,...await reserveReleaseIntake(db,who,{...sc,reviewDigest,expectedMode})});
});
type Ctx={params:Promise<Record<string,string>>};
function enabled(req:NextRequest){return localReleaseRehearsalEnabled()&&localRehearsalOrigin(req.nextUrl.origin);}
export const GET=(req:NextRequest,ctx:Ctx)=>enabled(req)?get(req,ctx):safe({ok:false,code:'unavailable',dispatchEnabled:false},404);
export const POST=(req:NextRequest,ctx:Ctx)=>enabled(req)?post(req,ctx):safe({ok:false,code:'unavailable',dispatchEnabled:false},404);
