import {digest} from "@/lib/controlplane/digest";
import type {StageClaim,StageOutcome} from "../../execution-protocol/contracts";
import type {IsolatedArtifactReceipt} from "../../isolated-artifact/contracts";
import {managedBuildPlan,managedRuntimePlan,tenantNamespace,type ManagedRuntimePlan} from "../plan";
import {verifyAwsRuntimeReadback} from "../aws-readback";
import type {ManagedStageCustody} from "./pipeline";
import {approvedRelays,expectedRelayProof,type ApprovedRelay} from "./egress";
import {matchesProjection} from "../plan";
import {buildSpec} from "./source";
import {phaseRef,refDigest,type QualifiedContext,type RuntimeTarget} from "./types";
import {retainedArtifactMatches,type RetainedManagedContext} from "./retained";
import type {ManagedBuildPlan} from "../plan";
import type {resolveExecutionRuntime} from "../../execution-config/runtime";
export type ExecutionRuntimePlan=ManagedRuntimePlan&{fixedRelays:ApprovedRelay[];healthPath:string;relayProof:unknown};
type Config=NonNullable<Awaited<ReturnType<typeof resolveExecutionRuntime>>>;
export interface RuntimeCustody extends ManagedStageCustody{
 retained?(c:StageClaim):Promise<RetainedManagedContext|null>;config(c:StageClaim):Promise<Config|null>;previousServing(c:StageClaim):Promise<RuntimeTarget|null>;
}
export function runtimePlan(c:StageClaim,x:QualifiedContext,artifact:IsolatedArtifactReceipt,conf:Config,now=Date.now()){
 const j=buildSpec(c,x,now);if(c.rollback||!j||c.mode!=="zenith-managed"||artifact.mode!==c.mode||artifact.imageDigest!==c.artifactDigest||
   Object.entries(phaseRef(c)).some(([k,v])=>artifact[k as keyof IsolatedArtifactReceipt]!==v)||artifact.targetDigest!==c.targetDigest||
   artifact.reviewDigest!==c.reviewDigest||artifact.builderPolicyDigest!==c.providerPolicyDigest||artifact.jobId!==j.jobId||
   artifact.sourceVersion!==j.source.sourceVersion||artifact.archiveDigest!==j.source.archiveDigest||artifact.contextDigest!==j.source.contextDigest||
   artifact.accountId!==j.targetAccount||artifact.region!==j.region||artifact.commitSha!==j.source.commitSha||Date.parse(conf.validUntil)<=now||
   !Number.isSafeInteger(conf.port)||conf.port<1024||conf.port>65535)return null;
 const p=managedBuildPlan(x.assignment,phaseRef(c),j.source,x.digest,c.reviewDigest);
 return runtimeFromArtifact(c,x,artifact,conf,p,x.witness.serviceId);
}
export function retainedRuntimePlan(c:StageClaim,x:RetainedManagedContext,now=Date.now()){
 const a=x.artifact,n=x.assignment,tenant=tenantNamespace(n);if(!c.rollback||c.mode!=="zenith-managed"||!(Date.parse(c.validUntil)>now&&Date.parse(x.validUntil)>now&&Date.parse(x.config.validUntil)>now)||
  digest(c.rollback)!==digest(x.association)||c.providerPolicyDigest!==x.digest||c.targetDigest!==x.targetDigest||c.previousRevisionId!==c.rollback.currentRevisionId||!retainedArtifactMatches(a,{account:n.operator.managedWorkloadAccountId,region:n.operator.region,tenant},c))return null;
 const p=managedBuildPlan(n,phaseRef(c),{grantId:a.grantId,grantVersion:a.grantVersion,commitSha:a.commitSha,root:a.root,dockerfile:a.dockerfile,repositoryId:a.repositoryId,archiveDigest:a.archiveDigest,contextDigest:a.contextDigest},x.digest,c.reviewDigest);
 // Pure plan construction only. No build spec, source archive, mutable repository, publisher or guest access during rollback.
 return runtimeFromArtifact(c,x,a,x.config,p,x.serviceId);
}
function runtimeFromArtifact(c:StageClaim,x:Pick<QualifiedContext,"assignment"|"qualification"|"relays">,artifact:IsolatedArtifactReceipt,conf:Config,p:ManagedBuildPlan,serviceId:string){
 if(!Number.isSafeInteger(conf.port)||conf.port<1024||conf.port>65535)return null;
 const routes=approvedRelays(x.assignment,x.qualification,conf.egress,c.configDigest,c.secretSetDigest);
 if(!routes||!matchesProjection(routes,x.relays))return null;
 if(artifact.repositoryUri!==p.publish.repositoryUri)return null;
 const arnPrefix="arn:aws:secretsmanager:"+p.region+":"+p.account+":secret:zenith/"+c.workspaceId+"/"+c.projectId+"/"+c.environmentId+"/"+serviceId+"/";
 const grants=conf.secrets.map(s=>({key:s.key,slot:s.key,version:s.targetVersion,arn:s.targetArn}));
 if(grants.some(g=>!g.arn.startsWith(arnPrefix+g.key+"-")||!/^[A-Za-z0-9]{6}$/.test(g.arn.slice(arnPrefix.length+g.key.length+1))||
   !/^[a-zA-Z0-9-]{32,64}$/.test(g.version)))return null;
 const plan=managedRuntimePlan(x.assignment,p,artifact.imageDigest,conf.port,grants);
 const prefix="arn:aws:iam::"+p.account+":role/zenith-beta/"+tenantNamespace(x.assignment)+"/zm-"+p.tenant+"-";
 plan.taskDefinition.executionRoleArn=prefix+"execution";plan.identities.executionRole=prefix+"execution";plan.identities.registryPublisher=x.qualification.publisherRole;
 // The dedicated C publisher uses native ECR APIs, never obtains a registry password.
 plan.identities.publisherStatements=plan.identities.publisherStatements.filter(v=>!v.actions.includes("ecr:GetAuthorizationToken"));
 // B’s planner has a literal empty environment. This route’s explicit Egress/Secrets/Config receipt owns exactly these nonsecret entries.
 const env=conf.variables.map(v=>({name:v.key,value:v.value})).sort((a,b)=>a.name.localeCompare(b.name));
 (plan.taskDefinition.containerDefinitions[0] as {environment:{name:string;value:string}[]}).environment=env;
 for(const r of routes)plan.network.egress.push({toSecurityGroup:r.endpointSg,protocol:"tcp",port:r.port});
 const full:ExecutionRuntimePlan={...plan,fixedRelays:routes,healthPath:conf.healthPath,relayProof:expectedRelayProof(c,x.assignment,routes)};
 return {plan:full,digest:digest(["zenith.managed.runtime.v1",refDigest(c),artifact.publicationId,full]),healthPath:conf.healthPath};
}
export interface RuntimeTransport {
 // Under an independently authenticated read-only observer. No read failure masquerades as absence.
 boundary(c:StageClaim,p:ExecutionRuntimePlan,planDigest:string):Promise<boolean>;
 definition(c:StageClaim,p:ExecutionRuntimePlan,planDigest:string):Promise<string|null>;
 register(c:StageClaim,p:ExecutionRuntimePlan,planDigest:string):Promise<void>;
 service(c:StageClaim,p:ExecutionRuntimePlan):Promise<null|{serviceArn:string;taskDefinitionArn:string;primaryDeploymentId:string;networkMatches:boolean}>;
 rollout(c:StageClaim,p:ExecutionRuntimePlan,validArn:string,create:boolean):Promise<void>;
 readback(c:StageClaim,p:ExecutionRuntimePlan,planDigest:string):Promise<unknown>;
}
const block:StageOutcome={kind:"refused"},unknown:StageOutcome={kind:"unknown"};
export async function advanceManagedRuntime(c:StageClaim,custody:RuntimeCustody,transport:RuntimeTransport,now:()=>number=Date.now,send=true):Promise<StageOutcome>{
 if(!["provision","rollout"].includes(c.stage)||!c.artifactDigest)return block;
 try{
 const compile=async()=>{if(c.rollback){const r=await custody.retained?.(c);return r?retainedRuntimePlan(c,r,now()):null;}const x=await custody.context(c),a=await custody.previous(c,"publish"),config=await custody.config(c);if(!x||!config||a?.type!=="ecr-publication")return null;
   return runtimePlan(c,x,a.artifact,config,now());};
 const r=await compile();if(!r)return block;const p=r.plan;
 const fresh=async()=>{if((await compile())?.digest!==r.digest||!await transport.boundary(c,p,r.digest))throw Error("Runtime boundary unavailable");};
 await fresh();let arn=await transport.definition(c,p,r.digest);
 if(c.stage==="provision"&&!arn&&send){await fresh();await transport.register(c,p,r.digest);arn=await transport.definition(c,p,r.digest);}
 const prefix="arn:aws:ecs:"+p.region+":"+p.account+":task-definition/"+p.taskDefinition.family+":";
 if(!arn)return {kind:"unchanged"};if(!arn.startsWith(prefix)||!/^[1-9][0-9]{0,8}$/.test(arn.slice(prefix.length)))return unknown;
 if(c.stage==="provision"){await fresh();return custody.record(c,{type:"registered-definition",arn,imageDigest:c.artifactDigest,planDigest:r.digest});}
 const def=await custody.previous(c,"provision");if(def?.type!=="registered-definition"||def.arn!==arn||def.imageDigest!==c.artifactDigest||def.planDigest!==r.digest)return block;
 const serviceArn="arn:aws:ecs:"+p.region+":"+p.account+":service/zenith-beta-managed/"+p.serviceTemplate.serviceName;
 let service=await transport.service(c,p);if(service&&(service.serviceArn!==serviceArn||!service.networkMatches))return block;
 if(!service||service.taskDefinitionArn!==arn){
  if(!send)return {kind:"unchanged"};
  const prior=await custody.previousServing(c);
  if(service?(!prior||!c.previousRevisionId||prior.serviceArn!==service.serviceArn||prior.primaryDeploymentId!==service.primaryDeploymentId||
   prior.taskDefinitionArn!==service.taskDefinitionArn||prior.repositoryUri!==p.taskDefinition.containerDefinitions[0].image.split("@")[0]):c.previousRevisionId!==null)return block;
  await fresh();await transport.rollout(c,p,arn,!service);service=await transport.service(c,p);
 }
 if(!service||service.serviceArn!==serviceArn||service.taskDefinitionArn!==arn||!service.networkMatches||!/^ecs-svc\/[0-9]{1,24}$/.test(service.primaryDeploymentId))return unknown;
 const batch=await transport.readback(c,p,r.digest);
 if(!verifyExecutionRuntimeReadback(p,batch,arn,service.taskDefinitionArn))return unknown;
 const confirmed=await transport.service(c,p);if(!confirmed||digest(confirmed)!==digest(service))return unknown;
 await fresh();return custody.record(c,{type:"observed-rollout",planDigest:r.digest,target:{mode:"zenith-managed",accountId:p.account,region:p.region,
  clusterArn:p.serviceTemplate.cluster,serviceArn,taskDefinitionArn:arn,primaryDeploymentId:service.primaryDeploymentId,targetGroupArn:p.serviceTemplate.loadBalancers[0].targetGroupArn,
  containerName:"web",port:p.serviceTemplate.loadBalancers[0].containerPort,repositoryUri:p.taskDefinition.containerDefinitions[0].image.split("@")[0],imageDigest:c.artifactDigest,
  runtimeLogs:{group:p.logging.group,streamPrefix:p.taskDefinition.containerDefinitions[0].logConfiguration.options["awslogs-stream-prefix"]}}});
 }catch{return unknown;}
}


/** First account for every additional enrolled relay rule + native relay proof; B must then verify every baseline native field/remaining rule. */
export function verifyExecutionRuntimeReadback(p:ExecutionRuntimePlan,batch:unknown,registeredArn:string,serviceArn:string){
 if(!p.fixedRelays.length)return verifyAwsRuntimeReadback(p,batch,registeredArn,serviceArn);
 if(!batch||typeof batch!=="object")return false;const x=batch as Record<string,unknown>;
 if(!matchesProjection(p.relayProof,x.relayProof)||!Array.isArray(x.securityGroupRules)||x.securityGroupRules.length!==3+p.fixedRelays.length)return false;
 const all=[...x.securityGroupRules];for(const r of p.fixedRelays){
  const rule={GroupId:p.network.applicationGroup,IsEgress:true,IpProtocol:"tcp",FromPort:r.port,ToPort:r.port,ReferencedGroupInfo:{GroupId:r.endpointSg,UserId:p.account}};
  const at=all.findIndex(k=>matchesProjection(rule,k));if(at<0)return false;all.splice(at,1);}
 const projection={...x,securityGroupRules:all};delete (projection as Record<string,unknown>).relayProof;
 return verifyAwsRuntimeReadback(p,projection,registeredArn,serviceArn);
}
