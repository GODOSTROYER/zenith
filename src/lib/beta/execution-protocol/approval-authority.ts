import type {Sql} from '@/lib/controlplane/types';
import {deny,millis,n,type Row} from './common';
import type {RequiredReview} from './contracts';

/** Separate reviewers sign one native proposal; a legacy approval, stale/reinstated enrollment,
 * superseded policy round, or consumed receipt from a different attempt cannot authorize this worker.
 * Locks cover the decision and its current membership/enrollment until the caller commits. */
export async function approvedUntil(tx:Sql,r:Row,requirement:RequiredReview|undefined,policyVersion:string,consumed:boolean){
 const need=n(r.approval_count);
 if(need!==(requirement?.requiredCount??0)||r.reviewer_role!==(requirement?.minRole??null))return deny('review_changed');
 if(!requirement)return Number.POSITIVE_INFINITY;
 const rows=await tx.query<{actor_id:string;valid_until:string}>(`select k.actor_id,least(a.expires_at,e.valid_until,o.expires_at) as valid_until
 from zenith_execution.approval_receipts k join platform.operations o on o.id=k.operation_id
 join platform.approvals a on a.id=k.approval_id and (a.workspace_id,a.operation_id,a.approver_id,a.proposal_digest,a.approval_round)=(o.workspace_id,o.id,k.actor_id,o.proposal_digest,o.approval_round)
 join public.members m on (m.workspace_id,m.id,m.version)=(o.workspace_id,k.actor_id,k.member_version)
 join zenith_execution.enrollments e on (e.workspace_id,e.actor_id,e.version)=(o.workspace_id,k.actor_id,k.enrollment_version)
 where (o.workspace_id,o.project_id,o.environment_id,o.id)=($1,$2,$3,$4) and o.principal->>'id'=$5 and k.actor_id<>$5 and e.enabled
 and a.approver->>'kind'='user' and a.approver->>'id'=k.actor_id and not(a.approver ?| array['onBehalfOf','integrationId'])
 and a.approver_role=m.role and m.role in('editor','admin') and ($6::text='editor' or m.role='admin')
 and a.decision='approve' and a.policy_version=$7 and a.recovery_epoch=platform.current_recovery_epoch() and o.recovery_epoch=a.recovery_epoch
 and (a.consumed_at is not null)=$8::boolean and least(a.expires_at,e.valid_until,o.expires_at)>clock_timestamp()
 and not exists(select 1 from platform.approvals j where (j.workspace_id,j.operation_id,j.approval_round,j.recovery_epoch)=(a.workspace_id,a.operation_id,a.approval_round,a.recovery_epoch) and j.decision='reject')
 order by k.actor_id for share of k,o,a,m,e`,[r.workspace_id,r.project_id,r.environment_id,r.operation_id,r.requested_by,requirement.minRole,policyVersion,consumed]);
 const expiry=Math.min(...rows.map(x=>millis(x.valid_until)));
 if(rows.length<need||new Set(rows.map(x=>x.actor_id)).size!==rows.length||!Number.isFinite(expiry))return deny('approval_required');
 return expiry;
}
