import type {Sql} from '@/lib/controlplane/types';
import {digest} from '@/lib/controlplane/digest';
import {approvedUntil} from './approval-authority';
import {record} from '@/lib/controlplane/db/repos/approvals';
import * as operations from '@/lib/controlplane/db/repos/operations';
import type {ExecutionSubject,ExecutionScope} from './contracts';
import {dbNow,deny,hash,id,member,millis,n,run,scoped,type Row} from './common';
import {capture,lockBudgets} from './authority';
import {asReview,receipt,touch} from './intake';
type ApprovalQuery=ExecutionScope&{operationId:string};
async function pending(tx:Sql,s:ExecutionSubject,q:ApprovalQuery){
 scoped(s,q);if(!id(q.operationId))return deny('invalid_input');
 const reviewer=await member(tx,s);
 const [r]=await tx.query<Row>(`select * from zenith_execution.requests where (workspace_id,project_id,environment_id,operation_id)=($1,$2,$3,$4) and state='approval_pending' and requested_by<>$5 and valid_until>clock_timestamp() for update`,[s.workspaceId,q.projectId,q.environmentId,q.operationId,s.actorId]);
 if(!r||!id(r.requested_by)||reviewer.role!=='admin'&&reviewer.role!=='editor'||r.reviewer_role==='admin'&&reviewer.role!=='admin')return deny('denied');
 const [enrolled]=await tx.query<Row>('select version,valid_until from zenith_execution.enrollments where workspace_id=$1 and actor_id=$2 and enabled and valid_until>clock_timestamp() for share',[s.workspaceId,s.actorId]);
 if(!enrolled)return deny('denied');
 const b=await lockBudgets(tx,s.workspaceId),c=await capture(tx,{workspaceId:s.workspaceId,actorId:r.requested_by},q,b,r),rule=c.policyEvaluation.summary;
 if(!rule||r.approval_count!==rule.requiredCount||r.reviewer_role!==rule.minRole)return deny('review_changed');
 const [op]=await tx.query<{id:string;approvalRound:number;proposalDigest:string;expiresAt:string}>(`select id,approval_round as "approvalRound",proposal_digest as "proposalDigest",expires_at as "expiresAt" from platform.operations
 where (workspace_id,project_id,environment_id,id)=($1,$2,$3,$4) and status='awaiting_approval' and approval_required and principal->>'kind'='user' and principal->>'id'=$5
 and proposal->'input'->>'executionProtocol'='explicit-v1' and proposal->'input'->>'reviewDigest'=$6 and recovery_epoch=platform.current_recovery_epoch() for share`,
 [s.workspaceId,q.projectId,q.environmentId,q.operationId,r.requested_by,r.review_digest]);
 if(!op||!Number.isInteger(op.approvalRound)||op.approvalRound<0)return deny('denied');
 const now=await dbNow(tx),expiry=Math.min(c.expiry,millis(enrolled.valid_until),millis(op.expiresAt)),reviewUntil=Math.min(expiry,(Math.floor(now/600000)+1)*600000);
 if(!Number.isFinite(reviewUntil)||reviewUntil<=now||n(enrolled.version)<1||n(reviewer.version)<1)return deny('denied');
 const token=digest({format:'zenith.execution.approval-review.v1',reviewDigest:c.reviewDigest,operationId:op.id,proposalDigest:op.proposalDigest,round:op.approvalRound,reviewer:s.actorId,memberVersion:reviewer.version,enrollmentVersion:enrolled.version,role:reviewer.role,reviewUntil});
 return {r,c,rule,reviewer,op,enrolled,token,reviewUntil,expiry,role:reviewer.role as 'admin'|'editor'};
}
export function reviewExecutionApproval(db:Sql,s:ExecutionSubject,q:ApprovalQuery){return run(db,false,async tx=>{
 const {r,c,token,reviewUntil}=await pending(tx,s,q);return {...asReview(c),executionReviewToken:token,validUntil:new Date(reviewUntil).toISOString(),operationId:q.operationId,requestId:String(r.request_id),deploymentId:String(r.deployment_id),revisionId:String(r.revision_id)};
});}
export function approveExecutionRequest(db:Sql,s:ExecutionSubject,q:ApprovalQuery&{executionReviewToken:string}){return run(db,true,async tx=>{
 scoped(s,q);if(!id(q.operationId)||!hash(q.executionReviewToken))return deny('invalid_input');await member(tx,s);
 // Commit acknowledgments can be lost. Repeat only the durable receipt for this exact human, scope and reviewer token.
 // The explicit row lock serializes two simultaneous confirmations; this path never signs, requeues or performs a provider effect.
 const [prior]=await tx.query<Row>('select * from zenith_execution.requests where (workspace_id,project_id,environment_id,operation_id)=($1,$2,$3,$4) and requested_by<>$5 for update',[s.workspaceId,q.projectId,q.environmentId,q.operationId,s.actorId]);
 if(!prior)return deny('denied');
 const [saved]=await tx.query(`select 1 from zenith_execution.approval_receipts k
 join public.members m on (m.workspace_id,m.id,m.version)=($1,k.actor_id,k.member_version)
 join zenith_execution.enrollments e on (e.workspace_id,e.actor_id,e.version)=($1,k.actor_id,k.enrollment_version)
 join platform.approvals a on (a.id,a.workspace_id,a.operation_id,a.approver_id,a.approver_role)=(k.approval_id,$1,k.operation_id,k.actor_id,m.role)
 where (k.operation_id,k.actor_id,k.review_token)=($2,$3,$4) and a.decision='approve' and m.role in('admin','editor')
 and e.enabled and e.valid_until>clock_timestamp() for share of k,m,e,a`,[s.workspaceId,q.operationId,s.actorId,q.executionReviewToken]);
 if(saved)return receipt(prior);
 const {r,c,rule,role,op,reviewer,enrolled,token,expiry}=await pending(tx,s,q);if(token!==q.executionReviewToken)return deny('review_changed');
 const ttl=Math.min(3600000,Math.floor(expiry-await dbNow(tx)));if(ttl<1000)return deny('review_changed');
 const a=await record(tx,{workspaceId:s.workspaceId,operationId:q.operationId,approver:{kind:'user',id:s.actorId,name:'Workspace reviewer'},approverRole:role,decision:'approve',proposalDigest:op.proposalDigest,
 policyVersion:c.policyEvaluation.evaluation.evaluated.policyVersion,expectedApprovalRound:op.approvalRound,ttlMs:ttl});
 await tx.query('insert into zenith_execution.approval_receipts(operation_id,approval_id,actor_id,member_version,enrollment_version,review_token) values($1,$2,$3,$4,$5,$6)',[q.operationId,a.approval.id,s.actorId,reviewer.version,enrolled.version,token]);
 if(a.operation.status!=='approved')return receipt(r);
 await approvedUntil(tx,r,rule,c.policyEvaluation.evaluation.evaluated.policyVersion,false);
 if(!await operations.transition(tx,{workspaceId:s.workspaceId,id:q.operationId,from:['approved'],to:'queued'}))return deny('unconfirmed');
 const [updated]=await tx.query<Row>("update zenith_execution.requests set state='queued',updated_at=clock_timestamp() where operation_id=$1 and state='approval_pending' returning *",[q.operationId]);
 const dep=await tx.query("update public.deployments set status='planning',updated_at=clock_timestamp(),version=version+1,data=jsonb_set(data,'{changeSummary}',to_jsonb('Approved and queued'::text)) where workspace_id=$1 and project_id=$2 and environment_id=$3 and id=$4 and status='awaiting_approval' and data->>'operationId'=$5 returning id",[s.workspaceId,q.projectId,q.environmentId,r.deployment_id,q.operationId]);
 if(!updated||dep.length!==1)return deny('unconfirmed');await touch(tx,s.workspaceId,q.projectId);return receipt(updated);
});}
