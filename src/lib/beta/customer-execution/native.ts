/** Exact AWS v3 request/response boundary. Session validation/authority is separate from evidence
 * validation. A task shown in a response is an observed control-plane object, NOT serving. */
import {DescribeServicesCommand,UpdateServiceCommand,type TaskDefinition,type Service,type DescribeServicesCommandOutput,type UpdateServiceCommandOutput} from '@aws-sdk/client-ecs';
import {DescribeRepositoriesCommand,BatchGetImageCommand,type DescribeRepositoriesCommandOutput,type BatchGetImageCommandOutput} from '@aws-sdk/client-ecr';
import {digest,sha256Hex} from '@/lib/controlplane/digest';
import {OCI_MANIFEST} from '../isolated-artifact/contracts';
import type {StageClaim} from '../execution-protocol/contracts';
import type {CustomerExecutionPolicy as Policy} from './policy';
import {customerTaskArn,customerJobId} from './evidence';
import type {resolveExecutionRuntime} from '../execution-config/runtime';
export type Runtime=NonNullable<Awaited<ReturnType<typeof resolveExecutionRuntime>>>;
export type Query=DescribeServicesCommand|DescribeRepositoriesCommand|BatchGetImageCommand|UpdateServiceCommand;
export interface NativeWire{
 (c:DescribeServicesCommand):Promise<DescribeServicesCommandOutput>;
 (c:DescribeRepositoriesCommand):Promise<DescribeRepositoriesCommandOutput>;(c:BatchGetImageCommand):Promise<BatchGetImageCommandOutput>;
 (c:UpdateServiceCommand):Promise<UpdateServiceCommandOutput>;
}
export type Kind='registry-read'|'definition-read'|'service-read'|'rollout';
export type OpenNative=<T>(kind:Kind,taskArn:string|null,use:(send:NativeWire)=>Promise<T>)=>Promise<T>;
export const planFor=(c:StageClaim,p:Policy,r:Runtime)=>digest(['customer-task.v1',c.configDigest,c.requirementsDigest,c.secretSetDigest,c.artifactDigest,p.digest,
 {port:r.port,healthPath:r.healthPath,variables:r.variables,secrets:r.secrets,egress:r.egress}]);
const exact=(v:readonly string[]|undefined,w:readonly string[])=>v!==undefined&&v.length===w.length&&new Set(v).size===w.length&&w.every(k=>v.includes(k));
export function taskMatches(t:TaskDefinition|undefined,p:Policy,digestValue:string,arn:string,r:Runtime){
 if(!t||!customerTaskArn(p,arn)||t.taskDefinitionArn!==arn||t.family!==p.taskFamily||t.status!=='ACTIVE'||t.cpu!==String(p.cpu)||t.memory!==String(p.memory)||
  t.networkMode!=='awsvpc'||!exact(t.requiresCompatibilities,['FARGATE'])||t.taskRoleArn!==p.task.arn||t.executionRoleArn!==p.taskExecution.arn||t.runtimePlatform?.cpuArchitecture!=='X86_64'||t.runtimePlatform.operatingSystemFamily!=='LINUX'||
  t.volumes?.length||t.placementConstraints?.length||t.ephemeralStorage||t.pidMode||t.ipcMode||t.proxyConfiguration||t.inferenceAccelerators?.length||t.containerDefinitions?.length!==1)return false;
 const x=t.containerDefinitions[0]; if(x.name!==p.containerName||x.essential!==true||x.image!==p.repositoryUri+'@'+digestValue||x.privileged||x.readonlyRootFilesystem!==true||
  x.user===undefined||! /^[1-9][0-9]{0,8}(?::[1-9][0-9]{0,8})?$/.test(x.user)||x.linuxParameters?.capabilities?.add?.length||!x.linuxParameters?.capabilities?.drop?.includes('ALL')||
  x.linuxParameters.devices?.length||x.linuxParameters.tmpfs?.length||x.mountPoints?.length||x.volumesFrom?.length||x.repositoryCredentials||x.environmentFiles?.length||x.systemControls?.length||
  x.command?.length||x.entryPoint?.length||x.dnsServers?.length||x.dnsSearchDomains?.length||x.extraHosts?.length||x.firelensConfiguration||x.dependsOn?.length||x.interactive||x.pseudoTerminal||
  x.links?.length||x.dockerSecurityOptions?.length||x.resourceRequirements?.length||x.credentialSpecs?.length||x.startTimeout||x.stopTimeout||x.dockerLabels&&Object.keys(x.dockerLabels).length||
  x.portMappings?.length!==1||x.portMappings[0].containerPort!==p.port||p.port!==r.port||x.portMappings[0].hostPort!==undefined&&x.portMappings[0].hostPort!==p.port||
  x.portMappings[0].containerPortRange||x.portMappings[0].protocol!=='tcp'||x.healthCheck!==undefined)return false;
 // Exactly an enrolled, bounded, existing CloudWatch group or no log transport. No auto-create.
 const lg=x.logConfiguration,allowed=p.runtimeLogs;
 if(!allowed){if(lg)return false;}else{
  if(!lg||lg.logDriver!=='awslogs'||lg.secretOptions?.length||!lg.options)return false;
  const opts={'awslogs-group':allowed.group,'awslogs-region':p.region,'awslogs-stream-prefix':allowed.streamPrefix,mode:'non-blocking','max-buffer-size':'1m'};
  if(Object.keys(lg.options).length!==Object.keys(opts).length||!Object.entries(opts).every(([k,v])=>lg.options?.[k]===v))return false;
 }
 const v=(x.environment??[]).map(z=>[z.name,z.value]),s=(x.secrets??[]).map(z=>[z.name,z.valueFrom]);
 const eq=(a:unknown[][],b:unknown[][])=>a.length===b.length&&a.map(v=>JSON.stringify(v)).sort().join('\n')===b.map(v=>JSON.stringify(v)).sort().join('\n');
 return eq(v,r.variables.map(z=>[z.key,z.value]))&&eq(s,r.secrets.map(z=>[z.key,z.targetArn+':::'+z.targetVersion]));
}
type ExtendedService = Pick<NonNullable<Service['deployments']>[number],'serviceConnectConfiguration'|'serviceConnectResources'|'volumeConfigurations'|'vpcLatticeConfigurations'|'fargateEphemeralStorage'>;
/** The ECS API exposes implicit attachments on EACH deployment, not just on the service.
 * Accept an explicitly disabled, otherwise empty Service Connect report, never an extra proxy,
 * storage attachment, traffic rule or opaque secondary network. */
function noImplicitAttachments(d:ExtendedService){
 const sc=d.serviceConnectConfiguration;
 return (!sc||sc.enabled===false&&!sc.namespace&&!sc.services?.length&&!sc.logConfiguration&&!sc.accessLogConfiguration&&!sc.containerConfigurations?.length)&&
  !d.serviceConnectResources?.length&&!d.volumeConfigurations?.length&&!d.vpcLatticeConfigurations?.length&&!d.fargateEphemeralStorage;
}
export function serviceMatches(s:Service|undefined,p:Policy){
 const a=s?.networkConfiguration?.awsvpcConfiguration,l=s?.loadBalancers,ds=s?.deployments,dc=s?.deploymentConfiguration;
 const net=(v:typeof a)=>v?.assignPublicIp==='DISABLED'&&exact(v.subnets,p.subnets)&&exact(v.securityGroups,[p.securityGroup]);
 return !!s&&s.serviceArn===p.serviceArn&&s.serviceName===p.service&&s.clusterArn===p.clusterArn&&s.status==='ACTIVE'&&s.launchType==='FARGATE'&&s.schedulingStrategy==='REPLICA'&&s.deploymentController?.type==='ECS'&&
  s.platformVersion==='1.4.0'&&!s.enableExecuteCommand&&!s.serviceRegistries?.length&&!s.capacityProviderStrategy?.length&&!s.taskSets?.length&&!s.placementConstraints?.length&&!s.placementStrategy?.length&&s.desiredCount===1&&
  dc?.maximumPercent===200&&dc.minimumHealthyPercent===100&&dc.deploymentCircuitBreaker?.enable===true&&dc.deploymentCircuitBreaker.rollback===true&&
  (!dc.strategy||dc.strategy==='ROLLING')&&!dc.lifecycleHooks?.length&&!dc.linearConfiguration&&!dc.canaryConfiguration&&!dc.earlySuccessCriteria&&!dc.alarms?.enable&&!dc.alarms?.alarmNames?.length&&
  net(a)&&l?.length===1&&l[0].targetGroupArn===p.targetGroupArn&&l[0].containerName===p.containerName&&l[0].containerPort===p.port&&!l[0].loadBalancerName&&!l[0].advancedConfiguration&&
  noImplicitAttachments(s as ExtendedService)&&!!s.taskDefinition&&customerTaskArn(p,s.taskDefinition)&&!!ds?.length&&ds.length<=8&&
  ds.filter(d=>d.status==='PRIMARY'&&d.taskDefinition===s.taskDefinition).length===1&&ds.filter(d=>d.status==='PRIMARY').length===1&&
  ds.every(d=>!!d.id&&/^ecs-svc\/[0-9]{1,32}$/.test(d.id)&&!!d.taskDefinition&&customerTaskArn(p,d.taskDefinition)&&['PRIMARY','ACTIVE','INACTIVE'].includes(d.status??'')&&
   noImplicitAttachments(d)&&(!d.launchType||d.launchType==='FARGATE')&&(!d.platformVersion||d.platformVersion==='1.4.0')&&(!d.platformFamily||d.platformFamily==='Linux')&&!d.capacityProviderStrategy?.length&&(!d.networkConfiguration||net(d.networkConfiguration.awsvpcConfiguration)));
}
async function exactRepository(p:Policy,send:NativeWire){
 const list=await send(new DescribeRepositoriesCommand({registryId:p.accountId,repositoryNames:[p.repositoryName]}));const rs=list.repositories;
  if(list.nextToken||rs?.length!==1||rs[0].repositoryName!==p.repositoryName||rs[0].repositoryUri!==p.repositoryUri||rs[0].registryId!==p.accountId||rs[0].repositoryArn!==p.repositoryArn||rs[0].imageTagMutability!=='IMMUTABLE'||rs[0].imageTagMutabilityExclusionFilters?.length)return false;return true;
}
export function qualifiedCustomerRepository(p:Policy,w:OpenNative){return w('registry-read',null,send=>exactRepository(p,send));}
export async function readEcr(c:StageClaim,p:Policy,w:OpenNative,imageDigest:string){
 if(!/^sha256:[a-f0-9]{64}$/.test(imageDigest))return false;const tag='z-'+customerJobId(c,p);
 return w('registry-read',null,async send=>{
  if(!await exactRepository(p,send))return false;
  const out=await send(new BatchGetImageCommand({registryId:p.accountId,repositoryName:p.repositoryName,imageIds:[{imageTag:tag}],acceptedMediaTypes:[OCI_MANIFEST]}));
  const rows=out.images,x=rows?.[0];return !out.failures?.length&&rows?.length===1&&x?.registryId===p.accountId&&x.repositoryName===p.repositoryName&&x.imageId?.imageDigest===imageDigest&&x.imageId.imageTag===tag&&x.imageManifestMediaType===OCI_MANIFEST&&typeof x.imageManifest==='string'&&Buffer.byteLength(x.imageManifest)<=1048576&&'sha256:'+sha256Hex(x.imageManifest)===imageDigest;
 });
}
export async function readService(p:Policy,w:OpenNative){
 return w('service-read',null,async send=>{const o=await send(new DescribeServicesCommand({cluster:p.clusterArn,services:[p.serviceArn],include:['TAGS']}));return !o.failures?.length&&o.services?.length===1&&serviceMatches(o.services[0],p)?o.services[0]:null;});}
/** Last fresh, scoped read after claiming the operation and before the provider write. This
 * is not an AWS conditional update; independently observe again after sending, never resend
 * on ambiguity. Require a stable single predecessor so another rollout isn't overwritten. */
export async function sendRollout(p:Policy,w:OpenNative,arn:string,expected:{taskDefinitionArn:string;primaryDeploymentId:string;tags:Readonly<Record<string,string>>}){
 if(!customerTaskArn(p,arn)||!customerTaskArn(p,expected.taskDefinitionArn)||arn===expected.taskDefinitionArn)return false;
 const s=await readService(p,w),d=s?.deployments?.[0];
 if(!s||s.deployments?.length!==1||s.taskDefinition!==expected.taskDefinitionArn||d?.status!=='PRIMARY'||d.taskDefinition!==expected.taskDefinitionArn||d.id!==expected.primaryDeploymentId||
  !Object.entries(expected.tags).every(([k,v])=>s.tags?.filter(x=>x.key===k).length===1&&s.tags.some(x=>x.key===k&&x.value===v)))return false;
 return w('rollout',arn,async send=>{await send(new UpdateServiceCommand({cluster:p.clusterArn,service:p.serviceArn,taskDefinition:arn}));return true;});}
