/** Private, opt-in native store. Never imported by HTTP, the legacy vault, AWS or runtime admission.
 * No general sealed-value writer, plaintext reader or automatic migration. One trusted composition
 * owns one scoped sealer, current-session reader and opaque issuer; none are per-call inputs. */
import type {Sql} from '@/lib/controlplane/types';
import {isOpenedPlatformDbHandle} from '@/lib/controlplane/db/open';
import {createEnvSecretEnvelopeIssuer,FRESH_ENV_SECRET_PURPOSE,type EnvSecretEnrollmentExpectation,type EnvSecretSealedParts} from '@/lib/beta/environment-secrets/custody';
import {bindEnvSecretVersion,validEnvSecretGeneration,validEnvSecretVersionId} from '@/lib/beta/environment-secrets/identity';
import {guarded,ids,millis,nativeGeneration,preparation,refuse,slot,uuid,type IntentAction,type Prepared,type Slot,type SourceMetadata,type StorePorts,type StoredReceipt} from './contract';
import {authority,hostWritable,logical,readOutcome,readSlot,scopeWhere,sessionFor,type Authority} from './native';
export type {Slot,Prepare,SourceMetadata,Prepared,Outcome,StorePorts,StoredReceipt,VerifiedSession} from './contract';

type Intent={operation_id:string;action:IntentAction;slot_id:string;proposed_version_id:string|null;prior_generation:number;
 recovery_epoch:string|number;lineage_id:string;mandate_version:number;mandate_fence:string;resource_fence:string;write_fence:string;issuer_id:string;key_generation:number;expires_at:string|Date};
async function getIntent(tx:Sql,s:Slot,a:Authority,id:string,byVersion=false){
 const [r]=await tx.query<Intent>(`select operation_id,action,slot_id,proposed_version_id,prior_generation,recovery_epoch,lineage_id,
  mandate_version,mandate_fence,resource_fence,write_fence,issuer_id,key_generation,expires_at from zenith_env_secrets.intents where ${scopeWhere}
  and actor_id=$6 and ${byVersion?'proposed_version_id':'operation_id'}=$7::uuid`,[...ids(s),a.actor,id]);
 return r??null;
}
function actionAllowed(action:IntentAction,s:SourceMetadata){
 return action==='enroll'?s.state!=='stored':action==='rotate'?s.state==='stored':s.state==='stored'||s.state==='requires-reenrollment';
}
function expectation(s:Slot,a:Authority,i:Intent,current:SourceMetadata):EnvSecretEnrollmentExpectation|null{
 if(a.epoch!==nativeGeneration(i.recovery_epoch)||a.lineage!==i.lineage_id||a.issuer!==i.issuer_id||a.keyGeneration!==i.key_generation||
 a.mandate!==i.mandate_version||a.mandateFence!==i.mandate_fence||a.resourceFence!==i.resource_fence||a.writeFence!==i.write_fence||a.now>=millis(i.expires_at)||
 current.generation!==i.prior_generation||(current.slotId!==null&&current.slotId!==i.slot_id)||!actionAllowed(i.action,current)||
 (i.action!=='retire'&&!a.declared))return refuse('stale');
 if(i.action==='retire')return null;
 const declaration=logical(s),identity=bindEnvSecretVersion({workspaceId:s.workspaceId,projectId:s.projectId,environmentId:s.environmentId,serviceId:s.serviceId},
  declaration,{versionId:i.proposed_version_id,generation:i.prior_generation+1});
 if(!identity)return refuse('unavailable');
 return {identity,declaration,authority:{actorId:a.actor,mandateVersion:a.mandate,recoveryEpoch:a.epoch,expectedSlotGeneration:i.prior_generation}};
}
async function persist(tx:Sql,s:Slot,a:Authority,i:Intent,parts:EnvSecretSealedParts|null,limit:number,signal?:AbortSignal){
 if(signal?.aborted||!Number.isSafeInteger(limit)||a.now>=limit||(parts===null)!==(i.action==='retire'))return refuse('stale');
 const v=[...ids(s),i.operation_id,i.slot_id,i.prior_generation+1,i.proposed_version_id,a.epoch,a.lineage];
 const state=parts?'stored':'retired';
 // Every row is written in exactly one native transaction. Deferred guards also reject a partial intent/slot/version/receipt at COMMIT.
 await tx.query("select set_config('zenith_env_secret.transfer_deadline_ms',$1,true)",[String(limit)]);
 if(parts)await tx.query(`insert into zenith_env_secrets.versions(workspace_id,project_id,environment_id,service_id,key_name,operation_id,slot_id,generation,
  version_id,recovery_epoch,lineage_id,issuer_id,key_generation,envelope_format,iv,auth_tag,sealed_bytes)
  values($1,$2,$3,$4,$5,$6::uuid,$7::uuid,$8,$9::uuid,$10,$11::uuid,$12::uuid,$13,'env-secret-custody.v1',decode($14,'base64'),decode($15,'base64'),decode($16,'base64'))`,
 [...v,a.issuer,a.keyGeneration,parts.iv,parts.authTag,parts.ciphertext]);
 // Do not use INSERT..ON CONFLICT UPDATE here: the first-insert trigger is deliberately stricter than a rotation.
 const transitioned=await tx.query(i.prior_generation===0?`insert into zenith_env_secrets.slots(workspace_id,project_id,environment_id,service_id,key_name,
  last_operation_id,slot_id,generation,current_version_id,recorded_epoch,lineage_id,state) values($1,$2,$3,$4,$5,$6::uuid,$7::uuid,$8,$9::uuid,$10,$11::uuid,$12)
  returning generation`:`update zenith_env_secrets.slots set last_operation_id=$6::uuid,generation=$8,current_version_id=$9::uuid,recorded_epoch=$10,
  lineage_id=$11::uuid,state=$12 where ${scopeWhere} and slot_id=$7::uuid and generation=$8::integer-1 returning generation`,[...v,state]);
 if(transitioned.length!==1)return refuse('stale');
 await tx.query(`insert into zenith_env_secrets.receipts(workspace_id,project_id,environment_id,service_id,key_name,operation_id,slot_id,generation,
  version_id,recorded_epoch,actor_id,state) values($1,$2,$3,$4,$5,$6::uuid,$7::uuid,$8,$9::uuid,$10,$11,$12)`,[...v.slice(0,10),a.actor,state]);
 hostWritable();if(signal?.aborted)return refuse('not_confirmed');
 return (await readOutcome(tx,s,a,i.operation_id))??refuse('not_confirmed');
}
export function createEnvironmentSecretStore(ports:StorePorts){
 if(!isOpenedPlatformDbHandle(ports.db)||(ports.db.kind==='pglite'&&(process.env.NODE_ENV!=='test'||ports.db.identity!=='pglite://:memory:'))||!validEnvSecretVersionId(ports.issuerId)||!validEnvSecretGeneration(ports.keyGeneration))throw new Error('Invalid private custody profile.');
 const p:StorePorts=Object.freeze({...ports});
 async function inScope<T>(s:Slot,writing:boolean,work:(tx:Sql,a:Authority)=>Promise<T>):Promise<T>{
  // Verify the independently authenticated identity before the short native-only transaction.
  if(!isOpenedPlatformDbHandle(p.db))return refuse('unavailable');
  const session=await sessionFor(p,s);
  return p.db.tx(async tx=>work(tx,await authority(tx,p,s,session,writing)));
 }
 const issuer=createEnvSecretEnvelopeIssuer({sealFresh:p.sealFresh,async readEnrollmentAuthority(expected,signal){
  if(signal.aborted)return null;
  const {workspaceId,projectId,environmentId,serviceId,key,versionId}=expected.identity;
  const answer=await guarded(async()=>{
   const s=slot({workspaceId,projectId,environmentId,serviceId,key});
   return inScope(s,true,async(tx,a)=>{
    const i=await getIntent(tx,s,a,versionId,true);if(!i)return refuse('stale');
    const ex=expectation(s,a,i,await readSlot(tx,s,a));if(!ex||signal.aborted)return refuse('stale');
    return {purpose:FRESH_ENV_SECRET_PURPOSE,identity:ex.identity,...ex.authority,workspaceRole:'admin',mandate:'active',session:'aal2',origin:'same-origin',
     validFromMs:a.now,validUntilMs:Math.min(a.until,millis(i.expires_at),a.now+115000)};
   });});return answer.ok?answer.value:null;
 }});
 const readStatus=(scope:unknown)=>guarded(async()=>{const s=slot(scope);return inScope(s,false,(tx,a)=>readSlot(tx,s,a));});
 const readReceipt=(scope:unknown,operationId:unknown)=>guarded(async()=>{const s=slot(scope),id=uuid(operationId);return inScope(s,false,(tx,a)=>readOutcome(tx,s,a,id));});
 const prepare=(scope:unknown,request:unknown)=>guarded<Prepared>(async()=>{
  const s=slot(scope),q=preparation(request);
  return inScope(s,true,async(tx,a)=>{
   const current=await readSlot(tx,s,a);let i=await getIntent(tx,s,a,q.operationId);
   if(i){
    if(i.action!==q.action||i.prior_generation!==q.expectedGeneration||nativeGeneration(i.recovery_epoch)!==q.recoveryEpoch)return refuse('stale');
    const last=await readOutcome(tx,s,a,q.operationId);if(last)return {kind:'recorded',receipt:last};
   }else{
    if(q.recoveryEpoch!==a.epoch||q.expectedGeneration!==current.generation||!actionAllowed(q.action,current)||(q.action!=='retire'&&!a.declared))return refuse('stale');
    // Native nonce allocation binds a specific proposed new version to this actor and explicit operation; never import old bytes.
    const r=await tx.query(`insert into zenith_env_secrets.intents(workspace_id,project_id,environment_id,service_id,key_name,actor_id,operation_id,
     action,slot_id,proposed_version_id,prior_generation,recovery_epoch,lineage_id,mandate_version,mandate_fence,resource_fence,write_fence,issuer_id,key_generation,expires_at)
     values($1,$2,$3,$4,$5,$6,$7::uuid,$8,coalesce($9::uuid,gen_random_uuid()),case when $8::text='retire' then null else gen_random_uuid() end,$10,$11,
     $12::uuid,$13,$14,$15,$16,$17::uuid,$18,to_timestamp($19::double precision/1000.0)) on conflict do nothing returning operation_id`,[...ids(s),a.actor,q.operationId,
     q.action,current.slotId,q.expectedGeneration,a.epoch,a.lineage,a.mandate,a.mandateFence,a.resourceFence,a.writeFence,a.issuer,a.keyGeneration,Math.min(a.until,a.now+115000)]);
    if(r.length!==1)return refuse('stale');
    i=await getIntent(tx,s,a,q.operationId);if(!i)return refuse('unavailable');
   }
   return {kind:'prepared',operationId:i.operation_id,expiresAt:new Date(millis(i.expires_at)).toISOString(),expectation:expectation(s,a,i,current)};
  });
 });
 const commit=(scope:unknown,operationId:unknown,opaque?:unknown)=>guarded<StoredReceipt>(async()=>{
  const s=slot(scope),id=uuid(operationId);
  const pre=await inScope(s,true,async(tx,a)=>{
   const prior=await readOutcome(tx,s,a,id);if(prior){
    // A new or replayed payload can never be treated as matching already-stored bytes. Reconcile by operation ID only.
    if(opaque!==undefined)return refuse('not_confirmed');return {type:'receipt' as const,prior};
   }
   const i=await getIntent(tx,s,a,id);if(!i)return refuse('stale');
   const ex=expectation(s,a,i,await readSlot(tx,s,a));
   if(!ex){if(opaque!==undefined)return refuse('invalid');return {type:'receipt' as const,prior:await persist(tx,s,a,i,null,Math.min(a.until,millis(i.expires_at)))};}
   return {type:'fresh' as const,ex};
  });
  if(pre.type==='receipt')return pre.prior;
  // Issuer independently verifies current native authorization before releasing its sealed segments to the single trusted writer.
  // Never call the issuer within the SQL transaction: its read is independent, and the closure rechecks all native fences again.
  const confirmed=await issuer.consumeFreshEnvSecretEnvelope(opaque,pre.ex,async(parts,{validUntilMs,signal})=>
   inScope(s,true,async(tx,a)=>{
    if(signal.aborted||a.now>=validUntilMs)return false;
    const prior=await readOutcome(tx,s,a,id);if(prior)return false; // reconcile exact original receipt, not a claim about this submitted material.
    const i=await getIntent(tx,s,a,id);if(!i)return false;
    const ex=expectation(s,a,i,await readSlot(tx,s,a));if(!ex||ex.identity.versionId!==pre.ex.identity.versionId)return false;
    return !!await persist(tx,s,a,i,parts,Math.min(a.until,validUntilMs,millis(i.expires_at)),signal);
   }));
  if(!confirmed)return refuse('not_confirmed');
  try{return await inScope(s,false,async(tx,a)=>(await readOutcome(tx,s,a,id))??refuse('not_confirmed'));}catch{return refuse('not_confirmed');}
 });
 return Object.freeze({readStatus,readReceipt,prepare,commit,freshEnrollment:Object.freeze({issue:issuer.issueFreshEnvSecretEnvelope})});
}
