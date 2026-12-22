import type {Sql} from "@/lib/controlplane/types";
import {digest} from "@/lib/controlplane/digest";
import type {StageClaim} from "./execution-protocol/contracts";
import {verifyIsolatedStageReceipt} from "./isolated-artifact/evidence";
import {verifyCustomerStageReceipt} from "./customer-execution/evidence";
import {verifyManagedStageReceipt} from "./managed-aws/execution/evidence";
import {servingAuthority} from "./trusted-release/authority";
import {bindingDigest,scopeDigest} from "./trusted-release/observer";
import type {ServingProof} from "./trusted-release/types";
/** Native stage settlement only, inside the caller's db transaction. Never callable from a web route or as a generic outcome. */
export async function verifyExecutionStageReceipt(tx:Sql,c:StageClaim,receipt:string,artifact?:string):Promise<boolean>{
 if(!/^[a-f0-9]{64}$/.test(receipt))return false;
 if(c.stage==="build"||c.stage==="publish")return verifyIsolatedStageReceipt(tx,c,receipt,artifact);
 if(c.stage==="provision"||c.stage==="rollout")return c.mode==="customer-owned"?verifyCustomerStageReceipt(tx,c,receipt,artifact):verifyManagedStageReceipt(tx,c,receipt,artifact);
 if(c.stage!=="verify"||!c.artifactDigest||artifact&&artifact!==c.artifactDigest)return false;
 const b=await servingAuthority(tx,c);if(!b)return false;
 const a=[c.workspaceId,c.projectId,c.environmentId,c.deploymentId,c.revisionId,c.operationId,c.claimId,c.generation,c.operationFence,c.reviewDigest,c.artifactDigest,bindingDigest(b),receipt];
 const [row]=await tx.query<{proof:ServingProof}>(`select e.proof from zenith_execution.serving_evidence e join zenith_execution.ingress_probes j using(operation_id,claim_id,generation,binding_digest)
 where (e.workspace_id,e.project_id,e.environment_id,e.deployment_id,e.revision_id,e.operation_id,e.claim_id,e.generation,e.operation_fence,e.review_digest,e.artifact_digest,e.binding_digest,e.receipt_digest)=($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
 and e.observed_at>clock_timestamp()-interval '90 seconds' and j.sampled_at>clock_timestamp()-interval '15 minutes' for share of e,j`,a);
 if(!row)return false;const {receiptDigest,...proof}=row.proof;
 if(receiptDigest!==receipt||digest({v:"trusted-serving-v1",proof})!==receipt||proof.scopeDigest!==scopeDigest(b)||proof.bindingDigest!==bindingDigest(b)||proof.imageDigest!==c.artifactDigest||
 proof.configDigest!==c.configDigest||proof.secretSetDigest!==c.secretSetDigest||proof.host!==b.ingress.host||proof.taskDefinitionArn!==b.target.taskDefinitionArn||proof.primaryDeploymentId!==b.target.primaryDeploymentId)return false;
 const [published]=await tx.query<{ok:boolean}>("select zenith_execution.publish_verified($1,$2,$3,$4,$5,$6,$7::uuid,$8::int,$9::bigint,$10,$11) ok", [c.workspaceId,c.projectId,c.environmentId,c.deploymentId,c.revisionId,c.operationId,c.claimId,c.generation,c.operationFence,bindingDigest(b),receipt]);
 return published?.ok===true;
}
