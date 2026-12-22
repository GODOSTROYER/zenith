/** Isolated operator seed helper ONLY. Never used at runtime, never seeds a production store. */
import type {Sql} from '@/lib/controlplane/types';
import type {ExecutionMode} from '@/lib/beta/execution-protocol/contracts';
export async function seedExecutionFixtureAuthority(db:Sql,s:{workspaceId:string;actorId:string;projectId:string;environmentId:string;mode:ExecutionMode;providerPolicyDigest:string;targetDigest:string;workerIdentity:string;temporalNamespace:string;endpointDigest:string;globalSlots?:number;workspaceSlots?:number}){
 if(process.env.NODE_ENV!=='test')throw Error('Test fixture only');
 for(const [dimension,key,slots] of [['global','all',s.globalSlots??16],['workspace',s.workspaceId,s.workspaceSlots??1]] as const){
  await db.query(`insert into zenith_execution.budgets(dimension,key,version,enabled,build_slots,runtime_tasks,exposure_milli_usd,valid_until)
  values($1,$2,1,true,$3,$4,$5,clock_timestamp()+interval '1 hour') on conflict do nothing`,[dimension,key,slots,slots*2,slots*1000]);
 }
 await db.query(`insert into zenith_execution.enrollments(workspace_id,actor_id,version,enabled,valid_until) values($1,$2,1,true,clock_timestamp()+interval '1 hour') on conflict do nothing`,[s.workspaceId,s.actorId]);
 await db.query(`insert into zenith_execution.policies(workspace_id,project_id,environment_id,mode,version,enabled,provider_policy_digest,target_digest,upper_cost_milli_usd,worker_identity,temporal_namespace,endpoint_digest,task_queue,valid_until)
 values($1,$2,$3,$4,1,true,$5,$6,1000,$7,$8,$9,'zenith-execution',clock_timestamp()+interval '1 hour')`,[s.workspaceId,s.projectId,s.environmentId,s.mode,s.providerPolicyDigest,s.targetDigest,s.workerIdentity,s.temporalNamespace,s.endpointDigest]);
}
