/** Separate workflow type; changing existing deploy ordering would break replay of outstanding historical runs. */
import {proxyActivities,sleep} from '@temporalio/workflow';
import type {ExecutionRef,ExecutionStage} from '../types';
export interface ExplicitReleaseActivities{
 advanceExplicitRelease(input:{ref:ExecutionRef;stage:ExecutionStage}):Promise<'observed'|'retained'|'pending'|'reconciliation_required'>;
 markExplicitReconciliation(input:{ref:ExecutionRef}):Promise<void>;
}
/** The only potentially mutating call uses a permanent DB send-claim; a redelivery/retry can only observe. */
export async function explicitAwsReleaseWorkflow(ref:ExecutionRef):Promise<{operationId:string;state:'verified'|'reconciliation_required'}>{
 const a=proxyActivities<ExplicitReleaseActivities>({startToCloseTimeout:'2 minutes',retry:{maximumAttempts:1}});
 const steps=['build','publish','provision','rollout','verify'] as const;
 try{for(const stage of steps){
  let observed=false;
  for(let i=0;i<120;i++){
   // An activity timeout may follow an already accepted effect. Re-enter the durable DB claim: only an already-issued claim can be observed.
   let result:'observed'|'retained'|'pending'|'reconciliation_required'='pending';try{result=await a.advanceExplicitRelease({ref,stage});}catch{/* bounded observation retry */}if(result==='observed'||(result==='retained'&&(stage==='build'||stage==='publish'))){observed=true;break;}
   if(result==='reconciliation_required')break;await sleep('10 seconds');}
  if(!observed){await a.markExplicitReconciliation({ref});return {operationId:ref.operationId,state:'reconciliation_required'};}
 }}catch{try{await a.markExplicitReconciliation({ref});}catch{/* durable unresolved reservation remains; the relay checks staleness */}return {operationId:ref.operationId,state:'reconciliation_required'};}
 return {operationId:ref.operationId,state:'verified'};
}
