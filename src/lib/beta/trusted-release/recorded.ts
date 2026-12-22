import type {Sql} from "@/lib/controlplane/types";
import {STAGES,type ExecutionRef,type ExecutionMode,type ExecutionState} from "../execution-protocol/contracts";
import {readTeardownAssessment} from "./cleanup";
import {readProviderJournal} from "./journal";
export async function recordedRelease(db:Sql,s:{workspaceId:string;actorId:string;role:string},q:ExecutionRef,source:"build"|"runtime",after:number){
 if(s.workspaceId!==q.workspaceId||!["viewer","editor","admin"].includes(s.role))return null;
 return db.tx(async tx=>{
 const args=[q.workspaceId,q.projectId,q.environmentId,q.deploymentId,q.revisionId,q.operationId,s.actorId,s.role];
 const [r]=await tx.query<{mode:ExecutionMode;intent:"deploy"|"rollback";state:ExecutionState;current:string|null;prior:string|null;verified_at:string|null;host:string|null;eligible_reviewer:boolean;previous_capsule:boolean;is_current:boolean}>(`select r.mode,coalesce(to_jsonb(r)->>'intent','deploy') intent,r.state,(m.id<>r.requested_by and m.role in('editor','admin')) eligible_reviewer,e.deployed_revision_id current,r.previous_revision_id prior,
 p.published_at::text verified_at,case when p.id is not null and x.proof->>'host' is not null then x.proof->>'host' end host,
 exists(select 1 from zenith_execution.publications op join zenith_execution.requests old using(operation_id) join zenith_execution.restore_capsules sc on (sc.operation_id,sc.receipt_digest)=(op.operation_id,op.receipt_digest) where (old.workspace_id,old.project_id,old.environment_id,old.revision_id,old.mode,old.target_digest,old.operation_id)
 =(r.workspace_id,r.project_id,r.environment_id,r.previous_revision_id,r.mode,r.target_digest,p.previous_operation_id)) previous_capsule, p.operation_id=(select p2.operation_id from zenith_execution.publications p2 join zenith_execution.requests r2 on r2.operation_id=p2.operation_id where (r2.workspace_id,r2.project_id,r2.environment_id)=(r.workspace_id,r.project_id,r.environment_id) order by p2.id desc limit 1) is_current
 from zenith_execution.requests r join public.members m on m.workspace_id=r.workspace_id and m.id=$7 and m.role=$8
 join public.environments e on (e.workspace_id,e.project_id,e.id)=(r.workspace_id,r.project_id,r.environment_id)
 join public.deployments d on (d.workspace_id,d.project_id,d.environment_id,d.revision_id,d.id)=(r.workspace_id,r.project_id,r.environment_id,r.revision_id,r.deployment_id)
 left join zenith_execution.publications p on p.operation_id=r.operation_id
 left join zenith_execution.serving_evidence x on (x.operation_id,x.receipt_digest)=(p.operation_id,p.receipt_digest)
 where (r.workspace_id,r.project_id,r.environment_id,r.deployment_id,r.revision_id,r.operation_id)=($1,$2,$3,$4,$5,$6)
 and d.data->>'executionProtocol'='explicit-v1' and d.data->>'operationId'=r.operation_id for share of m,e,d,r`,args);
 if(!r)return null;
 const stages=await tx.query<{stage:typeof STAGES[number];state:"claimed"|"observed"|"uncertain";provenance:string|null}>("select stage,state,to_jsonb(a)->>'provenance' provenance from zenith_execution.stage_attempts a where operation_id=$1",[q.operationId]);
 const journal=await readProviderJournal(tx,s,q,source,after);if(!journal)return null;
 const cleanup=await readTeardownAssessment(tx,q,s);if(!cleanup)return null;
 const [sample]=await tx.query<{state:"matching-task-set"|"unconfirmed";task_count:number|null;at:string}>("select sample.state,sample.task_count,sample.recorded_at::text at from zenith_execution.monitor_samples sample join zenith_execution.publications p on (p.operation_id,p.receipt_digest)=(sample.operation_id,sample.receipt_digest) where sample.operation_id=$1 and sample.recorded_at>=clock_timestamp()-interval '7 days' order by sample.recorded_at desc limit 1",[q.operationId]);
 const monitoring=sample?{state:sample.state,count:sample.task_count,at:new Date(sample.at).toISOString()}:null;
 const verified=r.state==="verified"&&r.verified_at&&r.host&&/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(r.host);
 return {mode:r.mode,intent:r.intent,state:r.state,canReviewApproval:String(r.state)==="approval_pending"&&r.eligible_reviewer,steps:STAGES.map(stage=>{const found=stages.find(x=>x.stage===stage);return {stage,state:found?.state??("not-started" as const),retained:found?.provenance==="retained"&&found.state==="observed"&&r.intent==="rollback"&&(stage==="build"||stage==="publish")};}),
 serving:verified?{state:r.is_current&&r.current===q.revisionId?"last-verified" as const:"historical" as const,observedAt:new Date(r.verified_at!).toISOString(),...(r.is_current&&r.current===q.revisionId?{url:"https://"+r.host}:{})}:{state:"unverified" as const},
 recovery:r.previous_capsule?"retained-recheck-required" as const:r.prior?"prior-not-proven" as const:"no-predecessor" as const,cleanup,monitoring,journal};
 });
}
