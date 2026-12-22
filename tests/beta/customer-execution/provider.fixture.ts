/** In-process providers only. This module creates no network clients, strategies or provider credentials. */
import {sign} from 'node:crypto';
import {DescribeRepositoriesCommand,BatchGetImageCommand} from '@aws-sdk/client-ecr';
import {DescribeServicesCommand,UpdateServiceCommand,type Service,type TaskDefinition} from '@aws-sdk/client-ecs';
import {digest,sha256Hex} from '@/lib/controlplane/digest';
import {OCI_MANIFEST} from '@/lib/beta/isolated-artifact/contracts';
import {isolatedFixtureImage} from '../managed-phase-c.fixture';
import {syntheticCustomerObservers} from '../../_support/customer-execution-fixtures';
import {customerValidationInput,customerValidationIsolationDigest} from '@/lib/beta/customer-execution/validation';
import {validateInIsolatedProcess} from '@/lib/beta/isolated-artifact/validator-core';
import {signedObservationBytes,type ObserverRole} from '@/lib/beta/customer-execution/attestation';
import {customerClaimDigest,customerJobId,type CustomerRunContext as Ctx} from '@/lib/beta/customer-execution/evidence';
import {requiredTags,sourceObjectKey,type CustomerTestPorts} from '@/lib/beta/customer-execution/adapter';
import type {NativeWire,Query} from '@/lib/beta/customer-execution/native';
import type {StageClaim} from '@/lib/beta/execution-protocol/contracts';
export function signedCustomerSynthetic(body:Record<string,unknown>,roles:ObserverRole[]){
 if(process.env.NODE_ENV!=='test')throw Error('Local fixtures only');return {body,signatures:roles.map(role=>({role,signature:sign(null,signedObservationBytes(role,body),syntheticCustomerObservers()[role].privateKey).toString('base64')}))};
}
type FixtureImage=ReturnType<typeof isolatedFixtureImage>;
type FixtureMaterial={image:FixtureImage;archive:Uint8Array};
type ProviderArchive={account:string;repo:string;images:Map<string,string>;definitions:Map<string,Record<string,unknown>>;revokedLayers:Set<string>};
type Submitted={previousReceipt?:string|null;planDigest?:string;runtime?:{publicVariables:{key:string;value:string}[];secrets:{key:string;targetArn:string;targetVersion:string}[]}};
export function customerPhaseCTransport(options:{image?:ReturnType<typeof isolatedFixtureImage>;sourceArchive?:Uint8Array;forceUnknown?:string}={}){
 if(process.env.NODE_ENV!=='test')throw Error('Local fixtures only');
 const defaultImage=options.image??isolatedFixtureImage(),defaultArchive=options.sourceArchive??Buffer.from('synthetic archive for an inert customer-owned portfolio'),logs=Buffer.from('Prepared fixture portfolio\nSynthetic build complete\n');
 const requests=new Map<string,Submitted>(),reads:string[]=[],effects:string[]=[],snap=new Map<string,{planDigest?:string;task:TaskDefinition;arn:string;img:string;}>(),receipts=new Map<string,string>();
 const seals=new Map<string,ReturnType<typeof signedCustomerSynthetic>>();
 type Live={task:string;deployment:string;owner:string};
 const store=new Map<string,Live>(),before=new Map<string,Live>(),seq=new Map<string,number>(),taskNumbers=new Map<string,number>();
 const materials=new Map<string,FixtureMaterial>(),registries=new Map<string,ProviderArchive>(),tags=new Map<string,string>();
 const archiveKey=(a:string,r:string,n:string)=>JSON.stringify([a,r,n]);
 const archiveFor=(account:string,region:string,repo:string)=>registries.get(archiveKey(account,region,repo))??null;
 const trackSource=(key:string,v:FixtureMaterial)=>{
  if(!/^[0-9a-f]{64}$/.test(key)||sha256Hex(v.image.bytes)!==v.image.layoutDigest.slice(7)||'sha256:'+sha256Hex(v.image.manifest)!==v.image.imageDigest||!v.archive.length)throw Error('Invalid immutable fixture source');
  const prior=materials.get(key);if(prior&&(prior.image.layoutDigest!==v.image.layoutDigest||sha256Hex(prior.archive)!==sha256Hex(v.archive)))throw Error('Fixture source cannot be rebound');
  if(!prior)materials.set(key,{image:{...v.image,bytes:Buffer.from(v.image.bytes)},archive:Buffer.from(v.archive)});
 };
 const sourceFor=(c:StageClaim)=>{
  // Compat: a caller without a registry gets one explicitly modeled source; never substitute release A for a later digest.
  if(materials.size===0&&!c.rollback)trackSource(c.sourceDigest,{image:defaultImage,archive:defaultArchive});
  const m=materials.get(c.sourceDigest);if(!m)throw Error('Missing independently registered fixture source');return m;
 };
 const k=(c:StageClaim,s:string)=>c.operationId+'/'+s;
 const meta=(c:StageClaim)=>({claimDigest:customerClaimDigest(c),observedAt:new Date().toISOString(),validUntil:c.validUntil});
 const registerTask=(c:StageClaim,x:Ctx,imageDigest:string)=>{const p=x.policy,reg=requests.get(k(c,'provision')),r=reg?.runtime;if(!r)return null;
  const ordinal=taskNumbers.get(c.operationId);if(!ordinal)return null;const arn=p.familyArn+':'+ordinal,t:TaskDefinition={taskDefinitionArn:arn,family:p.taskFamily,status:'ACTIVE',cpu:String(p.cpu),memory:String(p.memory),taskRoleArn:p.task.arn,executionRoleArn:p.taskExecution.arn,networkMode:'awsvpc',requiresCompatibilities:['FARGATE'],
  runtimePlatform:{cpuArchitecture:'X86_64',operatingSystemFamily:'LINUX'},containerDefinitions:[{name:p.containerName,image:p.repositoryUri+'@'+imageDigest,essential:true,user:'10001:10001',readonlyRootFilesystem:true,linuxParameters:{capabilities:{drop:['ALL']}},
  portMappings:[{containerPort:p.port,hostPort:p.port,protocol:'tcp'}],environment:r.publicVariables.map(v=>({name:v.key,value:v.value})),secrets:r.secrets.map(v=>({name:v.key,valueFrom:v.targetArn+':::'+v.targetVersion}))}]};
  return {planDigest:reg?.planDigest,task:t,arn,img:imageDigest};};
 const wire=async(c:StageClaim,x:Ctx)=>{const {image:img,archive}=sourceFor(c),p=x.policy,s=x.source,j=customerJobId(c,p),m=meta(c),reg=requests.get(k(c,c.stage));
 if(options.forceUnknown===c.stage)return {state:'waiting'};const saved=seals.get(k(c,c.stage));if(saved)return saved;
 let v:ReturnType<typeof signedCustomerSynthetic>|null=null;
 if(c.stage==='build'&&reg){const seal={jobId:j,layoutDigest:img.layoutDigest,byteLength:img.bytes.length,spoolVersion:'fixture-spool-v1',runtimeBase:'scratch'};
 const input=customerValidationInput(c,p,seal);if(!input)return {state:'pending'};
 // The test DOUBLE invokes the real parser on inert local input. This never attests a live host.
 const validation=await validateInIsolatedProcess(input,(async function*(){yield img.bytes;})(),async()=>{});
 v=signedCustomerSynthetic({...m,type:'isolated-oci',runtimeBase:seal.runtimeBase,spoolVersion:seal.spoolVersion,validatorIsolation:customerValidationIsolationDigest,validation,measuredProfile:digest(p.isolation),instanceId:'i-0123456789abcdef0',startedAt:new Date(x.createdAt).toISOString(),destroyedAt:m.observedAt,guestCredentials:'none',egress:'mirror-only',sourceVersion:'object-v1',archiveDigest:sha256Hex(archive),repositoryId:String(s.repositoryId),grantId:s.bindingId,grantVersion:s.bindingVersion,commitSha:s.commitSha,root:s.root,dockerfile:s.dockerfile,contextDigest:s.contextDigest,builderIdentity:p.isolatedBuilder.roleId,policyDigest:p.builderPolicyDigest,jobId:j,destructionId:digest(['terminated',j]),layoutDigest:img.layoutDigest,byteLength:img.bytes.length,imageDigest:img.imageDigest,platform:'linux/amd64',logSeal:{objectDigest:sha256Hex(logs),byteLength:logs.length}},['source','isolation','destruction','validator']);}
 if(c.stage==='publish'&&reg)v=signedCustomerSynthetic({...m,type:'ecr-published',previousReceipt:reg.previousReceipt,jobId:j,layoutDigest:img.layoutDigest,imageDigest:img.imageDigest,repositoryArn:p.repositoryArn,repositoryUri:p.repositoryUri,publicationId:digest(['customer-ecr.v1',j,p.repositoryArn,img.imageDigest]),tag:'z-'+j},['registry']);
 const t=snap.get(c.operationId);
 if(c.stage==='provision'&&reg&&t)v=signedCustomerSynthetic({...m,type:'task-registered',previousReceipt:reg.previousReceipt,taskDefinitionArn:t.arn,imageDigest:t.img,planDigest:t.planDigest},['runtime']);
 const serv=store.get(p.serviceArn);
 if(c.stage==='rollout'&&serv?.task===t?.arn&&serv&&t)v=signedCustomerSynthetic({...m,type:'rollout-observed',previousReceipt:receipts.get(k(c,'provision')),taskDefinitionArn:t.arn,imageDigest:t.img,planDigest:t.planDigest,
 primaryDeploymentId:serv.deployment,clusterArn:p.clusterArn,serviceArn:p.serviceArn,targetGroupArn:p.targetGroupArn,containerName:p.containerName,port:p.port},['runtime']);
 if(v){seals.set(k(c,c.stage),v);receipts.set(k(c,c.stage),digest(['customer-observation.v1',v]));return v;}return {state:'pending'};};
 const ports:CustomerTestPorts={
 host:(c,x)=>({observe:async()=>{reads.push(k(c,'observe'));return wire(c,x);},start:async(_,v)=>{effects.push(k(c,'host.'+c.stage));if(requests.has(k(c,c.stage)))throw Error('duplicate fake effect');requests.set(k(c,c.stage),structuredClone(v as Submitted));
 if(c.stage==='publish'){
  const p=x.policy,key=archiveKey(p.accountId,p.region,p.repositoryName),img=sourceFor(c).image,tag=p.repositoryArn+'/z-'+customerJobId(c,p);
  const build=seals.get(k(c,'build'));if(!build||build.body.imageDigest!==img.imageDigest||build.body.layoutDigest!==img.layoutDigest||tags.has(tag))throw Error('No distinct signed build to publish');
  const ar=registries.get(key)??{account:p.accountId,repo:p.repositoryName,images:new Map<string,string>(),definitions:new Map<string,Record<string,unknown>>(),revokedLayers:new Set<string>()};
  const old=ar.images.get(img.imageDigest);if(old!==undefined&&old!==img.manifest)throw Error('Immutable manifest conflict');
  ar.images.set(img.imageDigest,img.manifest);registries.set(key,ar);tags.set(tag,img.imageDigest);
 }
 if(c.stage==='provision'){const p=x.policy,ordinal=(seq.get(p.serviceArn)??1)+1;seq.set(p.serviceArn,ordinal);taskNumbers.set(c.operationId,ordinal);
  const ar=archiveFor(p.accountId,p.region,p.repositoryName),digestValue=c.artifactDigest,receipt=requests.get(k(c,'provision'))?.previousReceipt;
  // Resolve the actual recorded original receipt, not a job derived from this request or the
  // immediately selected rollback. There are no synthetic build/publish rows for restored R.
  const matches=[...seals].filter(([key,v])=>key.endsWith('/publish')&&v.body.type==='ecr-published'&&digest(['customer-observation.v1',v])===receipt);
  const sourcePublication=matches.length===1?matches[0][1]:null;
  if(!ar||!digestValue||!ar.images.has(digestValue)||!sourcePublication||sourcePublication.body.imageDigest!==digestValue||tags.get(p.repositoryArn+'/'+String(sourcePublication.body.tag))!==digestValue)throw Error('Registration cannot use an unpublished image');
  const task=registerTask(c,x,digestValue);if(!task||ar.definitions.has(task.arn))throw Error('Fixture registration conflict');
  snap.set(c.operationId,task);ar.definitions.set(task.arn,structuredClone({...task.task}));
  const old=store.get(p.serviceArn)??{task:p.familyArn+':1',deployment:'ecs-svc/111',owner:c.operationId};before.set(c.operationId,{...old});store.set(p.serviceArn,old);}
},
 detail:async()=>{const p=x.policy,m=meta(c),t=snap.get(c.operationId),archive=sourceFor(c).archive;if(c.stage==='build')return signedCustomerSynthetic({...m,type:'source-version',jobId:customerJobId(c,p),sourceDigest:c.sourceDigest,sourceBucket:p.sourceBucket,sourceKey:sourceObjectKey(c),runtimeBase:'scratch',sourceVersion:'object-v1',archiveDigest:sha256Hex(archive),byteLength:archive.length},['source']);
 const prior=before.get(c.operationId);if(!t||!prior)return null;return signedCustomerSynthetic({...m,type:'task-description',task:t.task,planDigest:t.planDigest,networkReviewDigest:p.networkReviewDigest,egressSetDigest:p.egressSetDigest,previousDefinition:prior.task,previousDeployment:prior.deployment,previousRevision:c.previousRevisionId},['runtime']);},
 log:async()=>logs}),
 native:(c,x)=>async(kind,_arn,use)=>{const p=x.policy;reads.push(k(c,kind));const send=async(q:Query)=>{
 if(q instanceof DescribeRepositoriesCommand)return {repositories:[{repositoryName:p.repositoryName,repositoryUri:p.repositoryUri,repositoryArn:p.repositoryArn,registryId:p.accountId,imageTagMutability:'IMMUTABLE'}]};
 if(q instanceof BatchGetImageCommand){if(q.input.registryId!==p.accountId||q.input.repositoryName!==p.repositoryName||q.input.imageIds?.length!==1)throw Error('Wrong fixture registry');
 const tag=q.input.imageIds[0].imageTag,imageDigest=tag&&tags.get(p.repositoryArn+'/'+tag),manifest=imageDigest&&archiveFor(p.accountId,p.region,p.repositoryName)?.images.get(imageDigest);
 if(!tag||!imageDigest||!manifest)return {images:[],failures:[{failureCode:'ImageNotFound'}]};
 return {images:[{registryId:p.accountId,repositoryName:p.repositoryName,imageId:{imageDigest,imageTag:tag},imageManifestMediaType:OCI_MANIFEST,imageManifest:manifest}]};}
 if(q instanceof UpdateServiceCommand){effects.push(k(c,'ecs.UpdateService'));const prev=store.get(p.serviceArn);if(!prev)throw Error('Fixture service missing');store.set(p.serviceArn,{task:q.input.taskDefinition!,deployment:'ecs-svc/'+String((taskNumbers.get(c.operationId)??0)*111),owner:prev.owner});return {};}
 if(q instanceof DescribeServicesCommand){const n=store.get(p.serviceArn);if(!n)return {services:[],failures:[{reason:'MISSING'}]};const svc:Service={serviceArn:p.serviceArn,clusterArn:p.clusterArn,serviceName:p.service,status:'ACTIVE',launchType:'FARGATE',schedulingStrategy:'REPLICA',deploymentController:{type:'ECS'},platformVersion:'1.4.0',desiredCount:1,taskDefinition:n.task,
 deploymentConfiguration:{maximumPercent:200,minimumHealthyPercent:100,deploymentCircuitBreaker:{enable:true,rollback:true}},networkConfiguration:{awsvpcConfiguration:{assignPublicIp:'DISABLED',subnets:p.subnets,securityGroups:[p.securityGroup]}},loadBalancers:[{targetGroupArn:p.targetGroupArn,containerName:p.containerName,containerPort:p.port}],tags:Object.entries({...requiredTags(c),'zenith:provisioned-operation':n.owner}).map(([key,value])=>({key,value})),deployments:[{status:'PRIMARY',id:n.deployment,taskDefinition:n.task}]};return {services:[svc]};}throw Error('Unexpected AWS call');};return use(send as NativeWire);}
 };
 return {ports,reads,effects,requests,snap,image:defaultImage,trackSource,archiveFor};
}
