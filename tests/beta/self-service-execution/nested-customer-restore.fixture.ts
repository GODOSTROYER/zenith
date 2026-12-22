/** A retained release R(A) is a real prior revision; it is not the publisher
 * of A's image. Restore the selected revision and config, but read A's original,
 * separately attested provider publication. All infrastructure is a local model. */
import {expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import type {PlatformDbHandle} from '@/lib/controlplane/db';
import {digest} from '@/lib/controlplane/digest';
import {requestExecution,reviewExecutionRequest} from '@/lib/beta/execution-protocol';
import {refreshRetainedRollbackEvidence} from '@/lib/beta/trusted-release/recovery';
import type {ExecutionRef} from '@/lib/beta/execution-protocol/contracts';
import {project,type Lane,v1View} from '../self-service-release/private-source-entry.fixture';
import type {integratedTestWorkers} from './native-workflow-ports';
import {mustOwnLocal,scope,subject} from './joined-setup.fixture';
import {stagePortfolioVersion} from './release-b.fixture';
import type {RollbackIntent} from './rollback-sequence.fixture';

export async function verifyNestedCustomerRestore(sql:PlatformDbHandle,l:Lane,A:ExecutionRef,R:ExecutionRef,ports:Awaited<ReturnType<typeof integratedTestWorkers>>,run:(l:Lane,intent?:RollbackIntent)=>Promise<ExecutionRef>){
 mustOwnLocal(sql);if(l.kind!=='customer-owned'||A.operationId===R.operationId)throw Error('A verified customer restore is required.');
 const material=await stagePortfolioVersion(sql,l,'C');
 const im=ports.addScopedSource(material.source,material.archive,material.elf,'customer-owned');
 expect(im.imageDigest).not.toBe(ports.image.imageDigest);
 const C=await run(l);
 const identity=subject(l),position=()=>sql.query('select deployed_revision_id,active_deployment_id from public.environments where id=$1 and workspace_id=$2',[l.e,l.w]);
 expect(await position()).toEqual([{deployed_revision_id:C.revisionId,active_deployment_id:null}]);
 expect(ports.customer.snap.get(C.operationId)?.task.containerDefinitions?.[0]?.environment).toEqual([{name:'PORTFOLIO_EDITION',value:'gamma'}]);
 const [prior]=await sql.query<{config_digest:string;secret_set_digest:string;target_digest:string;artifact_digest:string}>('select config_digest,secret_set_digest,target_digest,artifact_digest from zenith_execution.requests where (workspace_id,project_id,environment_id,operation_id,revision_id)=($1,$2,$3,$4,$5) and intent=\'rollback\' and restore_operation_id=$6',[l.w,l.p,l.e,R.operationId,R.revisionId,A.operationId]);
 if(!prior||prior.artifact_digest!==ports.image.imageDigest)throw Error('Prior rollback is not anchored in the verified original artifact');
 const saved=ports.retained('customer-owned'),refresh=()=>refreshRetainedRollbackEvidence(sql,C,l.actor,saved.retainedObserver);
 expect(await refresh()).toMatchObject({state:'not-verified',code:'data-review-required'});
 await sql.query("insert into zenith_execution.recovery_reviews(current_operation,previous_operation,version,enabled,previous_config_digest,previous_secret_digest,target_digest,data_review_digest,reviewed_at,valid_until) values($1,$2,1,true,$3,$4,$5,$6,clock_timestamp(),clock_timestamp()+interval '15 minutes')",[C.operationId,R.operationId,prior.config_digest,prior.secret_set_digest,prior.target_digest,digest(['operator-reviewed-stateless-portfolio-nested',R.operationId,C.operationId])]);
 // Neither an archive hit for some image nor an older approval of A/B is sufficient.
 const intent:RollbackIntent={intent:'rollback',currentDeploymentId:C.deploymentId,priorRevisionId:R.revisionId},choice={...scope(l),...intent};
 expect(await refresh()).toMatchObject({state:'reviewable',previousRevisionId:R.revisionId});
 expect(await reviewExecutionRequest(sql,identity,{...choice,priorRevisionId:A.revisionId})).toMatchObject({ok:false});
 // The first four customer operations still hold their modeled runtime exposure.
 // The production gate must refuse a fifth even though the historical image is valid.
 // The fixture's database owner then explicitly approves one additional local
 // slot for this *new* operation. No spend, usage record, or prior quota is erased.
 expect(await reviewExecutionRequest(sql,identity,choice)).toMatchObject({ok:false,code:'quota_exhausted'});
 const quota=await sql.query("update zenith_execution.budgets set version=version+1,build_slots=5,runtime_tasks=10,exposure_milli_usd=5000 where dimension='workspace' and key=$1 and build_slots=4 and runtime_tasks=8 and exposure_milli_usd=4000 returning key",[l.w]);
 expect(quota).toEqual([{key:l.w}]);
 const allowed=await reviewExecutionRequest(sql,identity,choice);
 if(!allowed.ok)throw Error('Reviewed nested customer restore unavailable: '+allowed.code);
 const layer=(JSON.parse(saved.images.get(prior.artifact_digest)!) as {layers:{digest:string}[]}).layers[0].digest;
 saved.revokedLayers.add(layer);
 expect(await refresh()).toMatchObject({state:'not-verified',code:'retained-inputs-unavailable'});
 expect(await requestExecution(sql,identity,{...choice,expectedMode:'customer-owned',requestId:randomUUID(),executionReviewToken:allowed.executionReviewToken})).toMatchObject({ok:false});
 expect(await position()).toEqual([{deployed_revision_id:C.revisionId,active_deployment_id:null}]);
 saved.revokedLayers.delete(layer);
 expect(await refresh()).toMatchObject({state:'reviewable',previousRevisionId:R.revisionId});
 const effects=ports.customer.effects.length;
 ports.retainedOrigins.set(R.operationId,{operationId:A.operationId,revisionId:A.revisionId});
 const nested=await run(l,intent);
 expect(new Set([A.operationId,R.operationId,C.operationId,nested.operationId]).size).toBe(4);
 expect(ports.observedOrigins.get(nested.operationId)).toEqual({operationId:A.operationId,revisionId:A.revisionId});
 expect(ports.events.filter(v=>v.op===nested.operationId).map(v=>v.stage)).toEqual(['provision','rollout','verify']);
 const recent=ports.customer.effects.slice(effects);
 expect(recent.some(v=>v.includes('build')||v.includes('publish'))).toBe(false);
 expect(recent.some(v=>v.includes('ecs.UpdateService'))).toBe(true);
 expect(ports.customer.snap.get(nested.operationId)?.task.containerDefinitions?.[0]?.environment).toEqual([]);
 expect(await sql.query("select restore_operation_id,restore_revision_id,previous_revision_id,config_digest,artifact_digest from zenith_execution.requests where operation_id=$1 and state='verified'",[nested.operationId])).toEqual([{restore_operation_id:R.operationId,restore_revision_id:R.revisionId,previous_revision_id:C.revisionId,config_digest:prior.config_digest,artifact_digest:prior.artifact_digest}]);
 expect(await sql.query("select stage,provenance from zenith_execution.stage_attempts where operation_id=$1 and stage in ('build','publish') order by stage",[nested.operationId])).toEqual([{stage:'build',provenance:'retained'},{stage:'publish',provenance:'retained'}]);
 const [actual]=await sql.query<{receipt_digest:string}>("select receipt_digest from zenith_beta_customer.execution_observations where (operation_id,revision_id,stage)=($1,$2,'publish')",[A.operationId,A.revisionId]);
 if(!actual)throw Error('Missing ORIGINAL native customer publication');
 expect(ports.customer.requests.get(nested.operationId+'/provision')?.previousReceipt).toBe(actual.receipt_digest);
 expect(await sql.query("select 1 from zenith_beta_customer.execution_observations where operation_id in ($1,$2) and stage in ('build','publish')",[R.operationId,nested.operationId])).toEqual([]);
 expect(await position()).toEqual([{deployed_revision_id:nested.revisionId,active_deployment_id:null}]);
 const draft=v1View(project(l).workingManifest).services[0];
 expect(draft.env).toContainEqual({key:'PORTFOLIO_EDITION',value:'gamma'});expect(draft.source).toMatchObject({ref:material.commitSha});
}
