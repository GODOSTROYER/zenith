/** Isolated nested native transactions, after the two publications have actually
 * been observed. All test-policy changes, additional request and reservations
 * are rolled back. Never submits an approval, changes the serving target, or
 * manipulates an execution state to make it appear pending. */
import {randomUUID} from "node:crypto";
import {expect} from "vitest";
import type {Sql} from "@/lib/controlplane/types";
import {getEnvironmentSettings,putEnvironmentSettings} from "@/lib/controlplane/db/repos/settings";
import {requestExecution,reviewExecutionRequest,reviewExecutionApproval} from "@/lib/beta/execution-protocol";
import {readRollbackCandidate,refreshRetainedRollbackEvidence,type RetainedObserver} from "@/lib/beta/trusted-release/recovery";
import type {ExecutionRef} from "@/lib/beta/execution-protocol/contracts";
type Scope=Parameters<typeof readRollbackCandidate>[1];
export async function verifyPendingRetainedLineage(sql:Sql,current:ExecutionRef,scope:Scope,open:RetainedObserver){
 const {workspaceId,projectId,environmentId,actorId}=scope,identity={workspaceId,actorId},operation={workspaceId,projectId,environmentId,intent:"rollback" as const,currentDeploymentId:current.deploymentId,priorRevisionId:scope.previousRevisionId};
 const original=await sql.tx(tx=>readRollbackCandidate(tx,scope));if(!original)throw Error("A proven original retained receipt is required");
 const isolate=async(fn:(tx:Sql)=>Promise<void>)=>{const undo=Error("undo test-only native branch");await expect(sql.tx(async tx=>{await fn(tx);throw undo;})).rejects.toBe(undo);};
 await isolate(async tx=>{
  const settings=await getEnvironmentSettings(tx,workspaceId,environmentId);
  await putEnvironmentSettings(tx,{workspaceId,environmentId,expectedVersion:settings.version,autonomyLevel:0,policyParams:settings.policyParams,updatedBy:actorId});
  const review=await reviewExecutionRequest(tx,identity,operation);if(!review.ok)throw Error("Independent rollback review refused: "+review.code);
  expect(review.approval?.separateReviewer).toBe(true);
  const pending=await requestExecution(tx,identity,{...operation,expectedMode:scope.mode,requestId:randomUUID(),executionReviewToken:review.executionReviewToken});
  if(!pending.ok)throw Error("Real native pending rollback refused: "+pending.code);
  expect(pending.state).toBe("approval_pending");const held={...scope,activeOperationId:pending.operationId},reviewScope={workspaceId,projectId,environmentId,operationId:pending.operationId};
  expect((await readRollbackCandidate(tx,held))?.receiptDigest).toBe(original.receiptDigest);
  expect(await readRollbackCandidate(tx,{...held,activeOperationId:current.operationId})).toBeNull();
  expect(await readRollbackCandidate(tx,scope)).toBeNull();
  expect((await reviewExecutionApproval(tx,identity,reviewScope)).ok).toBe(false);
  const reviewer={workspaceId,actorId:"reviewer-"+randomUUID()};
  await tx.query("insert into public.members(id,workspace_id,role) values($1,$2,'admin')",[reviewer.actorId,workspaceId]);
  await tx.query("insert into zenith_execution.enrollments(workspace_id,actor_id,version,enabled,valid_until) values($1,$2,1,true,clock_timestamp()+interval '45 minutes')",[workspaceId,reviewer.actorId]);
  expect((await reviewExecutionApproval(tx,reviewer,reviewScope)).ok).toBe(true);
  expect(await readRollbackCandidate(tx,{...held,actorId:reviewer.actorId})).toBeNull();
  // The other signed review cannot lift a genuinely withdrawn provider receipt.
  const withdrawn=await refreshRetainedRollbackEvidence(tx,current,actorId,async()=>null,pending.operationId);
  expect(withdrawn).toMatchObject({state:"not-verified",code:"retained-inputs-unavailable"});
  expect(await readRollbackCandidate(tx,held)).toBeNull();
  expect((await reviewExecutionApproval(tx,reviewer,reviewScope)).ok).toBe(false);
  expect(await tx.query("select status from platform.operations where id=$1",[pending.operationId])).toEqual([{status:"awaiting_approval"}]);
  expect(await tx.query("select 1 from zenith_execution.stage_attempts where operation_id=$1",[pending.operationId])).toHaveLength(0);
 });
 // The native request admission correctly requires at least 60s of headroom.
 // Test actual provider-receipt expiry separately, not via a faked DB clock or
 // edited approval. Waiting is capped at 4.1s in this disposable database.
 await isolate(async tx=>{
  const [limit]=await tx.query<{until:string}>(`update zenith_execution.recovery_reviews set version=version+1,reviewed_at=clock_timestamp(),valid_until=clock_timestamp()+interval '4 seconds'
   where (current_operation,previous_operation)=($1,$2) returning valid_until::text until`,[current.operationId,original.previousOperationId]);if(!limit)throw Error("No current operator review");
  expect(await refreshRetainedRollbackEvidence(tx,current,actorId,open)).toMatchObject({state:"reviewable"});
  const short=await readRollbackCandidate(tx,scope);expect(short?.receiptDigest).not.toBe(original.receiptDigest);
  if(!short)throw Error("New positive receipt absent");expect(Date.parse(short.validUntil)).toBeLessThanOrEqual(Date.parse(limit.until));
  await tx.query("select pg_sleep_until(least($1::timestamptz+interval '15 milliseconds',clock_timestamp()+interval '4100 milliseconds'))",[limit.until]);
  expect(await readRollbackCandidate(tx,scope)).toBeNull();
  expect((await reviewExecutionRequest(tx,identity,operation)).ok).toBe(false);
 });
 expect((await sql.tx(tx=>readRollbackCandidate(tx,scope)))?.receiptDigest).toBe(original.receiptDigest);
}
