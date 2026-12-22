/** Scoped native ECS writes and reads; approval is still independently checked before every stage effect.
 * First registration and changes to an existing ECS service are NOT blindly resubmitted after a lost ACK. */
import {ECSClient,RegisterTaskDefinitionCommand,DescribeServicesCommand,CreateServiceCommand,UpdateServiceCommand,
 type RegisterTaskDefinitionCommandInput,type CreateServiceCommandInput,type TaskDefinition} from "@aws-sdk/client-ecs";
import {z} from "zod";
import {digest} from "@/lib/controlplane/digest";
import {explicitAwsSession,type SessionPort} from "./ecr";
import {stamp,sha} from "../authority";
import {matchesProjection,type ManagedRuntimePlan} from "../plan";
import type {StageClaim} from "../../execution-protocol/contracts";
import type {RuntimeTransport} from "./runtime";
import type {ManagedQualification} from "./policy";
import {fresh,refDigest,verifyProof} from "./types";
const fail=():never=>{throw new Error("Independent ECS proof unavailable");};
const timed=()=>({abortSignal:AbortSignal.timeout(30000)});
const observer=z.strictObject({scopeDigest:sha,planDigest:sha,observedAt:stamp,validUntil:stamp,projection:z.unknown()});
function definitionMatches(actual:TaskDefinition,desired:ManagedRuntimePlan["taskDefinition"]){
 const ignored=new Set(["taskDefinitionArn","revision","registeredAt","registeredBy","status","compatibilities","requiresAttributes","deregisteredAt"]);
 const v=Object.fromEntries(Object.entries(actual).filter(([k])=>!ignored.has(k))) as Record<string,unknown>;
 if(!actual.containerDefinitions?.length)return false;
 v.containerDefinitions=actual.containerDefinitions.map(c=>{
   const d={...c};if(d.cpu===0)delete d.cpu;
   for(const k of ["volumesFrom","systemControls","environmentFiles","dependsOn","resourceRequirements","links","ulimits","extraHosts","dockerSecurityOptions"] as const){
    if(d[k]?.length===0)delete d[k];}
   d.portMappings=d.portMappings?.map(p=>{const q={...p};if(q.hostPort===q.containerPort)delete q.hostPort;return q;});return d;});
 return matchesProjection(desired,v);
}
export function nativeRuntime(issue:SessionPort,q:ManagedQualification,observe:(kind:"boundary"|"readback"|"definition",c:StageClaim)=>Promise<unknown>,authorizeEffect:(c:StageClaim)=>Promise<boolean>):RuntimeTransport{
 const client=async(p:ManagedRuntimePlan,write:boolean)=>new ECSClient({...await explicitAwsSession(write?q.runtimeRole:q.inspectorRole,p.account,p.region,issue,write?q.runtimeRoleId:q.inspectorRoleId),
 endpoint:"https://ecs."+p.region+".amazonaws.com"});
 const read=async(kind:"boundary"|"readback"|"definition",c:StageClaim,planDigest:string)=>{const r=verifyProof("runtime-"+kind,await observe(kind,c),q.monitorSigner,observer);
 return r&&r.planDigest===planDigest&&r.scopeDigest===refDigest(c)&&fresh(r.observedAt,r.validUntil,Date.now())?r.projection:null;};
 return {
 async boundary(c,p,planDigest){const actual=await read("boundary",c,planDigest);
  return matchesProjection({accountId:p.account,region:p.region,executionRoleId:q.executionRoleId,publisherRoleId:q.publisherRoleId,
   inspectorRoleId:q.inspectorRoleId,runtimeRoleId:q.runtimeRoleId,registry:{...p.registry},network:p.network,identities:p.identities,
   logging:p.logging,targetGroupArn:p.serviceTemplate.loadBalancers[0].targetGroupArn,targetHealthPath:p.healthPath,fixedEgress:p.relayProof,privateSubnets:p.serviceTemplate.networkConfiguration.awsvpcConfiguration.subnets},actual);},
 async definition(c,p,planDigest){
   // ECS DescribeTaskDefinition / ListTaskDefinitions lack IAM resource scope. The application never receives such a credential.
   // A separately commissioned read-only collector returns a fresh signed exact-operation envelope or no positive result.
   const raw=await read("definition",c,planDigest),row=z.strictObject({family:z.string(),accountId:z.string(),region:z.string(),monitor:z.literal("complete-operation-tag-query"),
     definitions:z.array(z.strictObject({tags:z.array(z.strictObject({key:z.string(),value:z.string()})).max(12),task:z.record(z.string(),z.unknown())})).max(1)}).safeParse(raw);
   if(!row.success||row.data.accountId!==p.account||row.data.region!==p.region||row.data.family!==p.taskDefinition.family)fail();
   const one=row.data!.definitions[0];if(!one)return null;
   const t=one.task as TaskDefinition,tag=(k:string,x:string)=>one.tags.filter(v=>v.key===k).length===1&&one.tags.some(v=>v.key===k&&v.value===x);
   if(!t.taskDefinitionArn||!tag("zenith.execution",refDigest(c))||!tag("zenith.runtime-plan",planDigest)||t.status!=="ACTIVE"||!definitionMatches(t,p.taskDefinition))return fail();
   return t.taskDefinitionArn;
 },
 async register(c,p,planDigest){if(c.mode!=="zenith-managed"||c.stage!=="provision")fail();const ecs=await client(p,true);try{
  if(!await authorizeEffect(c))fail();await ecs.send(new RegisterTaskDefinitionCommand({...p.taskDefinition,tags:[{key:"zenith.execution",value:refDigest(c)},{key:"zenith.runtime-plan",value:planDigest}]} as RegisterTaskDefinitionCommandInput),timed());
 }finally{ecs.destroy();}},
 async service(_c,p){const ecs=await client(p,false);try{
  const r=await ecs.send(new DescribeServicesCommand({cluster:p.serviceTemplate.cluster,services:[p.serviceTemplate.serviceName]}),timed());
  const serviceArn="arn:aws:ecs:"+p.region+":"+p.account+":service/zenith-beta-managed/"+p.serviceTemplate.serviceName;
  if(!r.services?.length&&r.failures?.length===1&&r.failures[0].reason==="MISSING"&&r.failures[0].arn===serviceArn)return null;
  const s=r.services?.[0];if(r.services?.length!==1||r.failures?.length||!s||s.status!=="ACTIVE"||s.serviceArn!==serviceArn||s.clusterArn!==p.serviceTemplate.cluster||
    s.serviceName!==p.serviceTemplate.serviceName||!s.taskDefinition||s.deployments?.filter(d=>d.status==="PRIMARY").length!==1)return fail();
  const d=s.deployments.find(d=>d.status==="PRIMARY")!,net=s.networkConfiguration?.awsvpcConfiguration;
  if(!d.id||d.taskDefinition!==s.taskDefinition)return fail();const expected=p.serviceTemplate.networkConfiguration.awsvpcConfiguration;
  const networkMatches=!!net&&net.assignPublicIp==="DISABLED"&&matchesProjection([...expected.subnets].sort(),[...(net.subnets??[])].sort())&&
   matchesProjection(expected.securityGroups,net.securityGroups)&&matchesProjection(p.serviceTemplate.loadBalancers,s.loadBalancers)&&s.launchType==="FARGATE"&&s.enableExecuteCommand===false&&s.platformVersion==="1.4.0"&&
   s.desiredCount===1&&!s.capacityProviderStrategy?.length&&!s.serviceRegistries?.length&&s.schedulingStrategy==="REPLICA"&&s.deploymentController?.type==="ECS"&&!d.volumeConfigurations?.length&&!d.vpcLatticeConfigurations?.length&&!d.serviceConnectConfiguration?.enabled&&
   s.deploymentConfiguration?.maximumPercent===200&&s.deploymentConfiguration.minimumHealthyPercent===100&&s.deploymentConfiguration.deploymentCircuitBreaker?.enable===true&&s.deploymentConfiguration.deploymentCircuitBreaker.rollback===true;
  return {serviceArn,taskDefinitionArn:s.taskDefinition,primaryDeploymentId:d.id,networkMatches};
 }finally{ecs.destroy();}},
 async rollout(c,p,arn,create){if(c.mode!=="zenith-managed"||c.stage!=="rollout")fail();const ecs=await client(p,true);try{
  if(!await authorizeEffect(c))fail();if(create)await ecs.send(new CreateServiceCommand({...p.serviceTemplate,clientToken:digest(["zenith.create-service",refDigest(c)]),taskDefinition:arn,
    tags:[{key:"zenith.tenant",value:p.tenant}]} as CreateServiceCommandInput),timed());
  else await ecs.send(new UpdateServiceCommand({cluster:p.serviceTemplate.cluster,service:p.serviceTemplate.serviceName,taskDefinition:arn}),timed());
 }finally{ecs.destroy();}},
 readback:(c,_p,d)=>read("readback",c,d),
 };
}
