import {digest} from "@/lib/controlplane/digest";
import type {Sql} from "@/lib/controlplane/types";
import type {StageClaim,StageOutcome,ExecutionStage} from "../../execution-protocol/contracts";
import {readManagedExecutionPolicy,readQualifiedManagedContext} from "./policy";
import {type ManagedStageProof,type RuntimeTarget,refDigest} from "./types";
import {readRetainedManagedContext} from "./retained";
import {readAuthorizedStage} from "../../execution-protocol/stages";

const expected={build:"isolated-build",publish:"ecr-publication",provision:"registered-definition",rollout:"observed-rollout"} as const;
const supported=(s:ExecutionStage):s is keyof typeof expected=>s!=="verify";
const evidenceHash=(c:StageClaim,s:string,e:ManagedStageProof)=>digest(["zenith.managed.stage-proof.v1",refDigest(c),s,e]);
export async function readPreviouslyObserved(tx:Sql,c:StageClaim,stage:keyof typeof expected){
 if(c.mode!=="zenith-managed")return null;
 const r=await tx.query<{evidence:ManagedStageProof,receipt_digest:string}>(`select m.evidence,m.receipt_digest from zenith_beta_managed.execution_observation m
 join zenith_execution.stage_attempts s on (s.operation_id,s.stage,s.claim_id,s.generation)=(m.operation_id,m.stage,m.claim_id,m.generation)
 where m.operation_id=$1 and m.stage=$2 and m.scope_digest=$3 and (s.state='observed' and s.receipt_digest=m.receipt_digest or s.claim_id=$4::uuid and s.stage=$5 and s.generation=$6) for share of m,s`,
 [c.operationId,stage,refDigest(c),c.claimId,c.stage,c.generation]);
 const e=r[0]?.evidence;return r.length===1&&e&&e.type===expected[stage]&&r[0].receipt_digest===evidenceHash(c,stage,e)?{evidence:e,digest:r[0].receipt_digest}:null;
}
/** Only called after the stage adapter verified independent native observations; no public route/grant. */
export async function recordManagedObservation(tx:Sql,c:StageClaim,e:ManagedStageProof):Promise<StageOutcome>{
 if(c.mode!=="zenith-managed"||!supported(c.stage)||e.type!==expected[c.stage]||!await readAuthorizedStage(tx,c))return {kind:"refused"};
 const receipt=evidenceHash(c,c.stage,e);
 await tx.query(`insert into zenith_beta_managed.execution_observation(operation_id,stage,claim_id,generation,scope_digest,receipt_digest,evidence)
 values($1,$2,$3::uuid,$4,$5,$6,$7::text::jsonb) on conflict(operation_id,stage) do nothing`,[c.operationId,c.stage,c.claimId,c.generation,refDigest(c),receipt,JSON.stringify(e)]);
 const r=await readPreviouslyObserved(tx,c,c.stage);
 if(!r||r.digest!==receipt)return {kind:"unknown"};
 return {kind:"observed",receiptDigest:r.digest,...(e.type==="ecr-publication"?{artifactDigest:e.artifact.imageDigest}:{})};
}
export async function verifyManagedStageReceipt(tx:Sql,c:StageClaim,receiptDigest:string,artifactDigest?:string):Promise<boolean>{
 if(c.mode!=="zenith-managed"||!supported(c.stage)||!await readAuthorizedStage(tx,c))return false;
 const p=await readManagedExecutionPolicy(tx,{workspaceId:c.workspaceId,projectId:c.projectId,environmentId:c.environmentId});
 if(!p||p.digest!==c.providerPolicyDigest||p.targetDigest!==c.targetDigest)return false;
 const r=await readPreviouslyObserved(tx,c,c.stage);
 if(!r||r.digest!==receiptDigest)return false;
 return r.evidence.type==="ecr-publication"?typeof artifactDigest==="string"&&r.evidence.artifact.imageDigest===artifactDigest:artifactDigest===undefined;
}
export async function readManagedServeTarget(tx:Sql,c:StageClaim):Promise<RuntimeTarget|null>{
 if(c.mode!=="zenith-managed"||c.stage!=="verify"||!c.artifactDigest||!await readAuthorizedStage(tx,c))return null;
 const r=await readPreviouslyObserved(tx,c,"rollout");if(r?.evidence.type!=="observed-rollout")return null;
 const p=c.rollback?null:(await readPreviouslyObserved(tx,c,"publish"))?.evidence;
 const a=c.rollback?(await readRetainedManagedContext(tx,c))?.artifact:p?.type==="ecr-publication"?p.artifact:null;
 const v=r.evidence.target;return a&&v.imageDigest===c.artifactDigest&&a.imageDigest===v.imageDigest&&v.repositoryUri===a.repositoryUri&&v.accountId===a.accountId&&v.region===a.region?v:null;
}

export async function readManagedBuildLogLocator(tx:Sql,c:StageClaim){
 if(c.mode!=="zenith-managed"||!await readAuthorizedStage(tx,c))return null;
 const profile=await readQualifiedManagedContext(tx,{workspaceId:c.workspaceId,projectId:c.projectId,environmentId:c.environmentId}),r=await readPreviouslyObserved(tx,c,"build");
 if(!profile||profile.digest!==c.providerPolicyDigest||r?.evidence.type!=="isolated-build"||!r.evidence.logSeal)return null;
 const e=r.evidence;return {jobId:e.jobId,...e.logSeal,logSeal:e.logSeal,observedAt:e.observedAt,accountId:profile.assignment.operator.managedWorkloadAccountId,region:profile.assignment.operator.region};
}
