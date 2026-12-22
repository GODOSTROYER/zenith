import {BatchGetImageCommand,BatchCheckLayerAvailabilityCommand,type ECRClient} from "@aws-sdk/client-ecr";
import {DescribeTaskDefinitionCommand,type ECSClient} from "@aws-sdk/client-ecs";
import {DescribeSecretCommand,type SecretsManagerClient} from "@aws-sdk/client-secrets-manager";
import {sha256Hex,digest} from "@/lib/controlplane/digest";
import type {Sql} from "@/lib/controlplane/types";
import {resolveRetainedConfigurationParts} from "../execution-config/retained";
import {beginRetainedRead,settleRetainedRead} from "./retained-fence";
import {capsuleSchema} from "./capsule";
import {readCustomerExecutionPolicy} from "../customer-execution/policy";
import {readManagedExecutionPolicy} from "../managed-aws/execution/policy";
import type {StageClaim} from "../execution-protocol/contracts";
import {storedEvidence} from "../release-intake/evidence";
import {readServingProfile} from "./enrollment";
import type {ExecutionRef,ExecutionMode} from "../execution-protocol/contracts";
import type {ServeTarget} from "./types";
const sha=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);
export interface RetainedInputs {target:ServeTarget;variables:{key:string;value:string}[];secrets:{key:string;targetArn:string;targetVersion:string}[];manifestDigest:string;configDigest:string;secretSetDigest:string;revisionId:string}
type Reader={ecs:ECSClient;ecr:ECRClient;secrets:SecretsManagerClient};
export type RollbackPrerequisites={state:"not-verified"|"reviewable";code:"access-or-history-unavailable"|"data-review-required"|"retained-inputs-unavailable"|"changed-during-check"|"new-deployment-approval-required";previousRevisionId?:string;checkedAt?:string};
/** Retained config and version-addressed references without fetching any secret value. */
export async function readRetainedRuntime(input:RetainedInputs,reader:Reader):Promise<boolean>{
 try{const t=input.target;if(!sha(input.manifestDigest)||!sha(input.configDigest)||!sha(input.secretSetDigest)||!/^sha256:[a-f0-9]{64}$/.test(t.imageDigest))return false;
 const repo=t.repositoryUri.split(".amazonaws.com/")[1];if(!repo||!t.repositoryUri.startsWith(t.accountId+".dkr.ecr."+t.region+".amazonaws.com/"))return false;
 const [img,task]=await Promise.all([reader.ecr.send(new BatchGetImageCommand({registryId:t.accountId,repositoryName:repo,imageIds:[{imageDigest:t.imageDigest}],acceptedMediaTypes:["application/vnd.oci.image.manifest.v1+json","application/vnd.docker.distribution.manifest.v2+json"]}),{abortSignal:AbortSignal.timeout(8000)}),
 reader.ecs.send(new DescribeTaskDefinitionCommand({taskDefinition:t.taskDefinitionArn}),{abortSignal:AbortSignal.timeout(8000)})]);
 const item=img.images?.[0];if(img.failures?.length||img.images?.length!==1||!item||item.repositoryName!==repo||item.registryId!==t.accountId||item.imageId?.imageDigest!==t.imageDigest||!item.imageManifest||Buffer.byteLength(item.imageManifest)>1048576||
 "sha256:"+sha256Hex(item.imageManifest)!==t.imageDigest)return false;
 const m=JSON.parse(item.imageManifest);if(m.schemaVersion!==2||!["application/vnd.oci.image.manifest.v1+json","application/vnd.docker.distribution.manifest.v2+json"].includes(m.mediaType)||!Array.isArray(m.layers)||!m.layers.length||!m.config?.digest)return false;
 const layers=m.layers.map((v:{digest?:string})=>v?.digest);if(layers.length>100||layers.some((v:unknown)=>typeof v!=="string"||!/^sha256:[a-f0-9]{64}$/.test(v))||new Set(layers).size!==layers.length||!/^sha256:[a-f0-9]{64}$/.test(m.config.digest))return false;
 const have=await reader.ecr.send(new BatchCheckLayerAvailabilityCommand({registryId:t.accountId,repositoryName:repo,layerDigests:layers}),{abortSignal:AbortSignal.timeout(8000)});
 if(have.failures?.length||have.layers?.length!==layers.length||!layers.every((d:string)=>have.layers?.some(v=>v.layerDigest===d&&v.layerAvailability==="AVAILABLE")))return false;
 const def=task.taskDefinition,x=def?.containerDefinitions?.[0];if(!def||def.taskDefinitionArn!==t.taskDefinitionArn||def.status!=="ACTIVE"||def.networkMode!=="awsvpc"||!def.requiresCompatibilities?.includes("FARGATE")||
 def.containerDefinitions?.length!==1||!x||x.name!==t.containerName||x.image!==t.repositoryUri+"@"+t.imageDigest||x.environmentFiles?.length||x.repositoryCredentials||!x.portMappings?.some(y=>y.containerPort===t.port))return false;
 const sorted=(v:[string|undefined,string|undefined][])=>v.sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
 if(digest(sorted((x.environment??[]).map(y=>[y.name,y.value])))!==digest(sorted(input.variables.map(y=>[y.key,y.value])))||
 digest(sorted((x.secrets??[]).map(y=>[y.name,y.valueFrom])))!==digest(sorted(input.secrets.map(y=>[y.key,y.targetArn+":::"+y.targetVersion]))))return false;
 for(const s of input.secrets){if(!s.targetArn.startsWith("arn:aws:secretsmanager:"+t.region+":"+t.accountId+":secret:")||!/^[A-Za-z0-9_-]{32,64}$/.test(s.targetVersion))return false;
 const v=await reader.secrets.send(new DescribeSecretCommand({SecretId:s.targetArn}),{abortSignal:AbortSignal.timeout(8000)});if(v.ARN!==s.targetArn||v.DeletedDate||!v.VersionIdsToStages||!Object.hasOwn(v.VersionIdsToStages,s.targetVersion))return false;}
 return true;
 }catch{return false;}
}
type Pair={old_operation:string;old_revision:string;mode:ExecutionMode;target_digest:string;manifest_digest:string;secret_set_digest:string;config_digest:string;provider_policy_digest:string;
 requirements_digest:string;artifact_digest:string;capsule:unknown;capsule_digest:string;review_until:string;active_receipt:string|null;source_digest:string;target:ServeTarget;manifest:unknown;commit_sha:string;service_id:string;approval:boolean;prior_receipt:string;current_receipt:string;review_version:number|null};
async function retained(tx:Sql,q:ExecutionRef,actorId:string,activeOperationId?:string){
 const [x]=await tx.query<Pair>(`select old.operation_id old_operation,old.revision_id old_revision,old.mode,old.target_digest,old.manifest_digest,old.config_digest,old.secret_set_digest,old.provider_policy_digest,
 old.source_digest,old.requirements_digest,old.artifact_digest,cap.capsule,cap.capsule_digest,old.commit_sha,old.service_id,rr.valid_until::text review_until,active.retained_approval_digest active_receipt,old_ev.native_target target,rm.manifest,old_pub.receipt_digest prior_receipt,now_pub.receipt_digest current_receipt,
 rr.version review_version,coalesce(rr.enabled and rr.reviewed_at<=clock_timestamp() and rr.valid_until>clock_timestamp(),false) approval
 from zenith_execution.requests cur join zenith_execution.publications now_pub on now_pub.operation_id=cur.operation_id
 join public.environments en on (en.workspace_id,en.project_id,en.id,en.deployed_revision_id)=(cur.workspace_id,cur.project_id,cur.environment_id,cur.revision_id)
 join public.members m on m.workspace_id=cur.workspace_id and m.id=$7 and m.role in('admin','editor')
 join zenith_execution.requests old on (old.workspace_id,old.project_id,old.environment_id,old.revision_id,old.target_digest,old.mode)=(cur.workspace_id,cur.project_id,cur.environment_id,now_pub.previous_revision_id,cur.target_digest,cur.mode)
 join zenith_execution.publications old_pub on old_pub.operation_id=old.operation_id and old.operation_id=now_pub.previous_operation_id
 join zenith_execution.serving_evidence old_ev on (old_ev.operation_id,old_ev.receipt_digest)=(old_pub.operation_id,old_pub.receipt_digest)
 join zenith_execution.restore_capsules cap on (cap.operation_id,cap.receipt_digest)=(old.operation_id,old_pub.receipt_digest)
 left join zenith_execution.requests active on active.operation_id=$8::text and active.intent='rollback' and (active.workspace_id,active.project_id,active.environment_id,active.previous_revision_id,active.rollback_from_deployment_id,active.restore_operation_id,active.restore_revision_id,active.deployment_id,active.retained_artifact_digest,active.requested_by)=(cur.workspace_id,cur.project_id,cur.environment_id,cur.revision_id,cur.deployment_id,old.operation_id,old.revision_id,en.active_deployment_id,old.artifact_digest,$7) and active.state in ('approval_pending','queued','starting','running')
 join public.revision_manifests rm on (rm.workspace_id,rm.revision_id)=(old.workspace_id,old.revision_id)
 left join zenith_execution.recovery_reviews rr on (rr.current_operation,rr.previous_operation,rr.previous_config_digest,rr.previous_secret_digest,rr.target_digest)
 =(cur.operation_id,old.operation_id,old.config_digest,old.secret_set_digest,old.target_digest)
 where (cur.workspace_id,cur.project_id,cur.environment_id,cur.deployment_id,cur.revision_id,cur.operation_id)=($1,$2,$3,$4,$5,$6)
 and old_ev.native_target->>'imageDigest'=old.artifact_digest and old_ev.native_target->>'imageDigest'=old_ev.proof->>'imageDigest'
 and old_ev.native_target->>'taskDefinitionArn'=old_ev.proof->>'taskDefinitionArn' and old_ev.native_target->>'primaryDeploymentId'=old_ev.proof->>'primaryDeploymentId'
 and old_ev.native_target->>'serviceArn'=old_ev.proof->>'serviceArn' and cur.state='verified' and old.state='verified' and ((en.active_deployment_id is null and $8::text is null) or active.operation_id=$8) and old_pub.id<now_pub.id
 and not exists(select 1 from zenith_execution.publications later join zenith_execution.requests lr on lr.operation_id=later.operation_id where (lr.workspace_id,lr.project_id,lr.environment_id)=(cur.workspace_id,cur.project_id,cur.environment_id) and later.id>now_pub.id) for share of cur,old,en,m,now_pub,old_pub,old_ev,rm`,
 [q.workspaceId,q.projectId,q.environmentId,q.deploymentId,q.revisionId,q.operationId,actorId,activeOperationId??null]);
 if(!x?.target||x.target.mode!==x.mode||digest(x.manifest)!==x.manifest_digest)return null;
 const scope={workspaceId:q.workspaceId,projectId:q.projectId,environmentId:q.environmentId},t=x.target;
 const assigned=await storedEvidence.target(tx,scope,x.mode);
 if(!assigned||assigned.target.kind!==x.mode||assigned.target.accountId!==t.accountId||assigned.target.region!==t.region||digest({target:assigned.target,witness:assigned.digest})!==x.target_digest)return null;
 const policy=x.mode==="customer-owned"?await readCustomerExecutionPolicy(tx,scope):await readManagedExecutionPolicy(tx,scope);
 if(!policy||policy.digest!==x.provider_policy_digest||policy.targetDigest!==x.target_digest)return null;
 const enrolled=await readServingProfile(tx,{...scope,mode:x.mode,targetDigest:x.target_digest,providerPolicyDigest:x.provider_policy_digest,region:t.region,accountId:t.accountId});
 const cap=capsuleSchema.safeParse(x.capsule);if(!enrolled||!cap.success||digest(cap.data)!==x.capsule_digest)return null;
 const c=cap.data;if(c.configDigest!==x.config_digest||c.secretSetDigest!==x.secret_set_digest||c.manifestDigest!==x.manifest_digest||c.requirementsDigest!==x.requirements_digest||t.imageDigest!==x.artifact_digest)return null;
 const fresh=await resolveRetainedConfigurationParts(tx,{...scope,serviceId:x.service_id,commitSha:x.commit_sha,sourceDigest:x.source_digest,manifest:x.manifest,mode:x.mode,accountId:t.accountId,region:t.region},{operationId:x.old_operation,revisionId:x.old_revision});
 if(!fresh.ok||fresh.summary.configDigest!==c.configDigest||fresh.summary.secretSetDigest!==c.secretSetDigest||fresh.summary.requirementsDigest!==c.requirementsDigest)return null;
 const {validUntil:grantExpiry,...effective}=fresh.runtime;if(digest(effective)!==digest(c.runtime))return null;
 const inputs={target:t,...c.runtime,manifestDigest:x.manifest_digest,configDigest:x.config_digest,secretSetDigest:x.secret_set_digest,revisionId:x.old_revision};
 const deadline=Math.min(Date.parse(enrolled.validUntil),Date.parse(grantExpiry),Date.parse(policy.validUntil),x.review_until?Date.parse(x.review_until):0);
 return {inputs,capsule:c,approved:x.approval,deadline,activeReceipt:x.active_receipt,readRole:{arn:enrolled.observerRoleArn,id:enrolled.observerRoleId,region:t.region,accountId:t.accountId},
  candidate:{currentOperationId:q.operationId,currentRevisionId:q.revisionId,previousOperationId:x.old_operation,previousRevisionId:x.old_revision,artifactDigest:t.imageDigest,sourceDigest:x.source_digest,manifestDigest:x.manifest_digest,
   requirementsDigest:x.requirements_digest,configDigest:x.config_digest,secretSetDigest:x.secret_set_digest,providerPolicyDigest:x.provider_policy_digest,targetDigest:x.target_digest,serviceId:x.service_id,commitSha:x.commit_sha,
   port:c.runtime.port,healthPath:c.runtime.healthPath,plainCount:c.runtime.variables.length,secretCount:c.runtime.secrets.length,externalCount:c.runtime.egress.length},
  fingerprint:digest({current:q,currentReceipt:x.current_receipt,previous:x.old_operation,previousReceipt:x.prior_receipt,revision:x.old_revision,capsule:x.capsule_digest,review:x.review_version,approved:x.approval,ingress:enrolled.generation,grant:fresh.summary.configDigest,grantExpiry})};
}
/** Read-only prerequisites for a NEW operator-approved execution; never mutates target, pointer, reservations or customer data. */
export async function assessRetainedRollback(db:Sql,q:ExecutionRef,actorId:string,read:(r:{arn:string;id:string;region:string;accountId:string},inputs:RetainedInputs)=>Promise<boolean>):Promise<RollbackPrerequisites>{
 try{const a=await db.tx(tx=>retained(tx,q,actorId));if(!a)return {state:"not-verified",code:"access-or-history-unavailable"};
 if(!a.approved)return {state:"not-verified",code:"data-review-required"};
 if(!await read(a.readRole,a.inputs))return {state:"not-verified",code:"retained-inputs-unavailable"};
 const b=await db.tx(tx=>retained(tx,q,actorId));if(!b||!b.approved||b.fingerprint!==a.fingerprint)return {state:"not-verified",code:"changed-during-check"};
 return {state:"reviewable",code:"new-deployment-approval-required",previousRevisionId:a.inputs.revisionId,checkedAt:new Date().toISOString()};
 }catch{return {state:"not-verified",code:"access-or-history-unavailable"};}
}
export type RetainedObserver=(r:{arn:string;id:string;accountId:string;region:string})=>Promise<(Reader&{close:()=>void})|null>;
type Scope={workspaceId:string;projectId:string;environmentId:string;servingRevisionId:string;previousRevisionId:string;mode:ExecutionMode;targetDigest:string;actorId:string;activeOperationId?:string};
async function exactCurrent(tx:Sql,s:Scope){
 const [r]=await tx.query<{deployment_id:string;operation_id:string}>(`select r.deployment_id,r.operation_id from zenith_execution.requests r join zenith_execution.publications p using(operation_id)
 join public.environments e on (r.workspace_id,r.project_id,r.environment_id,r.revision_id)=(e.workspace_id,e.project_id,e.id,e.deployed_revision_id)
 where (r.workspace_id,r.project_id,r.environment_id,r.revision_id,p.previous_revision_id,r.mode,r.target_digest)=($1,$2,$3,$4,$5,$6,$7) and r.state='verified'
 order by p.id desc limit 1 for share of e,p,r`,[s.workspaceId,s.projectId,s.environmentId,s.servingRevisionId,s.previousRevisionId,s.mode,s.targetDigest]);return r?{workspaceId:s.workspaceId,projectId:s.projectId,environmentId:s.environmentId,deploymentId:r.deployment_id,revisionId:s.servingRevisionId,operationId:r.operation_id}:null;
}
/** Independent observer only. The caller can supply scoped read-only SDK clients, not a pass/fail boolean, price or revision identity. */
export async function refreshRetainedRollbackEvidence(db:Sql,q:ExecutionRef,actorId:string,open:RetainedObserver,activeOperationId?:string):Promise<RollbackPrerequisites>{
 const changed={state:"not-verified" as const,code:"changed-during-check" as const};
 try{
 const start=await db.tx(async tx=>{const a=await retained(tx,q,actorId,activeOperationId);if(!a)return null;if(!a.approved)return {a,f:null};
 const f=await beginRetainedRead(tx,{current:q.operationId,previous:a.candidate.previousOperationId,fingerprint:a.fingerprint});return {a,f};});
 if(!start)return {state:"not-verified",code:"access-or-history-unavailable"};const {a,f}=start;
 if(!f)return {state:"not-verified",code:"data-review-required"};
 let confirmed=false;
 try{const client=await open(a.readRole);if(client)try{confirmed=await readRetainedRuntime(a.inputs,client);}finally{client.close();}}catch{confirmed=false;}
 return await db.tx(async tx=>{
  const b=await retained(tx,q,actorId,activeOperationId);
  if(!b?.approved||a.fingerprint!==b.fingerprint)return changed;
  const [clock]=await tx.query<{now:string}>("select clock_timestamp()::text now");
  const began=new Date(f.startedAt),now=new Date(clock.now),until=new Date(Math.min(began.getTime()+25*60_000,b.deadline));
  if(!(until>now))confirmed=false;
  if(!await settleRetainedRead(tx,f,confirmed?"verified":"withdrawn"))return changed;
  if(!confirmed){await tx.query("insert into zenith_execution.retained_withdrawals(current_operation,previous_operation,fingerprint,read_generation) values($1,$2,$3,$4::bigint)",[f.current,f.previous,f.fingerprint,f.generation]);
   return {state:"not-verified" as const,code:"retained-inputs-unavailable" as const};}
  const receipt=digest({v:"retained-native-inputs-v2",fingerprint:f.fingerprint,generation:f.generation,checkedAt:began.toISOString(),until:until.toISOString()});
  await tx.query("insert into zenith_execution.retained_checks(current_operation,previous_operation,receipt_digest,fingerprint,read_generation,reviewed_at,valid_until) values($1,$2,$3,$4,$5::bigint,$6::timestamptz,$7::timestamptz)",[f.current,f.previous,receipt,f.fingerprint,f.generation,began.toISOString(),until.toISOString()]);
  return {state:"reviewable" as const,code:"new-deployment-approval-required" as const,previousRevisionId:b.candidate.previousRevisionId,checkedAt:began.toISOString()};
 });
 }catch{return {state:"not-verified",code:"access-or-history-unavailable"};}
}
async function approved(tx:Sql,s:Scope){
 const q=await exactCurrent(tx,s);if(!q)return null;const a=await retained(tx,q,s.actorId,s.activeOperationId);if(!a?.approved||a.candidate.previousRevisionId!==s.previousRevisionId||!Number.isFinite(a.deadline)||a.deadline<=Date.now())return null;
 const [r]=await tx.query<{receipt_digest:string;valid_until:string}>(`select rc.receipt_digest,rc.valid_until::text from zenith_execution.retained_checks rc
 join zenith_execution.retained_read_fences f on (f.current_operation,f.previous_operation,f.fingerprint)=(rc.current_operation,rc.previous_operation,rc.fingerprint)
 where (rc.current_operation,rc.previous_operation,rc.fingerprint)=($1,$2,$3) and f.state='verified' and rc.read_generation<=f.generation
 and rc.reviewed_at<=clock_timestamp() and rc.valid_until>clock_timestamp()
 and not exists(select 1 from zenith_execution.retained_withdrawals wr where wr.current_operation=$1 and wr.previous_operation=$2 and wr.fingerprint=$3 and wr.read_generation>=rc.read_generation)
 and ($4::text is null or rc.receipt_digest=$4) order by rc.read_generation desc limit 1 for share of f,rc`,[q.operationId,a.candidate.previousOperationId,a.fingerprint,a.activeReceipt]);
 if(!r)return null;const until=new Date(Math.min(Date.parse(r.valid_until),a.deadline)).toISOString();
 return {capsule:a.capsule,runtime:{...a.capsule.runtime,validUntil:until},candidate:{...a.candidate,receiptDigest:r.receipt_digest,validUntil:until}};
}
export async function readRollbackCandidate(tx:Sql,s:Scope){try{return (await approved(tx,s))?.candidate??null;}catch{return null;}}
export async function readRollbackRuntimeForOperation(tx:Sql,c:StageClaim){
 try{const [r]=await tx.query<{requested_by:string;previous_revision_id:string;restore_revision_id:string;restore_operation_id:string;retained_approval_digest:string;retained_artifact_digest:string}>(`select r.requested_by,r.previous_revision_id,r.restore_revision_id,r.restore_operation_id,r.retained_approval_digest,r.retained_artifact_digest from zenith_execution.requests r
 join platform.operations op on (op.id,op.workspace_id,op.project_id,op.environment_id)=(r.operation_id,r.workspace_id,r.project_id,r.environment_id) and op.status='running' and op.fence_token=$17 and op.lease_scope='env:'||r.environment_id and op.lease_until>clock_timestamp() and op.recovery_epoch=platform.current_recovery_epoch()
 join platform.leases l on l.workspace_id=op.workspace_id and l.scope=op.lease_scope and l.fence_token=op.fence_token and l.holder='explicit:'||r.operation_id and l.released_at is null and l.expires_at>clock_timestamp()
 join zenith_execution.stage_attempts s on s.operation_id=r.operation_id and s.stage=$7 and s.generation=$8 and s.claim_id=$9 and s.state in ('claimed','uncertain') and s.lease_until>clock_timestamp() and s.lease_until=$18::timestamptz
 where (r.workspace_id,r.project_id,r.environment_id,r.operation_id,r.deployment_id,r.revision_id)=($1,$2,$3,$4,$5,$6) and r.intent='rollback' and r.state='running'
 and (r.review_digest,r.source_digest,r.target_digest,r.config_digest,r.secret_set_digest,r.provider_policy_digest,r.policy_digest) = ($10,$11,$12,$13,$14,$15,$16)
 for share of r,s,op,l`,[c.workspaceId,c.projectId,c.environmentId,c.operationId,c.deploymentId,c.revisionId,c.stage,c.generation,c.claimId,c.reviewDigest,c.sourceDigest,c.targetDigest,c.configDigest,c.secretSetDigest,c.providerPolicyDigest,c.policyDigest,c.operationFence,c.validUntil]);
 if(!r||r.previous_revision_id!==c.previousRevisionId)return null;
 const x=await approved(tx,{workspaceId:c.workspaceId,projectId:c.projectId,environmentId:c.environmentId,servingRevisionId:r.previous_revision_id,previousRevisionId:r.restore_revision_id,actorId:r.requested_by,mode:c.mode,targetDigest:c.targetDigest,activeOperationId:c.operationId});
 return x&&x.candidate.receiptDigest===r.retained_approval_digest&&x.candidate.artifactDigest===r.retained_artifact_digest&&x.candidate.previousOperationId===r.restore_operation_id&&x.candidate.requirementsDigest===c.requirementsDigest?x:null;
 }catch{return null;}
}
