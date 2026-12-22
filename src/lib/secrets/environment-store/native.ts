import type {Sql} from '@/lib/controlplane/types';
import {formatEnvSlot,validEnvSecretId,validEnvSecretVersionId} from '@/lib/beta/environment-secrets/identity';
import {ids,millis,nativeGeneration,refuse,type Slot,type StorePorts,type VerifiedSession,type SourceMetadata,type StoredReceipt} from './contract';
const tuple='workspace_id=$1 and project_id=$2 and environment_id=$3 and service_id=$4 and key_name=$5';
export const scopeWhere=tuple;
type Row=Record<string,unknown>;
export async function sessionFor(p:StorePorts,s:Slot):Promise<VerifiedSession>{
 const v=await p.readVerifiedSession();
 if(!v||!validEnvSecretId(v.actorId)||v.workspaceId!==s.workspaceId||v.origin!=='same-origin'||v.session!=='aal2'||
 !Number.isSafeInteger(v.validUntilMs)||!Number.isSafeInteger(v.validFromMs)||v.validFromMs<=0||v.validUntilMs<=v.validFromMs||
 v.validUntilMs-v.validFromMs>120000)return refuse('not_authorized');
 return Object.freeze({...v});
}
export const logical=(s:Slot)=>formatEnvSlot({projectId:s.projectId,serviceId:s.serviceId,key:s.key})??refuse('invalid');
export function hostWritable(){if(!['off','dispatch_paused',''].includes((process.env.ZENITH_MAINTENANCE_MODE??'').trim().toLowerCase()))refuse('stale');}
/** SHARE locks fence absence of a global maintenance row / recovery / cleanup hold without creating or
 * changing any platform row. No remote/custody call inside the native transaction. Locks fail fast. */
export async function authority(tx:Sql,p:StorePorts,s:Slot,session:VerifiedSession,writing:boolean){
 await tx.query("set local lock_timeout='1200ms'");
 await tx.query("set local statement_timeout='3s'");
 if(writing){
  hostWritable();
  await tx.query('lock table platform.recovery_epochs,platform.ops_maintenance,platform.cleanup_writer_holds in share mode nowait');
  // Per-slot lock covers even the first write (there is not yet a row to lock).
  await tx.query('select pg_advisory_xact_lock(hashtextextended($1::text,0))',[JSON.stringify(['zenith-env-secrets-0047',...ids(s)])]);
 }
 const [a]=await tx.query<Row>(`select a.lineage_id,a.issuer_id,a.key_generation,a.version as mandate_version,a.xmin::text as mandate_fence,concat_ws(':',w.xmin::text,p.xmin::text,e.xmin::text) resource_fence,
 a.valid_until,platform.current_recovery_epoch()::int as epoch,clock_timestamp() as now_at,
 (select count(*)::int from jsonb_array_elements(p.data->'workingManifest'->'services') svc where svc->>'id'=$4) as services,
 (select count(*)::int from jsonb_array_elements(p.data->'workingManifest'->'services') svc cross join lateral
  jsonb_array_elements(coalesce(svc->'env','[]'::jsonb)) v where svc->>'id'=$4 and v->>'key'=$5) as assignments,
 exists(select 1 from jsonb_array_elements(p.data->'workingManifest'->'services') svc cross join lateral
  jsonb_array_elements(coalesce(svc->'env','[]'::jsonb)) v where svc->>'id'=$4 and v=jsonb_build_object('key',$5::text,'secretRef',$9::text)) as declared
 from zenith_env_secrets.writer_mandates a
 join public.workspaces w on w.id=a.workspace_id and w.workspace_id=w.id
 join public.members m on m.workspace_id=a.workspace_id and m.id=a.actor_id
 join public.projects p on p.workspace_id=a.workspace_id and p.id=a.project_id
 join public.environments e on e.workspace_id=a.workspace_id and e.project_id=p.id and e.id=a.environment_id
 where a.workspace_id=$1 and a.project_id=$2 and a.environment_id=$3 and a.service_id=$4 and a.key_name=$5 and a.actor_id=$6
 and a.enabled and a.issuer_id=$7::uuid and a.key_generation=$8 and a.recovery_epoch=platform.current_recovery_epoch()
 and a.valid_from<=clock_timestamp() and clock_timestamp()<a.valid_until and m.role='admin'
 and (a.workspace_fence,a.member_fence,a.project_fence,a.environment_fence)=(w.xmin::text,m.xmin::text,p.xmin::text,e.xmin::text)
 for share of a,w,m,p,e`,[...ids(s),session.actorId,p.issuerId,p.keyGeneration,logical(s)]);
 if(!a||a.services!==1||!validEnvSecretVersionId(a.lineage_id)||!validEnvSecretVersionId(a.issuer_id)||typeof a.mandate_fence!=='string'||typeof a.resource_fence!=='string')return refuse('not_authorized');
 const now=millis(a.now_at),until=Math.min(millis(a.valid_until),session.validUntilMs);
 if(now<session.validFromMs||now>=until)return refuse('not_authorized');
 let writeFence='';
 if(writing){
  const [g]=await tx.query<{mode:string;maintenance:string;hold:string;frozen:boolean}>(`with h as
   (select hold_seq from platform.cleanup_writer_holds where workspace_id=$1 and project_id=$2 and environment_id=$3 order by hold_seq desc limit 1)
   select coalesce((select mode from platform.ops_maintenance where id='global'),'off') as mode,
   coalesce((select version::text from platform.ops_maintenance where id='global'),'0') as maintenance,
   coalesce((select hold_seq::text from h),'0') as hold,exists(select 1 from h where not exists
     (select 1 from platform.cleanup_writer_hold_releases r where r.workspace_id=$1 and r.hold_seq=h.hold_seq)) as frozen`,ids(s).slice(0,3));
  if(!g||!['off','dispatch_paused'].includes(g.mode)||g.frozen!==false)return refuse('stale');
  writeFence=g.maintenance+':'+g.hold;
 }
 return {actor:session.actorId,epoch:nativeGeneration(a.epoch),now,until,declared:a.assignments===1&&a.declared===true,
  lineage:a.lineage_id,issuer:a.issuer_id,keyGeneration:nativeGeneration(a.key_generation,false),
  mandate:nativeGeneration(a.mandate_version,false),mandateFence:a.mandate_fence,resourceFence:a.resource_fence,writeFence};
}
export type Authority=Awaited<ReturnType<typeof authority>>;
export async function readSlot(tx:Sql,s:Slot,a:Authority):Promise<SourceMetadata>{
 const [r]=await tx.query<Row>(`select slot_id,generation,state,current_version_id,recorded_epoch,lineage_id,updated_at,
 (select i.resource_fence from zenith_env_secrets.intents i where i.workspace_id=z.workspace_id and i.operation_id=z.last_operation_id) resource_fence
 from zenith_env_secrets.slots z where ${tuple} for share`,ids(s));
 if(!r)return {state:'absent',slotId:null,generation:0,versionId:null,recoveryEpoch:a.epoch,recordedEpoch:null,updatedAt:null};
 if(!validEnvSecretVersionId(r.slot_id)||!['stored','retired'].includes(String(r.state)))return refuse('unavailable');
 const recordedEpoch=nativeGeneration(r.recorded_epoch),generation=nativeGeneration(r.generation,false),updatedAt=new Date(millis(r.updated_at)).toISOString();
 // A tombstoned slot never resurrects, even after restore. For a stored prior era never return a reusable physical version ID.
 const state=r.state==='retired'?'retired':recordedEpoch!==a.epoch||r.lineage_id!==a.lineage||r.resource_fence!==a.resourceFence?'requires-reenrollment':'stored';
 const versionId=state==='stored'?(validEnvSecretVersionId(r.current_version_id)?r.current_version_id:refuse('unavailable')):null;
 return {state,slotId:r.slot_id,generation,versionId,recoveryEpoch:a.epoch,recordedEpoch,updatedAt};
}
export async function readOutcome(tx:Sql,s:Slot,a:Authority,operation:string):Promise<StoredReceipt|null>{
 const [r]=await tx.query<Row>(`select slot_id,generation,state,version_id,recorded_epoch,recorded_at
 from zenith_env_secrets.receipts where ${tuple} and actor_id=$6 and operation_id=$7::uuid`,[...ids(s),a.actor,operation]);
 if(!r)return null;
 if(!validEnvSecretVersionId(r.slot_id)||(r.state!=='stored'&&r.state!=='retired')||
 (r.state==='stored'?!validEnvSecretVersionId(r.version_id):r.version_id!==null))return refuse('unavailable');
 return {operationId:operation,state:r.state,slotId:r.slot_id,generation:nativeGeneration(r.generation,false),versionId:typeof r.version_id==='string'?r.version_id:null,
 recordedEpoch:nativeGeneration(r.recorded_epoch),recordedAt:new Date(millis(r.recorded_at)).toISOString()};
}
