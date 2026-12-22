/** All reads below share the reserving/claiming SQL transaction. No provider calls, KV, client tuple or secrets. */
import {digest} from '@/lib/controlplane/digest';
import type {Sql} from '@/lib/controlplane/types';
import {readReviewedGithubSource} from '@/lib/sources/github/release-source-witness';
import {storedEvidence} from '../release-intake/evidence';
import {confirmedManagedChoice} from '../release-intake/managed-intent-store';
import {inspectExecutionConfiguration} from '../execution-config';
import {readCustomerExecutionPolicy,allowsCustomerExecutionEgress} from '../customer-execution/policy';
import {readServingEnrollment} from '../trusted-release/enrollment';
import {readManagedExecutionPolicy,allowsManagedExecutionEgress} from '../managed-aws/execution/policy';
import {dbNow,deny,hash,id,isObj,member,millis,n,scoped,sha,type Row} from './common';
import {requestIntent,rollbackInputs} from './rollback';
import {canonicalReleasePolicy} from './policy';
import type {ExecutionMode,ExecutionIntentScope,ExecutionSubject} from './contracts';

export async function lockBudgets(tx:Sql,workspaceId:string){
 const b=await tx.query<Row>(`select * from zenith_execution.budgets where (dimension='global' and key='all') or (dimension='workspace' and key=$1) order by dimension,key for update`,[workspaceId]);
 if(b.length!==2||b[0].dimension!=='global'||b[1].dimension!=='workspace'||b.some(r=>r.enabled!==true||
 !['version','build_slots','runtime_tasks','exposure_milli_usd'].every(k=>n(r[k])>0)))return deny('policy_unavailable');return b;
}
export async function assertCapacity(tx:Sql,workspaceId:string,b:Row[],upper:number){
 // Hold both rows in a stable order; concurrent reservations cannot each spend the final global slot.
 // Verified releases retain runtime cost; unresolved outcomes retain every dimension. Never assume free on timeout.
 const [r]=await tx.query<Record<string,number>>(`with slots as (
 select workspace_id,case when state='verified' then 0 else 1 end builds,2 tasks,upper_cost_milli_usd cost
 from zenith_execution.requests where state<>'cancelled')
 select coalesce(sum(builds),0)::bigint gb,coalesce(sum(tasks),0)::bigint gt,coalesce(sum(cost),0)::bigint gc,
 coalesce(sum(builds) filter(where workspace_id=$1),0)::bigint wb,coalesce(sum(tasks) filter(where workspace_id=$1),0)::bigint wt,
 coalesce(sum(cost) filter(where workspace_id=$1),0)::bigint wc from slots`,[workspaceId]);
 if(!r||Object.values(r).some(v=>!Number.isSafeInteger(v)||v<0)||!Number.isSafeInteger(upper)||upper<1)deny('policy_unavailable');
 if([['g',b[0]],['w',b[1]]].some(pair=>{const [k,p]=pair as [string,Row];return r[k+'b']>n(p.build_slots)-1||r[k+'t']>n(p.runtime_tasks)-2||r[k+'c']>n(p.exposure_milli_usd)-upper;}))deny('quota_exhausted');
}
export async function capture(tx:Sql,subject:ExecutionSubject,scope:ExecutionIntentScope,b:Row[],r?:Row){
 scoped(subject,scope);const role=await member(tx,subject),{workspaceId,actorId}=subject,{projectId,environmentId}=scope;
 const [admission]=await tx.query<Row>('select version,valid_until from zenith_execution.enrollments where workspace_id=$1 and actor_id=$2 and enabled and valid_until>clock_timestamp() for share',[workspaceId,actorId]);
 if(!admission)return deny('not_enrolled');
 // Restore is the only writer. Serialize review/admission/worker checks with that rare administration event.
 // Lock the relation, not merely the old max row: a restore appends a new generation.
 await tx.query('lock table platform.recovery_epochs in share mode nowait');
 const [generation]=await tx.query<{epoch:number}>('select platform.current_recovery_epoch()::integer as epoch');
 const recoveryEpoch=generation?.epoch;
 if(!Number.isSafeInteger(recoveryEpoch)||recoveryEpoch<0||recoveryEpoch>9000)return deny('unavailable');
 const [project]=await tx.query<Row>("select version,data->'workingManifest' manifest from public.projects where workspace_id=$1 and id=$2 for update",[workspaceId,projectId]);
 const [env]=await tx.query<Row>('select version,connection_id,deployed_revision_id,active_deployment_id,class,data from public.environments where workspace_id=$1 and project_id=$2 and id=$3 for update',[workspaceId,projectId,environmentId]);
 if(!project||!env||!isObj(env.data))return deny('denied');const s=env.data;
 if(!isObj(s.policies)||s.policies.approvalRequired!==false||!['sandbox','staging'].includes(String(env.class)))return deny('approval_required');
 if(r?(env.active_deployment_id!==r.deployment_id||env.deployed_revision_id!==r.previous_revision_id||n(env.version)!==n(r.environment_version)+1||project.version!==r.project_version):env.active_deployment_id!==null)return deny(r?'review_changed':'environment_busy');
 const prev=env.deployed_revision_id;if(prev!==null&&!id(prev))return deny('review_changed');
 // Do not replace an untracked or foreign pre-beta workload. A predecessor must have been independently verified.
 if(prev!==null&&!(await tx.query("select 1 from zenith_execution.requests where workspace_id=$1 and project_id=$2 and environment_id=$3 and revision_id=$4 and state='verified' for share",[workspaceId,projectId,environmentId,prev])).length)return deny('review_changed');
 const mode:ExecutionMode=s.managementMode==='zenith_managed'?'customer-owned':s.managementMode==='fully_managed'?'zenith-managed':deny('target_unavailable');
 const sc={workspaceId,projectId,environmentId};const target=await storedEvidence.target(tx,sc,mode);
 if(!target||target.target.kind!==mode||!hash(target.digest)||target.target.workspaceId!==workspaceId||target.target.projectId!==projectId||target.target.environmentId!==environmentId||
 !id(target.target.region)||target.target.region!==s.region||!/^[0-9]{12}$/.test(target.target.accountId))return deny('target_unavailable');
 if(target.target.kind==='zenith-managed'){if(env.connection_id!==null||!await confirmedManagedChoice(tx,sc,s,{...target,target:target.target}))return deny('target_unavailable');}
 else if(!id(env.connection_id)||(s.target!==undefined&&(!isObj(s.target)||s.target.provider!=='aws'||s.target.region!==target.target.region)))return deny('target_unavailable');
 const targetDigest=digest({target:target.target,witness:target.digest}),region=target.target.region;
 const [policy]=await tx.query<Row>(`select * from zenith_execution.policies where workspace_id=$1 and project_id=$2 and environment_id=$3 and mode=$4 and enabled and valid_until>clock_timestamp() for share`,[workspaceId,projectId,environmentId,mode]);
 if(!policy||policy.target_digest!==targetDigest||!hash(policy.provider_policy_digest))return deny('policy_unavailable');
 const customerPolicy=mode==='customer-owned'?await readCustomerExecutionPolicy(tx,sc):null;
 const driver=mode==='customer-owned'?customerPolicy:await readManagedExecutionPolicy(tx,sc);
 if(!driver||driver.targetDigest!==targetDigest||driver.digest!==policy.provider_policy_digest||!hash(driver.digest))return deny('policy_unavailable');
 const ingress=await readServingEnrollment(tx,{...sc,mode,region,accountId:target.target.accountId,providerPolicyDigest:driver.digest,targetDigest});
 if(!ingress||!hash(ingress.digest))return deny('policy_unavailable');
 const intent=r?(r.intent==='rollback'?'rollback':r.intent==='deploy'?'deploy':deny('review_changed')):requestIntent(scope);
 const policyEvaluation=await canonicalReleasePolicy(tx,subject,scope,env.class as 'sandbox'|'staging',region);
 const restore=intent==='rollback'?await rollbackInputs(tx,subject,scope,env,mode,targetDigest,driver.digest,r,customerPolicy):null;
 const qualified=restore??await (async()=>{
 const manifest=project.manifest;if(!isObj(manifest)||!Array.isArray(manifest.services)||manifest.services.length!==1||!isObj(manifest.services[0]))return deny('source_unavailable');
 const service=manifest.services[0];if(!id(service.id)||service.kind!=='web'||!isObj(service.source)||service.source.type!=='git'||!sha(service.source.ref)||!hash(service.source.contextDigest)||
 typeof service.source.repo!=='string'||typeof service.source.dockerfile!=='string'||!service.source.dockerfile||(service.source.contextDir!==undefined&&typeof service.source.contextDir!=='string'))return deny('source_unavailable');
 const source=await readReviewedGithubSource(tx,{workspaceId,projectId,serviceId:service.id,source:{type:'git',repo:service.source.repo,ref:service.source.ref,contextDigest:service.source.contextDigest,dockerfile:service.source.dockerfile,contextDir:service.source.contextDir}});
 if(!source.ok||!hash(source.digest)||source.witness.commitSha!==service.source.ref)return deny('source_unavailable');
 const configScope={...sc,mode,region,accountId:target.target.accountId,serviceId:service.id,commitSha:source.witness.commitSha,sourceDigest:source.digest,manifest};
 const conf=await inspectExecutionConfiguration(tx,configScope);
 if(!conf.ok)return deny(conf.code);
 if(mode==='customer-owned'&&customerPolicy?.port!==conf.port)return deny('configuration_unavailable');
 // A configuration grant alone does not prove the qualified runtime can reach these endpoints. Deny before even a paid build.
 if(mode==='customer-owned'&&conf.externalCount===0&&customerPolicy?.egressSetDigest!==digest(['customer-runtime.egress.v1',[]]))return deny('egress_unavailable');
 if(conf.externalCount!==0){
  const qualifies=mode==='zenith-managed'?allowsManagedExecutionEgress:allowsCustomerExecutionEgress;
  if(!await qualifies(tx,configScope,conf.configDigest))return deny('egress_unavailable');
 }
 if(![conf.configDigest,conf.requirementsDigest,conf.secretSetDigest].every(hash))return deny('configuration_unavailable');
  return {manifest,serviceId:service.id,commitSha:source.witness.commitSha,sourceDigest:source.digest,configuration:conf};
 })();
 const {manifest,serviceId,commitSha,sourceDigest,configuration:conf}=qualified;
 if(restore&&mode==='customer-owned'&&customerPolicy?.port!==conf.port)return deny('configuration_unavailable');
 const manifestDigest=digest(manifest),expiry=Math.min(...[policy.valid_until,admission.valid_until,b[0].valid_until,b[1].valid_until,target.validUntil,driver.validUntil,ingress.validUntil,conf.validUntil].map(millis));
 const now=await dbNow(tx);
 if(!Number.isFinite(expiry)||expiry<=now)return deny('policy_unavailable');
 const policyDigest=digest({protocol:'explicit-policy-v1',policy,global:b[0],workspace:b[1],enrollment:admission,ingress:ingress.digest,role,canonical:policyEvaluation.stableDigest});
 const environmentVersion=r?n(r.environment_version):n(env.version),projectVersion=n(project.version),upper=n(policy.upper_cost_milli_usd);
 if(![environmentVersion,projectVersion,upper].every(v=>Number.isSafeInteger(v)&&v>0))return deny('unavailable');
 // UI consent expires independently from the execution window. Retained requests revalidate their frozen consent, never invent a fresh approval.
 const reviewUntil=r?millis(r.review_until):Math.min(expiry,(Math.floor(now/600000)+1)*600000);
 if(!Number.isFinite(reviewUntil)||reviewUntil>expiry||(!r&&reviewUntil<=now))return deny('review_changed');
 const reviewDigest=digest({...(recoveryEpoch>0?{recoveryEpoch}:{}),reviewUntil,format:'zenith.explicit.execution.review.v1',...sc,actorId,mode,previousRevisionId:prev,manifestDigest,projectVersion,environmentVersion,
 sourceDigest,targetDigest,restore:restore?{...restore.lineage,artifact:restore.artifactDigest}:null,requirements:conf.requirementsDigest,config:conf.configDigest,secrets:conf.secretSetDigest,policyDigest,provider:driver.digest,upper,expiry});
 if(r&&(reviewDigest!==r.review_digest||r.service_id!==serviceId||r.commit_sha!==commitSha||r.manifest_digest!==manifestDigest||r.valid_until===undefined||millis(r.valid_until)!==expiry))return deny('review_changed');
 return {recoveryEpoch,scope:sc,actorId,mode,region,serviceId,commitSha,sourceDigest,targetDigest,manifestDigest,restore,policyEvaluation,policyDigest,
 providerPolicyDigest:driver.digest,configuration:conf,reviewDigest,reviewUntil,expiry,upper,previousRevisionId:prev,environmentVersion,projectVersion,policy};
}
export type Captured=Awaited<ReturnType<typeof capture>>;
