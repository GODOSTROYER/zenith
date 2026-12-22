/** An identity/fence for independently verifying this operation, never a bearer capability. */
export type ExecutionMode='customer-owned'|'zenith-managed';
export type ExecutionState='approval_pending'|'queued'|'starting'|'running'|'reconciliation_required'|'verified'|'cancelled';
export const STAGES=['build','publish','provision','rollout','verify'] as const;
export type ExecutionStage=typeof STAGES[number];
export type ExecutionSubject={workspaceId:string;actorId:string};
export type ExecutionScope={projectId:string;environmentId:string};
export type ExecutionIntentScope=ExecutionScope&{intent?:'deploy'|'rollback';currentDeploymentId?:string;priorRevisionId?:string};
export type RollbackSummary={currentDeploymentId:string;currentRevisionId:string;priorRevisionId:string};
export type RollbackLineage=RollbackSummary&{previousOperationId:string;retainedReceiptDigest:string};
export interface ExecutionRef extends ExecutionScope {workspaceId:string;operationId:string;deploymentId:string;revisionId:string}
export interface StageClaim extends ExecutionRef {
 rollback?:RollbackLineage;mode:ExecutionMode;stage:ExecutionStage;generation:number;claimId:string;operationFence:number;
 reviewDigest:string;sourceDigest:string;targetDigest:string;requirementsDigest:string;configDigest:string;secretSetDigest:string;policyDigest:string;providerPolicyDigest:string;
 validUntil:string;previousRevisionId:string|null;artifactDigest:string|null;
}
/** Observed is an index into independently captured evidence, NOT a self-authenticating assertion. */
export type StageOutcome={kind:'observed';receiptDigest:string;artifactDigest?:string}|{kind:'unchanged'|'unknown'|'refused'};
export interface ExecutionStageAdapter{execute(claim:StageClaim):Promise<StageOutcome>;observe(claim:StageClaim):Promise<StageOutcome>}
export type ExecutionFailureCode='invalid_input'|'rollback_unavailable'|'denied'|'not_enrolled'|'policy_unavailable'|'source_unavailable'|'target_unavailable'|'configuration_unavailable'|'source_requirements_unavailable'|'unsupported_requirements'|'secret_binding_unavailable'|'egress_unavailable'|'approval_required'|'quota_exhausted'|'environment_busy'|'review_changed'|'unconfirmed'|'unavailable'|'needs_reconciliation';
export type ExecutionFailure={ok:false;code:ExecutionFailureCode};
export type RequiredReview={requiredCount:number;minRole:'editor'|'admin';separateReviewer:true};
export type ReviewSummary={approval?:RequiredReview;rollback?:RollbackSummary;mode:ExecutionMode;region:string;source:{commitSha:string;serviceId:string};previousRevisionId:string|null;upperCostMilliUsd:number;validUntil:string};
export type ExecutionReview={ok:true;executionReviewToken:string;configuration:{port:number;healthPath:string;plainCount:number;secretCount:number;externalCount:number}}&ReviewSummary;
export type ExecutionReceipt={ok:true;operationId:string;requestId:string;deploymentId:string;revisionId:string;state:ExecutionState}&ReviewSummary;
