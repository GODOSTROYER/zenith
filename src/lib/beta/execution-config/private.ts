/** Called ONLY inside the canonical native execution transaction with its own scoped
 * product snapshot and AWS target. No identity/repository/config supplied by a browser.
 * Does not open a credential, secret, cloud client or network connection. */
import {z} from 'zod';
import {digest} from '@/lib/controlplane/digest';
import {readHistoricSource,type RetainedOperation} from './historic-source';
import type {Sql} from '@/lib/controlplane/types';
import {readReviewedGithubSource} from '@/lib/sources/github/release-source-witness';
import {basicSupabaseKey,executionKeyPattern,reservedExecutionKey} from '@/lib/sources/github/execution-requirements';
import {checkHealthPath} from '@/lib/domain/health-path';
import {looksSecretKey,urlHasCredentials} from '@/lib/resources/secrets';
import type {ExecutionRequirements} from '@/lib/sources/github/execution-requirements';
export type ExecutionConfigScope={workspaceId:string;projectId:string;environmentId:string;serviceId:string;commitSha:string;sourceDigest:string;manifest:unknown;mode:'customer-owned'|'zenith-managed';region:string;accountId:string};
export type ExecutionConfigCode='source_requirements_unavailable'|'unsupported_requirements'|'configuration_unavailable'|'secret_binding_unavailable'|'egress_unavailable';
const deny=(code:ExecutionConfigCode)=>({ok:false as const,code});
const key=z.string().regex(executionKeyPattern).refine(v=>!reservedExecutionKey(v));
const sha=z.string().regex(/^[a-f0-9]{64}$/);
const keyId=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,139}$/);
const mode=z.enum(['customer-owned','zenith-managed']);
const stamp=z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/).refine(s=>Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s);
const number=z.number().int().positive().max(2147483647);
const health=z.string().min(1).max(140).refine(v=>checkHealthPath(v).ok&&v===v.trim()&&!v.includes('%')&&/^\/[A-Za-z0-9._/-]*$/.test(v)&&v.split('/').every(s=>s!=='.'&&s!=='..'));
const source=z.strictObject({type:z.literal('git'),repo:z.string(),ref:z.string().regex(/^[0-9a-f]{40}$/),dockerfile:z.string(),contextDir:z.string().optional(),contextDigest:sha});
const svc=z.strictObject({id:keyId,name:z.string().min(1).max(64),kind:z.literal('web'),source,size:z.enum(['nano','small']).optional(),replicas:z.literal(1).optional(),port:z.number().int().min(1).max(65535),healthPath:health,env:z.array(z.union([z.strictObject({key,value:z.string().min(1).max(2048)}),z.strictObject({key,secretRef:z.string().max(310)})])).max(32),ownership:z.literal('managed').optional()});
const manifest=z.strictObject({version:z.literal(1),services:z.array(svc).length(1),resources:z.array(z.never()).length(0),routes:z.array(z.never()).length(0),bindings:z.array(z.never()).length(0)});
const targetHost=z.string().max(250).refine(s=>/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z]{1,62}$/.test(s)&&!/(?:^|\.)(?:localhost|internal|local|test|invalid|example|arpa)$/.test(s));
const kinds=z.enum(['postgres','supabase-auth']);
const secret = z.strictObject({key,ref:z.string().max(310),version:number,updatedAt:stamp,rowFence:z.string().regex(/^[1-9][0-9]{0,9}$/),targetArn:z.string().max(530),targetVersion:z.string().regex(/^[A-Za-z0-9_-]{32,64}$/),deliveryReceipt:sha});
const network = z.strictObject({kind:kinds,host:targetHost,port:z.union([z.literal(443),z.literal(5432)]),key,policyReceipt:sha});
const registered=z.strictObject({schema:z.literal('zenith.runtime-config.v1'),secrets:z.array(secret).max(32),egress:z.array(network).max(2)});
type Registered=z.infer<typeof registered>;
type Service=z.infer<typeof svc>;
const canonicalDate=(x:unknown)=>{const t=x instanceof Date?x.getTime():typeof x==='string'?Date.parse(x):NaN;return Number.isFinite(t)?new Date(t).toISOString():null;};
const obj=(x:unknown):x is Record<string,unknown>=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const order=<T extends {key:string}>(a:T,b:T)=>a.key<b.key?-1:a.key>b.key?1:0;
const plainCred=(key:string,v:string)=>looksSecretKey(key)||/^(?:DATABASE_URL|POSTGRES_URL)$/.test(key)||urlHasCredentials(v)||!v.trim()||v!==v.trim()||/\s/.test(v)||Array.from(v).some(c=>c.charCodeAt(0)<32)||/(?:-----BEGIN|AKIA[0-9A-Z]{16}|gh[pousr]_|github_pat_|sk[-_]|eyJ[A-Za-z0-9_-]{12,}\.)/.test(v);
const noExpiry='9999-12-31T23:59:59.999Z'; // Empty configuration contributes no finite provider authority. Caller still caps review by all other grants + DB expiry.
function validateBindings(i:ExecutionConfigScope,r:ExecutionRequirements,s:Service,b:Registered,versions:Record<string,unknown>,generation:number,validUntil:string){
 const names=s.env.map(e=>e.key);if(new Set(names).size!==names.length||new Set(r.variables.map(e=>e.name)).size!==r.variables.length||new Set(r.dependencies).size!==r.dependencies.length)return deny('configuration_unavailable');
 const by=new Map(s.env.map(e=>[e.key,e]));
 const detected=new Map(r.variables.map(e=>[e.name,e.classification]));
 if(r.variables.some(v=>!by.has(v.name)))return deny('configuration_unavailable');
 const secrets=s.env.filter(e=>'secretRef' in e); const literals=s.env.filter(e=>'value' in e).sort(order);
 if(literals.some(e=>plainCred(e.key,e.value)||detected.get(e.key)==='secret'))return deny('secret_binding_unavailable');
 if(literals.some(e=>!(e.key.endsWith('SUPABASE_URL')?e.value.length<=370:/^[A-Za-z0-9_.:-]{1,160}$/.test(e.value))))return deny('configuration_unavailable');
 const sortedSecrets=b.secrets.toSorted(order);
 if(secrets.length!==sortedSecrets.length||new Set(sortedSecrets.map(x=>x.key)).size!==secrets.length||new Set(sortedSecrets.map(x=>x.targetArn)).size!==secrets.length||Object.keys(versions).length!==secrets.length)return deny('secret_binding_unavailable');
 for(const s of sortedSecrets){
  const entry=by.get(s.key),current=versions[s.ref];
  if(!entry||!('secretRef' in entry)||entry.secretRef!==s.ref||s.ref!=='vault:'+i.projectId+'/'+i.serviceId+'/'+s.key||!obj(current)||current.version!==s.version||current.updatedAt!==s.updatedAt||current.rowFence!==s.rowFence)return deny('secret_binding_unavailable');
  // Immutable destination version + account/region + tenancy; do not allow aliases, wildcard, mutable stages, or names that hop tenant boundaries.
  const expected='arn:aws:secretsmanager:'+i.region+':'+i.accountId+':secret:zenith/'+i.workspaceId+'/'+i.projectId+'/'+i.environmentId+'/'+i.serviceId+'/'+s.key+'-';
  if(!s.targetArn.startsWith(expected)||! /^[a-zA-Z0-9]{6}$/.test(s.targetArn.slice(expected.length)))return deny('secret_binding_unavailable');
 }
 const egress=b.egress.toSorted((a,b)=>a.kind.localeCompare(b.kind)),needed=new Set(r.dependencies);
 if(names.some(k=>/^(?:DATABASE_URL|POSTGRES_URL)$/.test(k)))needed.add('postgres');
 if(names.some(k=>k.includes('SUPABASE_')))needed.add('supabase-auth');
 if(egress.length!==needed.size||new Set(egress.map(x=>x.kind)).size!==needed.size)return deny('egress_unavailable');
 for(const e of egress){
  const v=by.get(e.key);if(!v||!needed.has(e.kind))return deny('egress_unavailable');
  if(e.kind==='postgres'){if(e.port!==5432||!['POSTGRES_URL','DATABASE_URL'].includes(e.key)||!('secretRef' in v))return deny('egress_unavailable');}
  if(e.kind==='supabase-auth'){
   if(e.port!==443||! /^(?:(?:NEXT_PUBLIC|VITE|PUBLIC)_)?SUPABASE_URL$/.test(e.key)||!('value' in v)||v.value!=='https://'+e.host)return deny('egress_unavailable');
   if(!secrets.some(s=>basicSupabaseKey(s.key)))return deny('secret_binding_unavailable');
  }
 }
 if(literals.some(e=>e.key.endsWith('SUPABASE_URL')&&!egress.some(n=>n.key===e.key)))return deny('egress_unavailable');
 const requirementsDigest=digest(r);
 const secretSetDigest=digest({format:'zenith.scoped-runtime-secret-references.v1',workspace:i.workspaceId,project:i.projectId,environment:i.environmentId,service:i.serviceId,mode:i.mode,account:i.accountId,region:i.region,generation,secrets:sortedSecrets});
 const configDigest=digest({format:'zenith.reviewed-runtime-config.v1',sourceDigest:i.sourceDigest,requirementsDigest,secretSetDigest,environment:i.environmentId,port:s.port,healthPath:s.healthPath,size:s.size??'small',replicas:s.replicas??1,variables:literals,egress,generation});
 return {ok:true as const,summary:{requirementsDigest,configDigest,secretSetDigest,validUntil,port:s.port,healthPath:s.healthPath,plainCount:literals.length,secretCount:secrets.length,externalCount:egress.length},
  runtime:{port:s.port,healthPath:s.healthPath,variables:literals.map(({key,value})=>({key,value})),secrets:sortedSecrets.map(({key,targetArn,targetVersion})=>({key,targetArn,targetVersion})),
   egress:egress.map(({kind,host,port,policyReceipt})=>({kind,host,port,policyReceipt})),validUntil}};

}
async function readParts(tx:Sql,i:ExecutionConfigScope,purpose:'execution'|'planning-inventory',retained?:RetainedOperation){
 try{
  if(![i.workspaceId,i.projectId,i.serviceId,i.environmentId].every(x=>keyId.safeParse(x).success)||!mode.safeParse(i.mode).success||! /^[0-9]{12}$/.test(i.accountId)||i.accountId==='000000000000'||! /^[a-z]{2}-[a-z]+-\d$/.test(i.region)||!sha.safeParse(i.sourceDigest).success)return deny('configuration_unavailable');
  const draft=manifest.safeParse(i.manifest);if(!draft.success)return deny('unsupported_requirements');
  const s=draft.data.services[0];if(s.id!==i.serviceId||s.source.ref!==i.commitSha)return deny('source_requirements_unavailable');
  const historic=retained?await readHistoricSource(tx,i,retained,s.source):null;
  if(retained&&!historic)return deny('source_requirements_unavailable');
  const current=retained?null:await readReviewedGithubSource(tx,{workspaceId:i.workspaceId,projectId:i.projectId,serviceId:i.serviceId,source:s.source},{expectedDigest:i.sourceDigest});
  const r=historic?.witness.requirements??(current?.ok?current.witness.requirements:undefined);if(!r)return deny('source_requirements_unavailable');
  const finish=(x:ReturnType<typeof validateBindings>)=>{
   if(!x.ok||!historic)return x;
   const old=historic.expected,rt={port:x.runtime.port,healthPath:x.runtime.healthPath,variables:x.runtime.variables,secrets:x.runtime.secrets,egress:x.runtime.egress};
   if(x.summary.requirementsDigest!==old.requirementsDigest||x.summary.configDigest!==old.configDigest||x.summary.secretSetDigest!==old.secretSetDigest||digest(rt)!==old.runtimeDigest)return deny('configuration_unavailable');
   return x;
  };
  if(r.state!=='complete'||r.dependencies.some(d=>d!=='postgres'&&d!=='supabase-auth'))return deny('unsupported_requirements');
  if((r.port!==null&&s.port!==r.port)||(r.healthPath!==null&&s.healthPath!==r.healthPath))return deny('configuration_unavailable');
  // A v1 binding proves only a project-shared vault row and a destination in the
  // selected environment. It never demonstrates that environment's ownership of
  // the source bytes. Applies equally to initial review, stage reads and rollback.
  if(purpose==='execution'&&(s.env.some(entry=>'secretRef' in entry)||r.variables.some(v=>v.classification==='secret')))return deny('secret_binding_unavailable');
  const rows=await tx.query<Record<string,unknown>>('select * from public.zenith_read_execution_config($1,$2,$3,$4,$5,$6,$7,$8)',[i.workspaceId,i.projectId,i.environmentId,i.serviceId,i.mode,i.accountId,i.region,i.sourceDigest]);
  if(!rows.length){
   return finish(validateBindings(i,r,s,{schema:'zenith.runtime-config.v1',secrets:[],egress:[]},{},0,noExpiry));
  }
  const x=rows[0],b=registered.safeParse(x.bindings),until=canonicalDate(x.valid_until);
  if(rows.length!==1||x.state!=='active'||!b.success||!until||!Number.isSafeInteger(x.generation)||Number(x.generation)<1||!obj(x.vault_versions))return deny('configuration_unavailable');
  return finish(validateBindings(i,r,s,b.data,x.vault_versions,Number(x.generation),until));
 }catch{return deny('configuration_unavailable');}
}

/** The ONLY projection that can return worker coordinates. Never accepts a
 * browser-selected mode switch to the planning-only v1 inventory reader. */
export const resolveConfigurationParts=(tx:Sql,i:ExecutionConfigScope,retained?:RetainedOperation)=>readParts(tx,i,'execution',retained);

/** Private planner only: a recorded binding can be reviewed as inventory without
 * supplying execution authority. Deliberately discard values, ARN/version pairs
 * and source identities here, not in the browser-facing route. */
export async function inspectPlanningBindingRecords(tx:Sql,i:ExecutionConfigScope) {
 const parts=await readParts(tx,i,'planning-inventory');
 return parts.ok ? {ok:true as const,summary:parts.summary,egress:parts.runtime.egress} : parts;
}
