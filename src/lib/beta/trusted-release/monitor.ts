import {ECSClient} from "@aws-sdk/client-ecs";
import {ElasticLoadBalancingV2Client} from "@aws-sdk/client-elastic-load-balancing-v2";
import {CloudWatchLogsClient} from "@aws-sdk/client-cloudwatch-logs";
import type {Sql} from "@/lib/controlplane/types";
import {refreshRetainedRollbackEvidence} from "./recovery";
import {retainedObserverFor} from "./recovery-session";
import {digest} from "@/lib/controlplane/digest";
import type {ExecutionRef,ExecutionMode} from "../execution-protocol/contracts";
import {storedEvidence} from "../release-intake/evidence";
import {readCustomerExecutionPolicy} from "../customer-execution/policy";
import {readManagedExecutionPolicy} from "../managed-aws/execution/policy";
import {readServingProfile} from "./enrollment";
import {readAwsNativeView} from "./aws-native";
import {observerInstalled,openObserverSession,observerEndpoint} from "./observer-session";
import {pollRuntimeStreams,registerMatchingMonitorStreams} from "./journal";
import type {ServeTarget,NativeView} from "./types";
type Input={actor_id:string;previous_operation_id:string|null;target:ServeTarget;mode:ExecutionMode;target_digest:string;provider_policy_digest:string;receipt_digest:string;binding_digest:string;now:string};
async function allow(tx:Sql,q:ExecutionRef,worker:string){
 const [x]=await tx.query<Input>(`select r.requested_by actor_id,pub.previous_operation_id,x.native_target target,r.mode,r.target_digest,r.provider_policy_digest,x.receipt_digest,x.binding_digest,clock_timestamp()::text now
 from zenith_execution.requests r join zenith_execution.publications pub using(operation_id) join zenith_execution.serving_evidence x on (x.operation_id,x.receipt_digest)=(pub.operation_id,pub.receipt_digest)
 join zenith_execution.policies p on (p.workspace_id,p.project_id,p.environment_id,p.mode,p.target_digest,p.provider_policy_digest)=(r.workspace_id,r.project_id,r.environment_id,r.mode,r.target_digest,r.provider_policy_digest)
 join public.environments e on (e.workspace_id,e.project_id,e.id,e.deployed_revision_id)=(r.workspace_id,r.project_id,r.environment_id,r.revision_id)
 join public.members m on m.workspace_id=r.workspace_id and m.id=r.requested_by
 join zenith_execution.enrollments en on en.workspace_id=r.workspace_id and en.actor_id=m.id
 where (r.workspace_id,r.project_id,r.environment_id,r.deployment_id,r.revision_id,r.operation_id)=($1,$2,$3,$4,$5,$6)
 and p.worker_identity=$7 and p.enabled and p.valid_until>clock_timestamp() and e.active_deployment_id is null and r.state='verified' and m.role in ('admin','editor')
 and en.enabled and en.valid_until>clock_timestamp() and x.native_target->>'imageDigest'=r.artifact_digest and x.proof->>'taskDefinitionArn'=x.native_target->>'taskDefinitionArn' and not exists(select 1 from zenith_execution.publications newer join zenith_execution.requests nr on nr.operation_id=newer.operation_id where (nr.workspace_id,nr.project_id,nr.environment_id)=(r.workspace_id,r.project_id,r.environment_id) and newer.id>pub.id) for share of r,e,p,m,en,x,pub`,
 [q.workspaceId,q.projectId,q.environmentId,q.deploymentId,q.revisionId,q.operationId,worker]);
 if(!x?.target||x.target.mode!==x.mode)return null;const t=x.target,scope={workspaceId:q.workspaceId,projectId:q.projectId,environmentId:q.environmentId};
 const assignment=await storedEvidence.target(tx,scope,x.mode),profile=x.mode==="customer-owned"?await readCustomerExecutionPolicy(tx,scope):await readManagedExecutionPolicy(tx,scope);
 if(!assignment||assignment.target.kind!==x.mode||assignment.target.accountId!==t.accountId||assignment.target.region!==t.region||digest({target:assignment.target,witness:assignment.digest})!==x.target_digest||
 !profile||profile.digest!==x.provider_policy_digest||profile.targetDigest!==x.target_digest)return null;
 const ingress=await readServingProfile(tx,{...scope,mode:x.mode,accountId:t.accountId,region:t.region,targetDigest:x.target_digest,providerPolicyDigest:x.provider_policy_digest});
 if(!ingress||ingress.targetGroupArn!==t.targetGroupArn||t.hostname&&ingress.host!==t.hostname)return null;
 return {target:t,actorId:x.actor_id,previousOperationId:x.previous_operation_id,ingress,key:digest({r:q,t,profile:profile.digest,ingress,receipt:x.receipt_digest}),receipt:x.receipt_digest};
}
type Context=NonNullable<Awaited<ReturnType<typeof allow>>>;
/** Metric is a scoped native task membership sample; it is not another Internet serving attestation. */
export async function monitorVerifiedRelease(db:Sql,q:ExecutionRef,worker:string,transport:(c:Context)=>Promise<{read():Promise<NativeView|null>;logs:CloudWatchLogsClient;close():void}|null>){
 try{const c=await db.tx(tx=>allow(tx,q,worker));if(!c)return false;const pipe=await transport(c);if(!pipe)return false;
 try{
 const v=await pipe.read(),at=new Date();const accepted=await db.tx(async tx=>{const fresh=await allow(tx,q,worker);if(!fresh||fresh.key!==c.key)return false;
 const matching=!!v&&v.desired>0&&v.targets.length===v.desired&&v.taskDefinitionArn===c.target.taskDefinitionArn&&v.deploymentId===c.target.primaryDeploymentId;
 await tx.query(`insert into zenith_execution.monitor_samples(operation_id,sample_minute,receipt_digest,recorded_at,state,task_count) values
 ($1,date_trunc('minute',clock_timestamp()),$2,clock_timestamp(),$3,$4) on conflict do nothing`,[q.operationId,c.receipt,matching?"matching-task-set":"unconfirmed",matching?v!.desired:null]);
 if(matching)await registerMatchingMonitorStreams(tx,q,c.target,c.ingress,v!,at);return true;});
 if(!accepted)return false;await pollRuntimeStreams(db,q,pipe.logs,async tx=>{const fresh=await allow(tx,q,worker);return fresh?.key===c.key?c.target:null;});return true;
 }finally{pipe.close();}}catch{return false;}
}
export async function monitorVerifiedReleasesOnce(db:Sql,worker:string){
 if(process.env.ZENITH_EXECUTION_OBSERVER_MONITOR!=="enabled"||!await observerInstalled()||!/^[A-Za-z0-9._:-]{1,128}$/.test(worker))return 0;
 const rows=await db.query<ExecutionRef>(`select r.workspace_id "workspaceId",r.project_id "projectId",r.environment_id "environmentId",r.deployment_id "deploymentId",r.revision_id "revisionId",r.operation_id "operationId"
 from zenith_execution.requests r join zenith_execution.policies p using(workspace_id,project_id,environment_id,mode)
 join public.environments e on (e.workspace_id,e.project_id,e.id,e.deployed_revision_id)=(r.workspace_id,r.project_id,r.environment_id,r.revision_id)
 left join lateral(select max(recorded_at) as latest from zenith_execution.monitor_samples where operation_id=r.operation_id)m on true
 where r.state='verified' and p.enabled and p.valid_until>clock_timestamp() and p.worker_identity=$1 and e.active_deployment_id is null
 and (m.latest is null or m.latest<clock_timestamp()-interval '60 seconds') order by m.latest nulls first,r.operation_id limit 8`,[worker]);
 let verified=0;for(const q of rows)if(await monitorVerifiedRelease(db,q,worker,async c=>{
 const role=c.ingress,auth=await openObserverSession({roleArn:role.observerRoleArn,roleId:role.observerRoleId,accountId:c.target.accountId,region:c.target.region},"zenith-monitor-"+digest(q).slice(0,24));if(!auth)return null;
 const region=c.target.region,cfg={credentials:auth,maxAttempts:2},ecs=new ECSClient({...cfg,...observerEndpoint(region,"ecs")}),elb=new ElasticLoadBalancingV2Client({...cfg,...observerEndpoint(region,"elasticloadbalancing")}),logs=new CloudWatchLogsClient({...cfg,...observerEndpoint(region,"logs")});
 return {read:()=>readAwsNativeView(ecs,elb,c),logs,close(){ecs.destroy();elb.destroy();logs.destroy();}};
 })){
  verified++;
  if(process.env.ZENITH_EXECUTION_RETAINED_PREFLIGHT==="enabled"){
   const candidate=await db.tx(async tx=>{const authorized=await allow(tx,q,worker);if(!authorized?.previousOperationId)return null;
    const [ready]=await tx.query<{needed:boolean}>(`select exists(select 1 from zenith_execution.recovery_reviews v where v.current_operation=$1 and v.previous_operation=$2 and v.enabled and v.reviewed_at<=clock_timestamp() and v.valid_until>clock_timestamp())
    and not exists(select 1 from zenith_execution.retained_checks z join zenith_execution.retained_read_fences f on (f.current_operation,f.previous_operation,f.fingerprint)=(z.current_operation,z.previous_operation,z.fingerprint) and f.state='verified' and z.read_generation<=f.generation where z.current_operation=$1 and z.previous_operation=$2 and z.valid_until>clock_timestamp()+interval '12 minutes' and not exists(select 1 from zenith_execution.retained_withdrawals n where n.current_operation=z.current_operation and n.previous_operation=z.previous_operation and n.fingerprint=z.fingerprint and n.read_generation>=z.read_generation))
    and not exists(select 1 from zenith_execution.retained_withdrawals n where n.current_operation=$1 and n.previous_operation=$2 and n.observed_at>clock_timestamp()-interval '3 minutes') needed`,[q.operationId,authorized.previousOperationId]);return ready?.needed?authorized.actorId:null;});
   if(candidate)await refreshRetainedRollbackEvidence(db,q,candidate,retainedObserverFor(q));
  }
 }return verified;
}
/** Explicit local retention only: no provider call or deletion of serving/attempt/capsule evidence. */
export async function pruneExpiredOperationalTelemetry(db:Sql,worker:string){
 if(!/^[A-Za-z0-9._:-]{1,128}$/.test(worker))return {entries:0,samples:0};
 return db.tx(async tx=>{const events=await tx.query(`with batch as(select l.seq from zenith_execution.provider_lines l join zenith_execution.requests r using(operation_id)
 join zenith_execution.policies p using(workspace_id,project_id,environment_id,mode) where l.at<clock_timestamp()-interval '7 days' and p.worker_identity=$1 order by l.at limit 500 for update of l skip locked)
 delete from zenith_execution.provider_lines l using batch where l.seq=batch.seq returning 1`,[worker]);
 const metrics=await tx.query(`with batch as(select l.operation_id,l.sample_minute from zenith_execution.monitor_samples l join zenith_execution.requests r using(operation_id)
 join zenith_execution.policies p using(workspace_id,project_id,environment_id,mode) where l.recorded_at<clock_timestamp()-interval '7 days' and p.worker_identity=$1 order by l.recorded_at limit 500 for update of l skip locked)
 delete from zenith_execution.monitor_samples l using batch where(l.operation_id,l.sample_minute)=(batch.operation_id,batch.sample_minute) returning 1`,[worker]);return {entries:events.length,samples:metrics.length};});
}
