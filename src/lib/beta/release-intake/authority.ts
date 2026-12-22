import {confirmedManagedChoice} from "./managed-intent-store";
import {digest} from "@/lib/controlplane/digest";
import type {Sql} from "@/lib/controlplane/types";
import {dbNow,hash,id,isObj,millis,n,refuse,sha,type DraftSource,type Evidence,type ReleaseMode,type ScopeInput,type Subject} from "./contracts";

export type Row=Record<string,unknown>;
export const allow=(s:Subject,sc:ScopeInput)=>{if(!s||!sc||![s.workspaceId,s.actorId,sc.projectId,sc.environmentId].every(id))refuse("invalid_input");};
export async function member(tx:Sql,s:Subject){
 const rows=await tx.query<{role:string}>(`select role from public.members where workspace_id=$1 and id=$2 for share`,[s.workspaceId,s.actorId]);
 if(rows.length!==1||!["admin","editor"].includes(rows[0].role))return refuse("denied");return rows[0].role;
}
export async function limits(tx:Sql,workspaceId:string,readOnly=false){
 const rows=await tx.query<Row>(`select dimension,version,build_slots,runtime_tasks,exposure_milli_usd,per_release_milli_usd,valid_until,enabled
 from public.beta_release_limits where (dimension='global' and key='all') or (dimension='workspace' and key=$1)
 order by dimension,key `+(readOnly?"for share":"for update"),[workspaceId]);
 const [g,w]=rows;
 const now=await dbNow(tx);
 if(rows.length!==2||g.dimension!=="global"||w.dimension!=="workspace"||rows.some(r=>r.enabled!==true||!Number.isSafeInteger(n(r.version))||
   !["build_slots","runtime_tasks","exposure_milli_usd","per_release_milli_usd"].every(k=>n(r[k])>0)||
   !Number.isFinite(millis(r.valid_until))||millis(r.valid_until)<=now))return refuse("policy_unavailable");
 return {g,w,upper:Math.max(n(g.per_release_milli_usd),n(w.per_release_milli_usd)),expiry:Math.min(millis(g.valid_until),millis(w.valid_until))};
}
export type Limits=Awaited<ReturnType<typeof limits>>;
export async function capacity(tx:Sql,workspaceId:string,l:Limits){
 // Both policy rows remain locked until commit. Other releases cannot both win the last slot.
 const [row]=await tx.query<Record<string,number>>(`select coalesce(sum(build_slots),0)::bigint gb,coalesce(sum(runtime_tasks),0)::bigint gt,coalesce(sum(upper_cost_milli_usd),0)::bigint gc,
 coalesce(sum(build_slots) filter(where workspace_id=$1),0)::bigint wb,coalesce(sum(runtime_tasks) filter(where workspace_id=$1),0)::bigint wt,
 coalesce(sum(upper_cost_milli_usd) filter(where workspace_id=$1),0)::bigint wc from public.beta_release_intake where state not in('cancelled','rejected')`,[workspaceId]);
 if(!row||![row.gb,row.gt,row.gc,row.wb,row.wt,row.wc,l.upper].every(x=>Number.isSafeInteger(x)&&x>=0))return refuse("unavailable");
 if(row.gb>n(l.g.build_slots)-1||row.gt>n(l.g.runtime_tasks)-2||row.gc>n(l.g.exposure_milli_usd)-l.upper||
 row.wb>n(l.w.build_slots)-1||row.wt>n(l.w.runtime_tasks)-2||row.wc>n(l.w.exposure_milli_usd)-l.upper)return refuse("quota_exhausted");
}
function service(manifest:unknown){
 if(!isObj(manifest)||![1,2].includes(Number(manifest.version))||!Array.isArray(manifest.services)||manifest.services.length!==1||
 !Array.isArray(manifest.resources)||manifest.resources.length!==0)return refuse("unsupported_service");
 // Fail closed on active non-web nodes instead of deploying part of the reviewed application.
 for(const k of ["functions","native","components","jobs","nodes"])if(manifest[k]!==undefined&&(!Array.isArray(manifest[k])||(manifest[k] as unknown[]).length))return refuse("unsupported_service");
 if(manifest.release!==undefined || (manifest.nodePlacement!==undefined&&(!isObj(manifest.nodePlacement)||Object.keys(manifest.nodePlacement).length)))return refuse("unsupported_service");
 const svc:unknown=manifest.services[0];if(!isObj(svc)||!id(svc.id)||svc.kind!=="web"||!isObj(svc.source))return refuse("unsupported_service");
 const r=svc.source;
 if(r.type!=="git"||typeof r.repo!=="string"||!sha(r.ref)||typeof r.dockerfile!=="string"||!r.dockerfile||!hash(r.contextDigest)||
 (r.contextDir!==undefined&&typeof r.contextDir!=="string"))return refuse("source_unavailable");
 return {id:svc.id,source:{type:"git",repo:r.repo,ref:r.ref,dockerfile:r.dockerfile,contextDir:r.contextDir,contextDigest:r.contextDigest} satisfies DraftSource};
}
export async function current(tx:Sql,subject:Subject,scope:ScopeInput,evidence:Evidence,l:Limits,held?:Row){
 const {workspaceId,actorId}=subject,{projectId,environmentId}=scope;
 const p=await tx.query<Row>(`select version,data->'workingManifest' manifest from public.projects where workspace_id=$1 and id=$2 for update`,[workspaceId,projectId]);
 const e=await tx.query<Row>(`select version,class,data,connection_id,active_deployment_id,deployed_revision_id from public.environments where workspace_id=$1 and project_id=$2 and id=$3 for update`,[workspaceId,projectId,environmentId]);
 if(p.length!==1||e.length!==1||!isObj(e[0].data))return refuse("denied");
 const env=e[0],settings=e[0].data,mode:ReleaseMode=settings.managementMode==="zenith_managed"?"customer-owned":settings.managementMode==="fully_managed"?"zenith-managed":refuse("target_unavailable");
 if(held ? (env.active_deployment_id!==held.deployment_id||p[0].version!==held.project_version||env.version!==n(held.environment_version)+1||env.deployed_revision_id!==held.previous_revision_id||
 held.requested_by!==actorId||held.intake_mode!==mode||held.state!=="held") : env.active_deployment_id!==null)return refuse(held?"review_changed":"environment_busy");
 if(!isObj(settings.policies)||settings.policies.approvalRequired!==false||!(env.class==="sandbox"||env.class==="staging"))return refuse("approval_required");
 const manifest=p[0].manifest,svc=service(manifest), sc={workspaceId,projectId,environmentId};
 const source=await evidence.source(tx,sc,svc.id,svc.source);
 if(!source||!hash(source.digest)||source.commitSha!==svc.source.ref)return refuse("source_unavailable");
 const target=await evidence.target(tx,sc,mode);
 if(!target||!hash(target.digest)||target.target.kind!==mode||target.target.workspaceId!==workspaceId||target.target.projectId!==projectId||
 target.target.environmentId!==environmentId||!id(target.target.region)||settings.region!==target.target.region||!Number.isSafeInteger(target.target.bindingVersion)||
 target.target.bindingVersion<1||!/^\d{12}$/.test(target.target.accountId))return refuse("target_unavailable");
 if(mode==="zenith-managed"){
  if(env.connection_id!==null||target.target.kind!=="zenith-managed"||!await confirmedManagedChoice(tx,sc,settings,{...target,target:target.target}))return refuse("target_unavailable");
 }else if(settings.target!==undefined&&(!isObj(settings.target)||settings.target.provider!=="aws"||settings.target.region!==target.target.region))return refuse("target_unavailable");
 const expiry=Math.min(l.expiry,millis(target.validUntil));
 if(!Number.isFinite(expiry)||expiry<=await dbNow(tx))return refuse("target_unavailable");
 const manifestDigest=digest(manifest),targetDigest=digest({target:target.target,witness:target.digest});
 const environmentVersion=held?n(held.environment_version):n(env.version),projectVersion=n(p[0].version);
 if(![environmentVersion,projectVersion,l.upper].every(x=>Number.isSafeInteger(x)&&x>0))return refuse("unavailable");
 const basis=digest({v:"zenith.beta.release.validation.v1",...sc,actorId,mode,projectVersion,environmentVersion,previous:env.deployed_revision_id,
 targetDigest,sourceDigest:source.digest,manifestDigest,service:svc.id,sha:source.commitSha,globalPolicy:l.g.version,workspacePolicy:l.w.version,upper:l.upper,
 buildSlots:1,runtimeTasks:2});
 return {scope:sc,mode,actorId,basis,reviewDigest:digest({kind:"explicit-beta-release-review",basis}),expiry,upper:l.upper,
 manifestDigest,targetDigest,sourceDigest:source.digest,commitSha:source.commitSha,serviceId:svc.id,manifest,env,environmentVersion,
 projectVersion,globalPolicy:l.g.version,workspacePolicy:l.w.version,target:target.target};
}
export type Current=Awaited<ReturnType<typeof current>>;
