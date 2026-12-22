/** Disposable DB only; this fixture never reads a real credential, opens a provider or uses a production sealer. */
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import type {PlatformDbHandle} from '@/lib/controlplane/db';
import type {Sql} from '@/lib/controlplane/types';
import {createEnvironmentSecretStore,type Slot,type VerifiedSession,type StoredReceipt,type Outcome} from '@/lib/secrets/environment-store';
import {formatEnvSlot} from '@/lib/beta/environment-secrets/identity';
import {migrateReleaseFixture} from '../self-service-release/held-intake.fixture';
import type {EnvSecretCustodyLabel} from '@/lib/beta/environment-secrets/custody';
export const migration=()=>readFile('supabase/migrations/0047_environment_secret_custody.sql','utf8');
export const authorityProfile={issuerId:'11111111-1111-4111-8111-11111111abcd',keyGeneration:1};
export const names=(s:Slot)=>[s.workspaceId,s.projectId,s.environmentId,s.serviceId,s.key];
export const unwrap=<T>(r:Outcome<T>):T=>{if(!r.ok)throw Error('Fixture failed: '+r.code);return r.value;};
export const declaration=(s:Slot)=>formatEnvSlot({projectId:s.projectId,serviceId:s.serviceId,key:s.key})!;
export async function setup(db:PlatformDbHandle){
 await migrateReleaseFixture(db); // protects all subsequent statements: branded loopback cluster or private :memory: only
 await db.exec(await readFile('supabase/migrations/0042_beta_execution_configuration.sql','utf8'));
 await db.exec(await readFile('supabase/migrations/0046_external_connection_requests.sql','utf8'));await db.exec(await migration());
}
export async function grant(db:Sql,s:Slot,actor:string,enable=true,lineage?:string){
 await db.query(`insert into zenith_env_secrets.writer_mandates as a(workspace_id,project_id,environment_id,service_id,key_name,actor_id,lineage_id,
  issuer_id,key_generation,version,recovery_epoch,enabled,workspace_fence,member_fence,project_fence,environment_fence,valid_from,valid_until)
  select $1,$2,$3,$4,$5,$6,coalesce($7::uuid,gen_random_uuid()),$8::uuid,1,1,platform.current_recovery_epoch(),$9,w.xmin::text,m.xmin::text,p.xmin::text,e.xmin::text,
  clock_timestamp()-interval '1 minute',clock_timestamp()+interval '30 minutes' from public.workspaces w,public.members m,public.projects p,public.environments e
  where w.id=$1 and w.workspace_id=w.id and m.workspace_id=$1 and m.id=$6 and p.workspace_id=$1 and p.id=$2 and e.workspace_id=$1 and e.project_id=$2 and e.id=$3
  on conflict(workspace_id,project_id,environment_id,service_id,key_name,actor_id) do update set version=a.version+1,enabled=excluded.enabled,
  recovery_epoch=excluded.recovery_epoch,workspace_fence=excluded.workspace_fence,member_fence=excluded.member_fence,project_fence=excluded.project_fence,environment_fence=excluded.environment_fence,
  lineage_id=coalesce($7::uuid,a.lineage_id),valid_from=excluded.valid_from,valid_until=excluded.valid_until`,
 [...names(s),actor,lineage??null,authorityProfile.issuerId,enable]);
}
export async function seed(db:Sql,ns:string){
 const w='w-'+ns,actor='a-'+ns,p='p-'+ns,service='web',key='DATABASE_URL';
 const a:Slot={workspaceId:w,projectId:p,environmentId:'staging-'+ns,serviceId:service,key},b={...a,environmentId:'production-'+ns},
 c={...a,projectId:'other-project-'+ns,environmentId:'other-env-'+ns},foreign={...a,workspaceId:'foreign-'+ns};
 await db.query("insert into public.workspaces(id,workspace_id,slug,name) values($1,$1,$1,'Local fixture')",[w]);
 await db.query("insert into public.members(id,workspace_id,role) values($1,$2,'admin'),($3,$2,'editor')",[actor,w,'editor-'+ns]);
 for(const target of [a,c]){
  const manifest={services:[{id:service,name:'web',kind:'web',env:[{key,secretRef:declaration(target)}]}]};
  await db.query("insert into public.projects(id,workspace_id,slug,name,data) values($1,$2,$1,'Local fixture',$3::text::jsonb)",[target.projectId,w,JSON.stringify({workingManifest:manifest})]);
 }
 for(const s of [a,b,c]){
  await db.query("insert into public.environments(id,workspace_id,project_id,class,data) values($1,$2,$3,'sandbox','{}'::jsonb)",[s.environmentId,w,s.projectId]);
  await grant(db,s,actor);
 }
 return {a,b,c,foreign,actor};
}
export function controller(db:PlatformDbHandle,workspaceId:string,actorId:string,beforeSession?:()=>Promise<void>){
 const state:{role:'aal2'|'aal1';actor:string;workspace:string;blocked:boolean;deadline?:number}={role:'aal2',actor:actorId,workspace:workspaceId,blocked:false};
 const labels:EnvSecretCustodyLabel[]=[];
 const store=createEnvironmentSecretStore({db,...authorityProfile,
 async readVerifiedSession():Promise<VerifiedSession|null>{
  if(beforeSession)await beforeSession();
  return state.blocked||state.role!=='aal2'?null:{workspaceId:state.workspace,actorId:state.actor,origin:'same-origin',session:'aal2',validFromMs:Date.now()-1000,validUntilMs:state.deadline??Date.now()+60000};
 },async sealFresh(label,bytes){labels.push(label);
   // Opaque, fake provider bytes. Tests assert custody, scope discrimination & atomic metadata, not cryptography.
   return {iv:randomBytes(12).toString('base64'),authTag:randomBytes(16).toString('base64'),ciphertext:randomBytes(bytes.byteLength).toString('base64')};
 }});
 return {store,state,labels};
}
export type Store=ReturnType<typeof controller>['store'];
export async function prepared(store:Store,s:Slot,action:'enroll'|'rotate'|'retire',generation:number,epoch=0,operationId:string=randomUUID()){
 const q={operationId,action,expectedGeneration:generation,recoveryEpoch:epoch},p=unwrap(await store.prepare(s,q));
 if(p.kind!=='prepared')throw Error('Expected fresh, isolated operation');
 return {q,p};
}
export async function issued(store:Store,s:Slot,action:'enroll'|'rotate',generation:number,epoch=0){
 const {q,p}=await prepared(store,s,action,generation,epoch);
 const h=await store.freshEnrollment.issue({...p.expectation,bytes:new TextEncoder().encode('private fixture sentinel')});
 if(!h)throw Error('Expected scoped fixture issuance');return {q,p,h};
}
export async function storeFresh(store:Store,s:Slot,action:'enroll'|'rotate',generation:number,epoch=0):Promise<StoredReceipt>{
 const t=await issued(store,s,action,generation,epoch);return unwrap(await store.commit(s,t.q.operationId,t.h));
}
