import {customerValidationInput,customerValidationIsolationDigest} from '@/lib/beta/customer-execution/validation';
import {validateInIsolatedProcess} from '@/lib/beta/isolated-artifact/validator-core';
import {isolatedFixtureImage} from '../managed-phase-c.fixture';
import {customerWorkflowRef,customerStageAudience} from '@/lib/beta/customer-execution/workflow-ref';
import {retainedCustomerEvidence} from '@/lib/beta/customer-execution/retained';
import {describe,it,expect} from 'vitest';
import {digest} from '@/lib/controlplane/digest';
import {validateCustomerObservation,customerJobId,customerClaimDigest,customerTaskArn} from '@/lib/beta/customer-execution/evidence';
import {customerObservers} from '@/lib/beta/customer-execution/attestation';
import {purposePolicy,exactCaller} from '@/lib/beta/customer-execution/session';
import {taskMatches,serviceMatches,type Runtime} from '@/lib/beta/customer-execution/native';
import type {CustomerExecutionPolicy as Policy} from '@/lib/beta/customer-execution/policy';
import {createCustomerStageAdapterForWorker} from '@/lib/beta/customer-execution/adapter';
import type {StageClaim} from '@/lib/beta/execution-protocol/contracts';
import type {StagedGithubSourceWitness as Source} from '@/lib/sources/github/release-source-witness';
import type {Sql} from '@/lib/controlplane/types';
import type {TaskDefinition,Service} from '@aws-sdk/client-ecs';
import {syntheticCustomerExecutionProfile} from '../../_support/customer-execution-fixtures';
import {signedCustomerSynthetic} from './provider.fixture';
const fixtureImage=isolatedFixtureImage(),h='a'.repeat(64),img=fixtureImage.imageDigest,scope={workspaceId:'work',projectId:'proj',environmentId:'env'},t=Date.now(),ds=(n:number)=>new Date(t+n).toISOString();
const src:Source={format:'zenith.staged-github-source.v1',workspaceId:'work',projectId:'proj',serviceId:'svc',bindingId:'grant',bindingVersion:1,sourceVersion:1,repositoryId:12,repository:'acme/portfolio',appId:'a',installationId:13,branch:'stable',root:'portfolio',commitSha:'a'.repeat(40),dockerfile:'portfolio/Dockerfile',contextDir:'portfolio',contextDigest:h};
const syn=syntheticCustomerExecutionProfile('333333333333','ap-south-1','cb'),p={...syn,generation:1,targetDigest:h,mode:'oidc_web_identity',validUntil:ds(300000),digest:digest(syn),scope,repositoryArn:'arn:aws:ecr:ap-south-1:333333333333:repository/zenith/fixture',repositoryUri:'333333333333.dkr.ecr.ap-south-1.amazonaws.com/zenith/fixture',clusterArn:'arn:aws:ecs:ap-south-1:333333333333:cluster/fixture',serviceArn:'arn:aws:ecs:ap-south-1:333333333333:service/fixture/web',familyArn:'arn:aws:ecs:ap-south-1:333333333333:task-definition/fixture'} as unknown as Policy;
const c:StageClaim={...scope,operationId:'op-1',deploymentId:'dep',revisionId:'rev',previousRevisionId:null,mode:'customer-owned',stage:'build',generation:1,claimId:'256033a7-cc23-4505-b302-b69ff9eca684',operationFence:5,reviewDigest:h,sourceDigest:digest(src),targetDigest:h,requirementsDigest:h,configDigest:h,secretSetDigest:h,policyDigest:h,providerPolicyDigest:p.digest,artifactDigest:null,validUntil:ds(180000)};
const vs={jobId:customerJobId(c,p),layoutDigest:fixtureImage.layoutDigest,byteLength:fixtureImage.bytes.length,spoolVersion:'fixture-spool',runtimeBase:'scratch'};
const validated=await validateInIsolatedProcess(customerValidationInput(c,p,vs)!,(async function*(){yield fixtureImage.bytes;})(),async()=>{});
const m={type:'isolated-oci',runtimeBase:vs.runtimeBase,spoolVersion:vs.spoolVersion,validatorIsolation:customerValidationIsolationDigest,validation:validated,measuredProfile:digest(p.isolation),instanceId:'i-0123456789abcdef0',startedAt:ds(-30),destroyedAt:ds(-20),guestCredentials:'none',egress:'mirror-only',claimDigest:customerClaimDigest(c),observedAt:ds(-10),validUntil:c.validUntil,archiveDigest:h,sourceVersion:'pinned-object-v1',repositoryId:'12',grantId:'grant',grantVersion:1,commitSha:src.commitSha,root:src.root,dockerfile:src.dockerfile,contextDigest:h,builderIdentity:p.isolatedBuilder.roleId,policyDigest:p.builderPolicyDigest,jobId:customerJobId(c,p),destructionId:'b'.repeat(64),layoutDigest:vs.layoutDigest,byteLength:vs.byteLength,imageDigest:img,platform:'linux/amd64'};
const make=(body:Record<string,unknown>=m)=>signedCustomerSynthetic(body,['source','isolation','destruction','validator']);
const run=(cl=c,po=p,so=src,e:unknown=make(),now=t)=>validateCustomerObservation(cl,po,so,e,null,now,t-100);
describe('customer execution evidence',()=>{
 it('requires valid separate independent host, source and monitor proofs, no write-token or hash alone',()=>{expect(run()?.body.imageDigest).toBe(img);expect(run(c,p,src,{body:m,signatures:[]})).toBeNull();const v=make();v.signatures[0].signature=v.signatures[1].signature;expect(run(c,p,src,v)).toBeNull();expect(customerObservers.safeParse({...p.observers,runtime:p.observers.source}).success).toBe(false);});
 it.each(['workspaceId','projectId','environmentId','deploymentId','revisionId','operationId','claimId','providerPolicyDigest','reviewDigest','configDigest','secretSetDigest'] as const)('does not move signed evidence across %s',key=>expect(run({...c,[key]:c[key]+'2'})).toBeNull());
 it.each([{validatorIsolation:'0'.repeat(64)},{spoolVersion:'other'},{runtimeBase:'sha256:'+'9'.repeat(64)},{validation:{...validated,validatorImage:'sha256:'+'8'.repeat(64)}},{root:'apps/other'},{measuredProfile:'c'.repeat(64)},{guestCredentials:'available'},{egress:'unrestricted'},{sourceVersion:'latest'},{grantVersion:2},{builderIdentity:p.bootstrapBuilder.roleId},{jobId:'c'.repeat(64)},{platform:'linux/arm64'},{imageDigest:'latest'},{validUntil:ds(300001)},{observedAt:ds(-150)}])('refuses an attested but unapproved property %j',x=>expect(run(c,p,src,make({...m,...x}))).toBeNull());
 it('refuses changed staged witness, expiry and the wrong execution mode',()=>{expect(run(c,p,{...src,branch:'other'})).toBeNull();expect(run(c,p,src,make(),Date.parse(c.validUntil))).toBeNull();expect(run({...c,mode:'zenith-managed'})).toBeNull();});
 it('publish needs the exact previous build, image identity, immutable repo, tag and independent registry observer',()=>{
  const b=run()!,pc={...c,stage:'publish' as const,generation:2,claimId:'5e9a29c9-51d9-480d-8618-da8684efd72a'},s={type:'ecr-published',claimDigest:customerClaimDigest(pc),observedAt:m.observedAt,validUntil:m.validUntil,previousReceipt:b.receipt,jobId:m.jobId,layoutDigest:m.layoutDigest,imageDigest:img,repositoryArn:p.repositoryArn,repositoryUri:p.repositoryUri,publicationId:digest(['customer-ecr.v1',m.jobId,p.repositoryArn,img]),tag:'z-'+m.jobId};
  const f=(x:typeof s,prior:typeof b|null)=>validateCustomerObservation(pc,p,src,signedCustomerSynthetic(x,['registry']),prior,t,t-100);
  expect(f(s,b)?.body.type).toBe('ecr-published');expect(f(s,null)).toBeNull();expect(f({...s,repositoryUri:p.repositoryUri+'3'},b)).toBeNull();expect(f({...s,tag:'latest'},b)).toBeNull();
 });
 it('can only assume an exact role unique identity, not same-name recreated or another session',()=>{const role=p.observe;const name='z-run',who={Account:p.accountId,UserId:role.roleId+':'+name,Arn:'arn:aws:sts::'+p.accountId+':assumed-role/FixtureObserver/'+name};expect(exactCaller(role,name,p.accountId,who)).toBe(true);expect(exactCaller(role,name,p.accountId,{...who,UserId:p.deploy.roleId+':'+name})).toBe(false);expect(exactCaller(role,'z-old',p.accountId,who)).toBe(false);});
 it('no wildcard/long-lived identity fallback, no issuer-wide DescribeTaskDefinition',()=>{expect(purposePolicy(p,'definition-read',p.familyArn+':1')).toBeNull();const r=purposePolicy(p,'rollout',p.familyArn+':3')!;
 expect(r.Statement[0].Resource).toBe(p.serviceArn);expect(JSON.stringify(r)).not.toContain('*');expect(JSON.stringify(r)).toContain(p.familyArn+':3');expect(purposePolicy(p,'rollout','arn:aws:ecs:us-east-1:000000000001:task-definition/other:1')).toBeNull();
 expect(customerTaskArn(p,p.familyArn+':LATEST')).toBe(false);expect(createCustomerStageAdapterForWorker({} as Sql,'worker')).toBeNull();});
});
const arn=p.familyArn+':2',r={port:p.port,healthPath:'/healthz',validUntil:c.validUntil,secrets:[{key:'POSTGRES_URL',targetArn:'arn:aws:secretsmanager:ap-south-1:333333333333:secret:fixture-AB12cd',targetVersion:'qualified-version'}],variables:[{key:'MODE',value:'test'}],egress:[]} as Runtime;
const td:TaskDefinition={taskDefinitionArn:arn,family:p.taskFamily,status:'ACTIVE',networkMode:'awsvpc',cpu:'256',memory:'512',taskRoleArn:p.task.arn,executionRoleArn:p.taskExecution.arn,requiresCompatibilities:['FARGATE'],runtimePlatform:{operatingSystemFamily:'LINUX',cpuArchitecture:'X86_64'},containerDefinitions:[{name:'web',image:p.repositoryUri+'@'+img,essential:true,user:'10001',readonlyRootFilesystem:true,linuxParameters:{capabilities:{drop:['ALL']}},portMappings:[{containerPort:p.port,protocol:'tcp'}],environment:[{name:'MODE',value:'test'}],secrets:[{name:'POSTGRES_URL',valueFrom:r.secrets[0].targetArn+':::'+r.secrets[0].targetVersion}]}]};
describe('compares the real AWS read model, never guesses the first container',()=>{
 it('matches only exact immutable task, policy, pinned secret version and unprivileged control',()=>{
  expect(taskMatches(td,p,img,arn,r)).toBe(true);for(const t of [{...td,containerDefinitions:[...td.containerDefinitions!,{name:'unknown'}]},{...td,executionRoleArn:p.bootstrapBuilder.arn},
   {...td,networkMode:'host' as const},{...td,containerDefinitions:[{...td.containerDefinitions![0],privileged:true}]},{...td,containerDefinitions:[{...td.containerDefinitions![0],secrets:[{name:'POSTGRES_URL',valueFrom:r.secrets[0].targetArn}]}]},{...td,containerDefinitions:[{...td.containerDefinitions![0],image:p.repositoryUri+':latest'}]}])expect(taskMatches(t,p,img,arn,r)).toBe(false);
 });
 it('refuses changed target, public subnet or extra uncontrolled load balancer',()=>{
  const v:Service={taskDefinition:arn,deployments:[{status:'PRIMARY',id:'ecs-svc/123',taskDefinition:arn}],status:'ACTIVE',serviceArn:p.serviceArn,serviceName:p.service,clusterArn:p.clusterArn,launchType:'FARGATE',schedulingStrategy:'REPLICA',deploymentController:{type:'ECS'},desiredCount:1,platformVersion:'1.4.0',deploymentConfiguration:{maximumPercent:200,minimumHealthyPercent:100,deploymentCircuitBreaker:{enable:true,rollback:true}},networkConfiguration:{awsvpcConfiguration:{assignPublicIp:'DISABLED',subnets:p.subnets,securityGroups:[p.securityGroup]}},loadBalancers:[{targetGroupArn:p.targetGroupArn,containerName:p.containerName,containerPort:p.port}]};
  expect(serviceMatches(v,p)).toBe(true);expect(serviceMatches({...v,enableExecuteCommand:true},p)).toBe(false);expect(serviceMatches({...v,loadBalancers:[...v.loadBalancers!,{}]},p)).toBe(false);expect(serviceMatches({...v,networkConfiguration:{awsvpcConfiguration:{assignPublicIp:'ENABLED',subnets:p.subnets,securityGroups:[p.securityGroup]}}},p)).toBe(false);
 });
});

describe('retained BYOC image requires original independently signed provider receipts, scoped to a new rollback',()=>{
 it('uses historical job/tag at original observation time, never the new rollback id or a caller-supplied image',()=>{
  const b=run()!,pc={...c,stage:'publish' as const,generation:2,claimId:'5e9a29c9-51d9-480d-8618-da8684efd72a'},published=signedCustomerSynthetic({type:'ecr-published',claimDigest:customerClaimDigest(pc),observedAt:m.observedAt,validUntil:m.validUntil,previousReceipt:b.receipt,jobId:m.jobId,layoutDigest:m.layoutDigest,imageDigest:img,repositoryArn:p.repositoryArn,repositoryUri:p.repositoryUri,publicationId:digest(['customer-ecr.v1',m.jobId,p.repositoryArn,img]),tag:'z-'+m.jobId},['registry']);
  const row=(x:typeof c,ev:ReturnType<typeof make>)=>({stage:x.stage as 'build'|'publish',immutable_claim:x,evidence:ev,receipt_digest:digest(['customer-observation.v1',ev]),request_digest:customerClaimDigest(x),created_at:new Date(t-100),recorded_at:new Date(t),lease_until:new Date(x.validUntil),generation:x.generation,claim_id:x.claimId,deployment_id:x.deploymentId,review_digest:x.reviewDigest,policy_digest:x.policyDigest,previous_revision_id:x.previousRevisionId});
  const rows=[row(c,make()),row(pc,published)],rb={...c,stage:'provision' as const,revisionId:'rev-new',operationId:'op-rollback',deploymentId:'new-attempt',artifactDigest:img,previousRevisionId:'rev-now',rollback:{currentDeploymentId:'attempt-now',currentRevisionId:'rev-now',priorRevisionId:c.revisionId,previousOperationId:c.operationId,retainedReceiptDigest:'b'.repeat(64)}};
  const ctx={policy:p,source:src,createdAt:t+245000,now:t+250000}; // old stage was valid then, no longer a grant
  expect(retainedCustomerEvidence(rb,ctx,rows)?.original.operationId).toBe(c.operationId);
  for(const choice of [{...rb,rollback:undefined},{...rb,artifactDigest:'sha256:'+'1'.repeat(64)},{...rb,operationId:c.operationId},{...rb,rollback:{...rb.rollback,previousOperationId:'other'}},{...rb,configDigest:'9'.repeat(64)},{...rb,targetDigest:'9'.repeat(64)}])expect(retainedCustomerEvidence(choice,ctx,rows)).toBeNull();
  for(const corrupt of [[rows[0]],rows.toReversed(),[rows[0],{...rows[1],immutable_claim:null}],[rows[0],{...rows[1],claim_id:c.claimId}],[{...rows[0],recorded_at:new Date(t+200000)},rows[1]],[rows[0],{...rows[1],receipt_digest:'3'.repeat(64)}]])expect(retainedCustomerEvidence(rb,ctx,corrupt)).toBeNull();
 });
});

it('only accepts an enrolled CloudWatch group and exact bounded stream configuration; no account-wide create or destination override',()=>{
 const runtimeLogs={group:'/zenith/customer/team/env',streamPrefix:'web'},pr={...p,runtimeLogs},options={'awslogs-region':p.region,'awslogs-group':runtimeLogs.group,'awslogs-stream-prefix':runtimeLogs.streamPrefix,mode:'non-blocking','max-buffer-size':'1m'};
 const cfg=(o:Record<string,string>)=>({...td,containerDefinitions:[{...td.containerDefinitions![0],logConfiguration:{logDriver:'awslogs' as const,options:o}}]});
 expect(taskMatches(cfg(options),p,img,arn,r)).toBe(false);expect(taskMatches(td,pr,img,arn,r)).toBe(false);expect(taskMatches(cfg(options),pr,img,arn,r)).toBe(true);
 for(const opt of [{'awslogs-create-group':'true'},{'awslogs-group':'/other'},{'awslogs-stream-prefix':'elsewhere'}])expect(taskMatches(cfg({...options,...opt} as Record<string,string>),pr,img,arn,r)).toBe(false);
});

it('matches the exact six original Temporal argument fields; stage grant/fence remain distinct authorities',()=>{
 const trigger={...scope,operationId:c.operationId,deploymentId:c.deploymentId,revisionId:c.revisionId};
 expect(customerWorkflowRef(c)).toEqual(trigger);expect(digest(customerWorkflowRef(c))).toBe(digest(trigger));expect(digest(c)).not.toBe(digest(trigger));
 expect(digest(customerWorkflowRef({...c,environmentId:'other'}))).not.toBe(digest(trigger));
});

it('binds each retained broker grant to read versus write, operation fence and exact stage; a matching audience prefix is not enough',()=>{
 const read=customerStageAudience(c,false),write=customerStageAudience(c,true);
 expect(read.capability).toBe('infrastructure.observe');expect(write.capability).toBe('deployment.deploy');expect(read.audience).not.toBe(write.audience);
 expect(write.audience).not.toBe(customerStageAudience({...c,operationFence:c.operationFence+1},true).audience);
 expect(write.audience).not.toBe(customerStageAudience({...c,stage:'publish'},true).audience);
});
