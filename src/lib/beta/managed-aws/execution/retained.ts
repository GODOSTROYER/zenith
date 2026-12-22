/** Read-only bridge for a freshly approved rollback to a verified predecessor, not a new build,
 * mutable repo ref, latest tag, scraped manifest or copied success. All reads are from the worker's fenced SQL transaction. */
import type {Sql} from "@/lib/controlplane/types";
import {digest} from "@/lib/controlplane/digest";
import type {StageClaim} from "../../execution-protocol/contracts";
import {readRollbackRuntimeForOperation} from "../../trusted-release/recovery";
import type {IsolatedArtifactReceipt} from "../../isolated-artifact/contracts";
import {readQualifiedManagedContext} from "./policy";
import {approvedRelays} from "./egress";
import {tenantNamespace} from "../plan";
import type {ManagedStageProof} from "./types";
type Origin={intent:"deploy"|"rollback";operation_id:string;deployment_id:string;revision_id:string;restore_operation_id:string|null;restore_revision_id:string|null;review_digest:string};
async function previousPublished(tx:Sql,c:StageClaim,op:string,rev:string,serviceId:string,commit:string,manifestDigest:string){
 const seen=new Set<string>();for(let i=0;i<8;i++){
  if(seen.has(op)||op===c.operationId)return null;seen.add(op);
  const [r]=await tx.query<Origin>(`select q.intent,q.operation_id,q.deployment_id,q.revision_id,q.restore_operation_id,q.restore_revision_id,q.review_digest from zenith_execution.requests q
    join zenith_execution.publications p on p.operation_id=q.operation_id
    join zenith_execution.serving_evidence v on (v.receipt_digest,v.operation_id,v.artifact_digest)=(p.receipt_digest,q.operation_id,q.artifact_digest)
    where (q.workspace_id,q.project_id,q.environment_id,q.operation_id,q.revision_id,q.artifact_digest,q.source_digest,q.config_digest,q.secret_set_digest,q.requirements_digest,q.target_digest,q.provider_policy_digest,q.service_id,q.commit_sha,q.manifest_digest)
     =($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) and q.state='verified' and q.mode='zenith-managed' for share of q,p,v`,
    [c.workspaceId,c.projectId,c.environmentId,op,rev,c.artifactDigest,c.sourceDigest,c.configDigest,c.secretSetDigest,c.requirementsDigest,c.targetDigest,c.providerPolicyDigest,serviceId,commit,manifestDigest]);
  if(!r)return null;
  if(r.intent==="rollback"){if(!r.restore_operation_id||!r.restore_revision_id)return null;op=r.restore_operation_id;rev=r.restore_revision_id;continue;}
  if(r.intent!=="deploy")return null;
  const [m]=await tx.query<{evidence:ManagedStageProof,scope_digest:string,receipt_digest:string}>(`select m.evidence,m.scope_digest,m.receipt_digest from zenith_beta_managed.execution_observation m
    join zenith_execution.stage_attempts s on (m.operation_id,m.stage,m.claim_id,m.generation,m.receipt_digest)=(s.operation_id,s.stage,s.claim_id,s.generation,s.receipt_digest)
    where m.operation_id=$1 and m.stage='publish' and s.state='observed' and s.provenance='provider' for share of m,s`,[op]);
  if(!m||m.evidence.type!=="ecr-publication"||m.receipt_digest!==digest(["zenith.managed.stage-proof.v1",m.scope_digest,"publish",m.evidence]))return null;
  const a=m.evidence.artifact;
  if(a.mode!==c.mode||a.workspaceId!==c.workspaceId||a.projectId!==c.projectId||a.environmentId!==c.environmentId||a.operationId!==op||a.deploymentId!==r.deployment_id||
    a.revisionId!==rev||a.imageDigest!==c.artifactDigest||a.commitSha!==commit||a.reviewDigest!==r.review_digest||a.targetDigest!==c.targetDigest||a.builderPolicyDigest!==c.providerPolicyDigest)return null;
  return a;
 }return null;
}
export function retainedArtifactMatches(a:IsolatedArtifactReceipt,x:{account:string;region:string;tenant:string},c:StageClaim){
 const name="zenith-beta/"+x.tenant+"/web";
 return a.mode==="zenith-managed"&&a.workspaceId===c.workspaceId&&a.projectId===c.projectId&&a.environmentId===c.environmentId&&a.targetDigest===c.targetDigest&&
 a.builderPolicyDigest===c.providerPolicyDigest&&a.imageDigest===c.artifactDigest&&a.platform==="linux/amd64"&&a.accountId===x.account&&a.region===x.region&&
 a.repositoryArn==="arn:aws:ecr:"+x.region+":"+x.account+":repository/"+name&&a.repositoryUri===x.account+".dkr.ecr."+x.region+".amazonaws.com/"+name;
}
export async function readRetainedManagedContext(tx:Sql,c:StageClaim){
 if(c.mode!=="zenith-managed"||!c.rollback||!c.artifactDigest||!["provision","rollout","verify"].includes(c.stage)||c.previousRevisionId!==c.rollback.currentRevisionId)return null;
 const native=await readQualifiedManagedContext(tx,{workspaceId:c.workspaceId,projectId:c.projectId,environmentId:c.environmentId});
 if(!native||native.digest!==c.providerPolicyDigest||native.targetDigest!==c.targetDigest)return null;
 const r=await readRollbackRuntimeForOperation(tx,c);if(!r)return null;const k=r.candidate;
 if(k.previousOperationId!==c.rollback.previousOperationId||k.previousRevisionId!==c.rollback.priorRevisionId||k.currentRevisionId!==c.rollback.currentRevisionId||
 k.receiptDigest!==c.rollback.retainedReceiptDigest||k.artifactDigest!==c.artifactDigest||k.providerPolicyDigest!==c.providerPolicyDigest||k.targetDigest!==c.targetDigest||
 k.sourceDigest!==c.sourceDigest||k.requirementsDigest!==c.requirementsDigest||k.configDigest!==c.configDigest||k.secretSetDigest!==c.secretSetDigest)return null;
 const a=await previousPublished(tx,c,k.previousOperationId,k.previousRevisionId,k.serviceId,k.commitSha,k.manifestDigest),tenant=tenantNamespace(native.assignment);
 if(!a||!retainedArtifactMatches(a,{account:native.assignment.operator.managedWorkloadAccountId,region:native.assignment.operator.region,tenant},c))return null;
 const relays=approvedRelays(native.assignment,native.qualification,r.runtime.egress,c.configDigest,c.secretSetDigest);if(!relays)return null;
 return {...native,relays,artifact:a,config:r.runtime,serviceId:k.serviceId,association:c.rollback};
}
export type RetainedManagedContext=NonNullable<Awaited<ReturnType<typeof readRetainedManagedContext>>>;
