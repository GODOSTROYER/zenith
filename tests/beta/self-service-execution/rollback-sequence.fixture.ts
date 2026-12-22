/** Real A → B → new explicitly reviewed operation restoring A. All provider-side
 * retained records come from the modeled registry and task definition archive
 * populated as A/B actually ran, never from the submitted rollback candidate. */
import {randomUUID} from 'node:crypto';
import {expect} from 'vitest';
import {digest} from '@/lib/controlplane/digest';
import type {PlatformDbHandle} from '@/lib/controlplane/db';
import type {ExecutionRef} from '@/lib/beta/execution-protocol/contracts';
import {reviewExecutionRequest,requestExecution} from '@/lib/beta/execution-protocol';
import {refreshRetainedRollbackEvidence} from '@/lib/beta/trusted-release/recovery';
import {verifyRetainedReadOrdering} from '../trusted-release/retained-ordering.fixture';
import {project,v1View,type Lane} from '../self-service-release/private-source-entry.fixture';
import {scope,subject} from './joined-setup.fixture';
import {stagePortfolioVersion} from './release-b.fixture';
import type {integratedTestWorkers} from './native-workflow-ports';
export type RollbackIntent={intent:'rollback';currentDeploymentId:string;priorRevisionId:string};
export async function verifyRollbackSequence(sql:PlatformDbHandle,l:Lane,A:ExecutionRef,ports:Awaited<ReturnType<typeof integratedTestWorkers>>,run:(l:Lane,o?:RollbackIntent)=>Promise<ExecutionRef>){
 const mat=await stagePortfolioVersion(sql,l),bImage=ports.addScopedSource(mat.source,mat.archive,mat.elf,l.kind);expect(bImage.imageDigest).not.toBe(ports.image.imageDigest);
 const B=await run(l);expect(B.operationId).not.toBe(A.operationId);expect(B.revisionId).not.toBe(A.revisionId);
 const actor=subject(l),op:RollbackIntent={intent:'rollback',currentDeploymentId:B.deploymentId,priorRevisionId:A.revisionId},candidate={...scope(l),...op};
 const at=async(ref:ExecutionRef)=>(await sql.query<{artifact_digest:string;source_digest:string;commit_sha:string;config_digest:string;target_digest:string;secret_set_digest:string}>('select artifact_digest,source_digest,commit_sha,config_digest,target_digest,secret_set_digest from zenith_execution.requests where operation_id=$1 and workspace_id=$2 and project_id=$3 and environment_id=$4',[ref.operationId,l.w,l.p,l.e]))[0];
 const saved=ports.retained(l.kind),ra=await at(A),rb=await at(B);
 expect(ra.artifact_digest).toBe(ports.image.imageDigest);expect(rb.artifact_digest).toBe(bImage.imageDigest);
 expect(ra.source_digest).not.toBe(rb.source_digest);expect(ra.commit_sha).not.toBe(rb.commit_sha);expect(ra.config_digest).not.toBe(rb.config_digest);expect(ra.target_digest).toBe(rb.target_digest);
 // Operator data-compatibility review is a separate explicit, fake-operator
 // input for these two known stateless releases. It cannot create a serving
 // observation, registry receipt, port, task or access grant.
 expect(await refreshRetainedRollbackEvidence(sql,B,l.actor,saved.retainedObserver)).toMatchObject({state:'not-verified',code:'data-review-required'});
 await sql.query(`insert into zenith_execution.recovery_reviews(current_operation,previous_operation,version,enabled,previous_config_digest,previous_secret_digest,target_digest,data_review_digest,reviewed_at,valid_until)
 values($1,$2,1,true,$3,$4,$5,$6,clock_timestamp(),clock_timestamp()+interval '15 minutes')`,[B.operationId,A.operationId,ra.config_digest,ra.secret_set_digest,ra.target_digest,digest(['operator-reviewed-stateless-portfolio',A.operationId,B.operationId])]);
 const refresh=()=>refreshRetainedRollbackEvidence(sql,B,l.actor,saved.retainedObserver);
 expect(await refresh()).toMatchObject({state:'reviewable',previousRevisionId:A.revisionId});
 if(l.kind==='zenith-managed')await verifyRetainedReadOrdering(sql,B,l.actor,saved.retainedObserver);
 const before=await reviewExecutionRequest(sql,actor,candidate);if(!before.ok)throw Error('Previously retained review unavailable: '+before.code);
 const ghost={...candidate,priorRevisionId:B.revisionId};expect(await reviewExecutionRequest(sql,actor,ghost)).toMatchObject({ok:false});
 // Losing an actual archived layer shadows any former positive receipt.
 const oldLayer=(JSON.parse(saved.images.get(ra.artifact_digest)!) as {layers:{digest:string}[]}).layers[0].digest;
 saved.revokedLayers.add(oldLayer);
 expect(await refresh()).toMatchObject({state:'not-verified',code:'retained-inputs-unavailable'});
 expect(await requestExecution(sql,actor,{...candidate,expectedMode:l.kind,requestId:randomUUID(),executionReviewToken:before.executionReviewToken})).toMatchObject({ok:false});
 saved.revokedLayers.delete(oldLayer);
 expect(await refresh()).toMatchObject({state:'reviewable'});
 // Disable the separately approved comparison itself, then require a newer
 // approval generation AND a fresh successful check before any operation.
 await sql.query('update zenith_execution.recovery_reviews set version=version+1,enabled=false where current_operation=$1 and previous_operation=$2',[B.operationId,A.operationId]);
 expect(await reviewExecutionRequest(sql,actor,candidate)).toMatchObject({ok:false});
 await sql.query('update zenith_execution.recovery_reviews set version=version+1,enabled=true,reviewed_at=clock_timestamp() where current_operation=$1 and previous_operation=$2',[B.operationId,A.operationId]);
 expect(await reviewExecutionRequest(sql,actor,candidate)).toMatchObject({ok:false});
 expect(await refresh()).toMatchObject({state:'reviewable',previousRevisionId:A.revisionId});
 const roleCount=await sql.query('select p.id from zenith_execution.publications p join zenith_execution.requests q using(operation_id) where q.environment_id=$1',[l.e]);
 const buildsBefore=[...ports.tr.values()].flatMap(v=>v.state.calls).length;
 const priorCustomerEffectCount=ports.customer.effects.length;
 const R=await run(l,op);
 if(l.kind==='customer-owned'){
  const newEffects=ports.customer.effects.slice(priorCustomerEffectCount);expect(newEffects.some(v=>v.includes('build')||v.includes('publish'))).toBe(false);
  expect(newEffects.some(v=>v.includes('ecs.UpdateService'))).toBe(true);
  expect(ports.customer.snap.get(B.operationId)?.task.containerDefinitions?.[0]?.environment).toEqual([{name:'PORTFOLIO_EDITION',value:'beta'}]);
  expect(ports.customer.snap.get(R.operationId)?.task.containerDefinitions?.[0]?.environment).toEqual([]);
 }
 expect(R.operationId).not.toBe(A.operationId);expect(R.operationId).not.toBe(B.operationId);expect(R.revisionId).not.toBe(A.revisionId);expect(R.deploymentId).not.toBe(B.deploymentId);
 expect(await at(R)).toEqual(ra);expect(ports.tr.has(R.operationId)).toBe(false);
 expect([...ports.tr.values()].flatMap(v=>v.state.calls)).toHaveLength(buildsBefore);
 expect(ports.events.filter(x=>x.op===R.operationId).map(v=>v.stage)).toEqual(['provision','rollout','verify']);
 expect(await sql.query('select stage,provenance from zenith_execution.stage_attempts where operation_id=$1 and stage=any(array[\'build\',\'publish\']) order by stage',[R.operationId])).toEqual([{stage:'build',provenance:'retained'},{stage:'publish',provenance:'retained'}]);
 expect(await sql.query('select p.id from zenith_execution.publications p join zenith_execution.requests q using(operation_id) where q.environment_id=$1',[l.e])).toHaveLength(roleCount.length+1);
 expect(await sql.query('select previous_operation_id,previous_revision_id from zenith_execution.publications where operation_id=$1',[R.operationId])).toEqual([{previous_operation_id:B.operationId,previous_revision_id:B.revisionId}]);
 const [rm]=await sql.query<{manifest:{services:{env:{key:string;value:string}[];source:{ref:string}}[]}}>('select manifest from public.revision_manifests where revision_id=$1 and workspace_id=$2',[R.revisionId,l.w]);
 expect(rm.manifest.services[0].env).toEqual([]);expect(rm.manifest.services[0].source.ref).toBe(ra.commit_sha);expect(v1View(project(l).workingManifest).services[0].env).toContainEqual({key:'PORTFOLIO_EDITION',value:'beta'});
 return R;
}
