import {randomBytes} from "node:crypto";
import {isIPv4,isIP} from "node:net";
import {digest} from "@/lib/controlplane/digest";
import {isPublicAddress} from "@/lib/execution/prober";
import type {NativeView,ObservePorts,PendingProbe,ServeBinding,ServingProof} from "./types";

const HEX=/^[a-f0-9]{64}$/, OCI=/^sha256:[a-f0-9]{64}$/, TRACE=/^1-[0-9a-f]{8}-[0-9a-f]{24}$/;
const HOST=/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const plain=(s:unknown):s is string=>typeof s==="string" && /^[a-zA-Z0-9][\w.:-]{0,191}$/.test(s);
export function validBinding(b:ServeBinding,now:number):boolean {
  if(!b?.claim||!b.target||!b.ingress)return false;
  const {claim:c,target:t,ingress:i}=b, part=":"+t.region+":"+t.accountId+":";
  return c.stage==="verify"&&c.mode===t.mode&&["customer-owned","zenith-managed"].includes(c.mode)&&[c.workspaceId,c.projectId,c.environmentId,c.revisionId,c.deploymentId,c.operationId,c.claimId].every(plain)
  &&[c.generation,c.operationFence,i.generation].every(v=>Number.isSafeInteger(v)&&v>0)
  &&[c.reviewDigest,c.sourceDigest,c.targetDigest,c.requirementsDigest,c.configDigest,c.secretSetDigest,c.policyDigest,c.providerPolicyDigest].every(v=>HEX.test(v))
  &&typeof c.artifactDigest==="string"&&OCI.test(c.artifactDigest)&&c.artifactDigest===t.imageDigest
  &&Date.parse(c.validUntil)>now&&Date.parse(i.validUntil)>now&&/^[0-9]{12}$/.test(t.accountId)&&/^[a-z]{2}-[a-z]+-[0-9]$/.test(t.region)&&i.region===t.region
  &&[t.clusterArn,t.serviceArn,t.taskDefinitionArn].every(a=>typeof a==="string"&&a.startsWith("arn:aws:ecs"+part))
  &&/\/[^/:]+:[1-9][0-9]*$/.test(t.taskDefinitionArn)&&/^ecs-svc\/[0-9]+$/.test(t.primaryDeploymentId)
  &&t.repositoryUri.startsWith(t.accountId+".dkr.ecr."+t.region+".amazonaws.com/")&&/^[a-z0-9][a-z0-9./_-]+$/.test(t.repositoryUri)
  &&/^[A-Za-z0-9_-]{1,128}$/.test(t.containerName)&&Number.isInteger(t.port)&&t.port>=1&&t.port<=65535
  &&i.observerRoleArn.startsWith("arn:aws:iam::"+t.accountId+":role/")&&/^AROA[A-Z0-9]{12,31}$/.test(i.observerRoleId)
  &&HOST.test(i.host)&&!isIP(i.host)&&(!t.hostname||t.hostname===i.host)&&/^\/[A-Za-z0-9._~/-]{0,255}$/.test(i.path)&&!i.path.split("/").some(v=>v==="."||v==="..")
  &&i.targetGroupArn===t.targetGroupArn&&[i.lbArn,i.listenerArn,i.ruleArn,i.targetGroupArn].every(a=>a.startsWith("arn:aws:elasticloadbalancing"+part))
  &&i.lbArn.includes(":loadbalancer/app/")&&i.ruleArn.includes(":listener-rule/app/")&&i.listenerArn.includes(":listener/app/")&&i.targetGroupArn.includes(":targetgroup/")
  &&i.certificateArn.startsWith("arn:aws:acm"+part+"certificate/")&&/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(i.logBucket)&&/^[0-9]{12}$/.test(i.logOwner)
  &&/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(i.logPrefix);
}
export const bindingDigest=(b:ServeBinding)=>digest({v:1,claim:b.claim,target:b.target,ingress:b.ingress});
export const scopeDigest=(b:ServeBinding)=>digest([b.claim.workspaceId,b.claim.projectId,b.claim.environmentId,b.claim.deploymentId,b.claim.revisionId,b.claim.operationId]);
export function viewFingerprint(b:ServeBinding,v:NativeView|null):string|null {
  if(!v||v.taskDefinitionArn!==b.target.taskDefinitionArn||v.deploymentId!==b.target.primaryDeploymentId||!Number.isSafeInteger(v.desired)||v.desired<1||v.desired>16||v.targets.length!==v.desired||!Number.isInteger(v.rulePriority)||v.rulePriority<1||v.rulePriority>50000)return null;
  const prefix=b.target.clusterArn.replace(":cluster/",":task/")+"/";
  if(v.targets.some(t=>!t.arn.startsWith(prefix)||!isIPv4(t.ip)||t.port!==b.target.port)||new Set(v.targets.map(t=>t.arn)).size!==v.desired||new Set(v.targets.map(t=>t.ip)).size!==v.desired)return null;
  return digest({v:1,def:v.taskDefinitionArn,deploy:v.deploymentId,n:v.desired,rule:v.rulePriority,tasks:v.targets.map(t=>[t.arn,t.ip,t.port]).sort((a,z)=>String(a[0]).localeCompare(String(z[0])))});
}
const MAX_AUDIT_WAIT=15*60_000;
function validProbe(b:ServeBinding,p:PendingProbe["probe"],now:number){return TRACE.test(p.root)&&p.status===200&&isPublicAddress(p.ip)&&Date.parse(p.at)<=now+1000&&now-Date.parse(p.at)<=MAX_AUDIT_WAIT&&Date.parse(p.expiresAt)>now&&Date.parse(b.ingress.validUntil)>now;}
/** Before/after native membership and an independent ALB request receipt. The tenant's response content/headers are never evidence. */
export async function startServingObservation(b:ServeBinding,ports:Pick<ObservePorts,"native"|"probe">,now=Date.now):Promise<PendingProbe|null>{
  try{if(!validBinding(b,now()))return null;const before=await ports.native(b);
    if(!before||!viewFingerprint(b,before))return null;
    const root="1-"+Math.floor(now()/1000).toString(16).padStart(8,"0")+"-"+randomBytes(12).toString("hex");
    const probe=await ports.probe(b,root);
    return probe&&probe.root===root&&validProbe(b,probe,now())&&validBinding(b,now())?{bindingDigest:bindingDigest(b),before,probe}:null;
  }catch{return null;}
}
export async function observeServing(b:ServeBinding,ports:Pick<ObservePorts,"native"|"audit">,pending:PendingProbe,now=Date.now):Promise<ServingProof|null>{
 try{
  const {before,probe}=pending;const fp=viewFingerprint(b,before);
  if(pending.bindingDigest!==bindingDigest(b)||!fp||!validBinding(b,now())||!validProbe(b,probe,now()))return null;
  const hits=await ports.audit(b,probe);if(!hits||hits.length!==1)return null;const hit=hits[0],delta=Date.parse(hit.at)-Date.parse(probe.at);
  if(hit.root!==probe.root||!Number.isFinite(delta)||Math.abs(delta)>30_000||hit.rulePriority!==before.rulePriority||!before.targets.some(t=>t.ip===hit.ip&&t.port===hit.port))return null;
  const after=await ports.native(b);const at=now();
  if(fp!==viewFingerprint(b,after)||!validBinding(b,at)||!validProbe(b,probe,at))return null;
  const proof={bindingDigest:bindingDigest(b),scopeDigest:scopeDigest(b),targetFingerprint:fp,evidenceAt:new Date(at).toISOString(),probeAt:probe.at,host:b.ingress.host,
    imageDigest:b.target.imageDigest,taskDefinitionArn:b.target.taskDefinitionArn,serviceArn:b.target.serviceArn,primaryDeploymentId:b.target.primaryDeploymentId,
    configDigest:b.claim.configDigest,secretSetDigest:b.claim.secretSetDigest,taskCount:before.desired,ingressGeneration:b.ingress.generation,matchedAuditDigest:digest({hit,probe})};
  return {...proof,receiptDigest:digest({v:"trusted-serving-v1",proof})};
 }catch{return null;}
}
