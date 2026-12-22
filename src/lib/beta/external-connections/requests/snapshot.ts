/** Metadata reads on one native product/control-store transaction. No provider, credential reader,
 * external address, raw manifest env values, runtime decision or third-party service is consulted. */
import type {Sql} from '@/lib/controlplane/types';
import {digest} from '@/lib/controlplane/digest';
import {readReviewedGithubSource} from '@/lib/sources/github/release-source-witness';
import {storedEvidence} from '../../release-intake/evidence';
import {confirmedManagedChoice} from '../../release-intake/managed-intent-store';
import {dbNow,hash,id,isObj,millis,sha} from '../../release-intake/contracts';
import {deny,type Base,type KeyState,type Setup,type Subject} from './contract';
type Row=Record<string,unknown>;
type Named={name:string;classification:'secret'|'config'};

export async function authorizeProject(tx:Sql,who:Subject,q:Base){
 const rows=await tx.query<Row>(`select m.version mv,p.version pv,e.version ev,m.xmin::text mf,p.xmin::text pf,e.xmin::text ef,
 e.connection_id,e.data env from public.members m join public.projects p on p.workspace_id=m.workspace_id
 join public.environments e on e.workspace_id=p.workspace_id and e.project_id=p.id
 where m.workspace_id=$1 and m.id=$2 and m.role='admin' and p.id=$3 and e.id=$4 for share of m,p,e`,
 [who.workspaceId,who.actorId,q.projectId,q.environmentId]);
 if(rows.length!==1)return deny('not_authorized');return rows[0];
}
function allowedKeys(q:Base,variables:Named[]){
 const by=new Map(variables.map(v=>[v.name,v.classification]));
 if(variables.length!==by.size)return [];
 if(q.profile!=='supabase-auth')return ['DATABASE_URL','POSTGRES_URL'].filter(k=>by.get(k)==='secret').map(k=>[k]);
 const out:string[][]=[];
 for(const prefix of ['','PUBLIC_','VITE_','NEXT_PUBLIC_']){
  const url=prefix+'SUPABASE_URL';if(by.get(url)!=='config')continue;
  for(const key of [prefix+'SUPABASE_ANON_KEY',prefix+'SUPABASE_PUBLISHABLE_KEY'])if(by.get(key)==='secret')out.push([url,key].sort());
 }return out;
}
export async function readBasis(tx:Sql,who:Subject,q:Base){
 const row=await authorizeProject(tx,who,q);
 const {workspaceId}=who,{projectId,environmentId,serviceId}=q,sc={workspaceId,projectId,environmentId};
 const result=await tx.query<Row>(`select svc->'source' source,svc->>'kind' kind,coalesce(jsonb_typeof(svc->'env'),'array') as env_shape,
  (select count(*)::int from jsonb_array_elements(case when jsonb_typeof(p.data->'workingManifest'->'services')='array' then p.data->'workingManifest'->'services' else '[]'::jsonb end)) service_count
  from public.projects p cross join lateral jsonb_array_elements(case when jsonb_typeof(p.data->'workingManifest'->'services')='array'
  then p.data->'workingManifest'->'services' else '[]'::jsonb end) svc where p.workspace_id=$1 and p.id=$2 and svc->>'id'=$3`,[workspaceId,projectId,serviceId]);
 if(result.length!==1)return deny('not_authorized');
 if(result[0].env_shape!=='array')return deny('bindings_unconfirmed');
 const {source:src,kind,service_count}=result[0];
 if(service_count!==1||kind!=='web'||!isObj(src)||src.type!=='git'||!sha(src.ref)||typeof src.repo!=='string'||!hash(src.contextDigest)||
     typeof src.dockerfile!=='string'||!src.dockerfile||(src.contextDir!==undefined&&typeof src.contextDir!=='string'))return deny('source_unconfirmed');
 const source=await readReviewedGithubSource(tx,{workspaceId,projectId,serviceId,source:{type:'git',repo:src.repo,ref:src.ref,dockerfile:src.dockerfile,contextDir:src.contextDir,contextDigest:src.contextDigest}});
 if(!source.ok||!hash(source.digest)||source.witness.commitSha!==src.ref)return deny('source_unconfirmed');
 const req=source.witness.requirements;
 if(req?.state!=='complete'||!req.dependencies.includes(q.profile==='supabase-auth'?'supabase-auth':'postgres'))return deny('source_unconfirmed');
 const eligibleKeySets=allowedKeys(q,req.variables);
 if(!eligibleKeySets.length)return deny('keys_not_allowed');
 const env=row.env;
 if(!isObj(env))return deny('target_unconfirmed');
 const mode=env.managementMode==='zenith_managed'?'customer-owned':env.managementMode==='fully_managed'?'zenith-managed':null;
 if(!mode)return deny('target_unconfirmed');
 const t=await storedEvidence.target(tx,sc,mode);
 if(!t||t.target.kind!==mode||!hash(t.digest)||t.target.workspaceId!==workspaceId||t.target.projectId!==projectId||t.target.environmentId!==environmentId||
    !id(t.target.region)||t.target.region!==env.region||!/^\d{12}$/.test(t.target.accountId))return deny('target_unconfirmed');
 if(t.target.kind==='zenith-managed'){
  if(row.connection_id!==null||!await confirmedManagedChoice(tx,sc,env,{...t,target:t.target}))return deny('target_unconfirmed');
 }else if(!id(row.connection_id)||(env.target!==undefined&&(!isObj(env.target)||env.target.provider!=='aws'||env.target.region!==t.target.region)))return deny('target_unconfirmed');
 return {who,q,row,sourceDigest:source.digest,eligibleKeySets,target:t,mode,variables:req.variables};
}
export async function captureProposal(tx:Sql,who:Subject,q:Base,keys:string[]){
 const b=await readBasis(tx,who,q), {workspaceId}=who,{projectId,environmentId,serviceId}=q, wanted=[...keys].sort();
 if(!b.eligibleKeySets.some(set=>set.length===wanted.length&&set.every((key,i)=>key===wanted[i])))return deny('keys_not_allowed');
 // Values and locators never leave SQL. Absent records are an explicit request for triage,
 // not an endorsement. A different secret reference or a pasted plaintext credential is not "missing".
 const state:KeyState[]=[], keyFences:unknown[]=[], secretGuards:{key:string;fence:string|null}[]=[];
 for(const key of wanted){
   const classification=b.variables.find(x=>x.name===key)?.classification;if(!classification)return deny('keys_not_allowed');
   const ref='vault:'+projectId+'/'+serviceId+'/'+key;
   const vars=await tx.query<{kind:string}>(`select case
    when v ? 'secretRef' and not v ? 'value' and v->>'secretRef'=$5 then 'scoped-ref'
    when v ? 'value' and not v ? 'secretRef' and jsonb_typeof(v->'value')='string' and length(v->>'value')<=256 and (v->>'value')~'^https://([a-z0-9][a-z0-9-]*[.])+[a-z]{2,63}$' then 'literal'
    else 'unsafe' end as kind
    from public.projects p cross join lateral jsonb_array_elements(p.data->'workingManifest'->'services') as s
    cross join lateral jsonb_array_elements(case when jsonb_typeof(s->'env')='array' then s->'env' else '[]'::jsonb end) as v
    where p.workspace_id=$1 and p.id=$2 and s->>'id'=$3 and v->>'key'=$4`,[workspaceId,projectId,serviceId,key,ref]);
   if(vars.length>1||vars.length===1&&vars[0].kind!==(classification==='secret'?'scoped-ref':'literal'))return deny('bindings_unconfirmed');
   let vault:Row|undefined;
   if(classification==='secret'){
    const vs=await tx.query<Row>('select version,xmin::text as fence from public.secrets where workspace_id=$1 and ref=$2 for share',[workspaceId,ref]);
    if(vs.length>1)return deny('bindings_unconfirmed');vault=vs[0];if(vault&&typeof vault.fence!=='string')return deny('bindings_unconfirmed');secretGuards.push({key,fence:vault?String(vault.fence):null});
   }
   const when=!vars.length?'missing':classification==='secret'&&!vault?'draft-only':'metadata-present';
   state.push({key,state:when});keyFences.push([key,classification,vars[0]?.kind??'absent',vault?[vault.version,vault.fence]:'absent']);
 }
 // Read only generation/status/target metadata, never bindings JSON, connection strings or Vault content.
 const cfg=await tx.query<Row>(`select generation,state,mode,account_id,region,xmin::text as fence,valid_until,
   (state='active' and observed_at<=clock_timestamp() and valid_until>clock_timestamp()) is_current
   from public.beta_execution_config_bindings where workspace_id=$1 and project_id=$2 and environment_id=$3 and service_id=$4 and source_digest=$5 for share`,
   [workspaceId,projectId,environmentId,serviceId,b.sourceDigest]);
 if(cfg.length>1)return deny('bindings_unconfirmed');
 const c=cfg[0];if(c&&(c.mode!==b.mode||c.region!==b.target.target.region||c.account_id!==b.target.target.accountId))return deny('bindings_unconfirmed');
 const [recovery]=await tx.query<{epoch:number}>('select platform.current_recovery_epoch()::integer as epoch');
 if(!recovery||!Number.isSafeInteger(recovery.epoch)||recovery.epoch<0)return deny('unavailable');
 const now=await dbNow(tx),targetUntil=millis(b.target.validUntil);
 if(!Number.isFinite(targetUntil)||targetUntil<=now)return deny('target_unconfirmed');
 // Do not turn an expired config grant into "configured". Expiry alters the snapshot classifier+digest;
 // a pending bookkeeping request can subsequently ask for its renewal, independently of all execution.
 const isCurrent=c?.is_current===true&&millis(c.valid_until)>now;
 const setup:Setup=state.some(s=>s.state!=='metadata-present')||!isCurrent?'metadata-missing':'metadata-present-unverified';
 const evidenceDigest=digest({purpose:'external-request-evidence.v1',who,q,wanted,source:b.sourceDigest,
   nativeTarget:[b.mode,b.target.digest,digest(b.target.target)],membership:[b.row.mv,b.row.mf],
   project:[b.row.pv,b.row.pf],environment:[b.row.ev,b.row.ef],recoveryEpoch:recovery.epoch,
   bindings:c?[c.generation,c.fence,c.state,isCurrent,c.valid_until]:'absent',keyFences,setup});
 const expiresAt=new Date(Math.min((Math.floor(now/120_000)+1)*120_000,targetUntil,...(isCurrent?[millis(c.valid_until)]:[]))).toISOString();
 const finalGuard={epoch:recovery.epoch,source:b.sourceDigest,configFence:c?String(c.fence):null,configCurrent:isCurrent,secretGuards};
 return {profile:q.profile,selectedKeys:wanted,keyStates:state,setup,evidenceDigest,finalGuard,
   proposalToken:digest({purpose:'zenith.external-review.request-proposal.v1',evidenceDigest,expiresAt}),expiresAt,effect:'none' as const};
}
