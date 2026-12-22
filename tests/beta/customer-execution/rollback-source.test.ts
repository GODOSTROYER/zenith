/** Source-specific regression for the real customer's historic-source reader. SQL row fixtures
 * model independently stored A (published), B (current draft) and one explicit fresh rollback.
 * The full PostgreSQL/Temporal joined test separately exercises these actual SQL joins. */
import {describe,expect,it} from 'vitest';
import {digest} from '@/lib/controlplane/digest';
import type {Sql} from '@/lib/controlplane/types';
import type {StageClaim} from '@/lib/beta/execution-protocol/contracts';
import type {ExecutionRequirements} from '@/lib/sources/github/execution-requirements';
import {readCustomerStageSource} from '@/lib/beta/customer-execution/evidence';

const req:ExecutionRequirements={format:'zenith.github.runtime-requirements.v1',state:'complete',port:8080,healthPath:'/healthz',variables:[],dependencies:[]};
const g={bindingId:'grant-A',bindingVersion:3,sourceVersion:4,repositoryId:125,appId:'fixtureApp',installationId:26,repository:'acme/portfolio',branch:'main',root:'',contextDir:''};
const sc={workspaceId:'WORK',projectId:'PROJ',environmentId:'ENV'},A='a'.repeat(40),B='b'.repeat(40),secretSetDigest=digest('empty-secret-config'),configDigest=digest('config-A');
const src={type:'git',repo:'https://github.com/acme/portfolio',ref:A,dockerfile:'Dockerfile',contextDir:'',contextDigest:digest('A context')};
const witness={format:'zenith.staged-github-source.v1',workspaceId:sc.workspaceId,projectId:sc.projectId,serviceId:'web',...g,commitSha:A,dockerfile:src.dockerfile,contextDigest:src.contextDigest,requirements:req};
const next={...witness,commitSha:B,contextDigest:digest('B context')};
const manifest={version:1,services:[{id:'web',source:src,kind:'web',name:'portfolio',port:8080,healthPath:'/healthz',env:[]}],resources:[],routes:[],bindings:[]};
const cap={v:1,source:g,requirements:req,runtime:{port:8080,healthPath:'/healthz',variables:[],secrets:[],egress:[]},requirementsDigest:digest(req),manifestDigest:digest(manifest),secretSetDigest,configDigest};
const p={accountId:'333333333333',region:'ap-south-1' as const,digest:digest('profile-v3'),targetDigest:digest('customer-target')};
const c:StageClaim={...sc,operationId:'restore-operation',revisionId:'restore-revision',deploymentId:'restore-deployment',mode:'customer-owned',stage:'provision',generation:3,claimId:'256033a7-cc23-4505-b302-b69ff9eca684',operationFence:8,sourceDigest:digest(witness),targetDigest:p.targetDigest,requirementsDigest:digest(req),configDigest,secretSetDigest,policyDigest:digest('policy'),providerPolicyDigest:p.digest,reviewDigest:digest('review'),artifactDigest:'sha256:'+digest('oci-A'),previousRevisionId:'revision-B',validUntil:new Date(Date.now()+60000).toISOString(),
 rollback:{currentDeploymentId:'deploy-B',currentRevisionId:'revision-B',previousOperationId:'operation-A',priorRevisionId:'revision-A',retainedReceiptDigest:digest('restore approval')}};
const exact=(values:readonly unknown[],want:readonly unknown[])=>JSON.stringify(values)===JSON.stringify(want);
function fixture(flag='' as string){
 const calls:string[]=[];
 const query=async(sql:string,v:readonly unknown[]=[])=>{
 if(sql.includes('r.rollback_from_deployment_id')){calls.push('new intent');return exact(v,[sc.workspaceId,sc.projectId,sc.environmentId,c.operationId,c.deploymentId,c.revisionId,'deploy-B','revision-B','operation-A','revision-A',c.rollback!.retainedReceiptDigest,c.artifactDigest,c.sourceDigest,p.digest,p.targetDigest,configDigest,secretSetDigest,digest(req),p.region])?
 [{service_id:'web',commit_sha:A,manifest:flag==='tampered manifest'?{...manifest,version:12}:manifest,manifest_digest:cap.manifestDigest}]:[];}
 if(sql.includes('zenith_execution.restore_capsules')){calls.push('original publication');return flag!=='missing capsule'&&exact(v,[sc.workspaceId,sc.projectId,sc.environmentId,'operation-A','revision-A','web',A,c.sourceDigest,'customer-owned',p.region])?
 [{capsule:cap,capsule_digest:digest(cap),manifest,manifest_digest:cap.manifestDigest,requirements_digest:cap.requirementsDigest,secret_set_digest:cap.secretSetDigest,config_digest:cap.configDigest,serving_account:flag==='foreign custody'?'999999999999':p.accountId,serving_region:p.region,serving_mode:'customer-owned'}]:[];}
 if(sql.includes('platform.github_project_sources')){calls.push('current grant');return flag!=='detached grant'&&exact(v,[sc.workspaceId,sc.projectId,g.bindingId,g.bindingVersion,g.sourceVersion,g.repositoryId,g.appId,g.installationId,g.repository,g.branch,g.root,g.contextDir])?[{}]:[];}
 if(sql.includes('github_staged_source_witnesses')){calls.push('current draft');return [{witness:next}];}
 throw Error('Unexpected fixture SQL');
 };
 const db:Sql={query:async<T>(s:string,v?:readonly unknown[])=>(await query(s,v)) as unknown as T[],tx:async<T>(fn:(t:Sql)=>Promise<T>)=>fn(db)};
 return {calls,db};
}
describe('BYOC rollback after a legitimate source refresh',()=>{
 it('uses approved original A and presently connected grant, without reading B or forging A from a digest',async()=>{const {db,calls}=fixture();expect(await readCustomerStageSource(db,c,p)).toEqual(witness);expect(calls).toEqual(['new intent','original publication','current grant']);});
 it.each(['missing capsule','detached grant','tampered manifest','foreign custody'])('refuses %s and never falls back to the current B witness',async f=>{const {db,calls}=fixture(f);expect(await readCustomerStageSource(db,c,p)).toBeNull();expect(calls).not.toContain('current draft');});
 it('a mismatched prior operation or reviewed source cannot authorize restoration',async()=>{for(const v of [{...c,rollback:{...c.rollback!,previousOperationId:'other-op'}},{...c,sourceDigest:digest(next)},{...c,workspaceId:'other'}]){const {db,calls}=fixture();expect(await readCustomerStageSource(db,v,p)).toBeNull();expect(calls).toEqual(['new intent']);}});
 it('never opens a historic source for ordinary deploy or for build/publish of a rollback',async()=>{for(const stage of ['build','publish'] as const){const {db,calls}=fixture();expect(await readCustomerStageSource(db,{...c,stage},p)).toBeNull();expect(calls).toEqual([]);}
 const {db,calls}=fixture();expect(await readCustomerStageSource(db,{...c,rollback:undefined,sourceDigest:digest(next)},p)).toEqual(next);expect(calls).toEqual(['current draft']);});
});
