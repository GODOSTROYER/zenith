/** REQUIRED opt-in real Temporal 1.9.1 frontend/worker + native PG17. No AWS,
 * GitHub, external TLS, hosted database, real tokens or deployments. */
import {db,env,fixtureArchive,fixtureWebBinary,installPrivateSourceFixture,lanes,project,stageProductInputs,state,v1View,type Lane} from '../self-service-release/private-source-entry.fixture';
import {generateKeyPairSync,randomUUID} from 'node:crypto';
import {resolve} from 'node:path';
import {describe,expect,it,vi} from 'vitest';
import {TestWorkflowEnvironment} from '@temporalio/testing';
import {Context} from '@temporalio/activity';
import {Worker} from '@temporalio/worker';
import {platformBroker,isDefaultPlatformBrokerFor} from '@/lib/capabilities/platform';
import {createExecutionBroker} from '@/lib/platform/broker';
import {assertReleaseStartAuthority} from '@/lib/beta/execution-protocol/worker-authority';
import {digest} from '@/lib/controlplane/digest';
import {readReviewedGithubSource,type StagedGithubSourceWitness} from '@/lib/sources/github/release-source-witness';
import {createIsolatedWorkflowStarterForTests} from '@/lib/workflows/start-intent';
import {temporalConfigFromEnv} from '@/lib/workflows/config';
import {requestExecution,reviewExecutionRequest,readExecutionRequest} from '@/lib/beta/execution-protocol';
import {createIsolatedReleaseActivities} from '@/lib/beta/execution-protocol/activities';
import type {ExecutionRef} from '@/lib/beta/execution-protocol/contracts';
import {prepareExecutionStart} from '@/lib/beta/execution-protocol/worker-authority';
import {temporaryNativePostgres} from '../../../scripts/ops/fixtures/beta-release-intake/temporary-postgres';
import {enrollBothPristineDestinations,migrateExecutionFixture,scope,subject,seedBothExecutionPolicies,worker} from './joined-setup.fixture';
import {portfolioArchiveFiles} from './portfolio.fixture';
import {integratedTestWorkers} from './native-workflow-ports';
import {verifyRollbackSequence,type RollbackIntent} from './rollback-sequence.fixture';
import {verifyNestedCustomerRestore} from './nested-customer-restore.fixture';

const enabled=process.env.ZENITH_PHASE_C_REAL_WORKFLOW==='1',bin=process.env.ZENITH_PHASE_C_TEST_PG_BIN,cli=process.env.ZENITH_TEST_TEMPORAL_CLI;
if(enabled&&(!bin||!cli))throw Error('Explicit workflow acceptance requires pinned local Temporal executable and fresh Postgres.');

describe.skipIf(!enabled)('two real PostgreSQL/Temporal start→worker journeys with synthetic provider transports',()=>{
 let pg:Awaited<ReturnType<typeof temporaryNativePostgres>>|undefined,t:TestWorkflowEnvironment|undefined;
 installPrivateSourceFixture({openDatabase:async()=>{pg=await temporaryNativePostgres(bin!);await migrateExecutionFixture(pg.db);return pg.db;},closeDatabase:async()=>{try{await t?.teardown();}finally{await pg?.cleanup();}},executionFiles:portfolioArchiveFiles,freshCustomer:true});
 it('independently verifies A → B → a new retained-A rollback in both ownership modes before moving either serving pointer, then restores a prior customer rollback from its original publication',async()=>{
  const sql=state.sql!;
  // Opt in on the disposable native cluster only. Never bump a runtime database or derive an epoch from user intent.
  const recoveryEpoch=process.env.ZENITH_EXECUTION_EPOCH_FIXTURE==='1'?1:0;
  if(recoveryEpoch)await sql.query("insert into platform.recovery_epochs(epoch,kind,actor,reason,restore_run_id) values(1,'restore','isolated-test','local Temporal recovery proof','private-joined-restore')");
  const issued=await stageProductInputs(true,true);
  const selected=await enrollBothPristineDestinations(sql,issued.map(({l})=>({l,project:project(l),environment:env(l),connection:db().connections.find(c=>c.id===l.c&&c.workspaceId===l.w)!})));
  t=await TestWorkflowEnvironment.createLocal({server:{executable:{type:'existing-path',path:cli!},ip:'127.0.0.1',namespace:'zenith-private-'+randomUUID()}});
  if(!/^127\.0\.0\.1:\d+$/.test(t.address)||t.address.endsWith(':7233'))throw Error('Declined non-owned Temporal endpoint');
  const cfg=temporalConfigFromEnv({ZENITH_TEMPORAL_ADDRESS:t.address,ZENITH_TEMPORAL_NAMESPACE:t.namespace??'default'}),queue='zenith-execution';
  const pol=await seedBothExecutionPolicies(sql,lanes,{namespace:cfg.namespace,endpointDigest:digest({address:cfg.address,tls:cfg.tls})},selected);
  const source=new Map<string,StagedGithubSourceWitness>();
  for(const {l} of issued){const s=v1View(project(l).workingManifest).services[0];if(s.source.type!=='git')throw Error('Source must be private git');
   const result=await sql.tx(tx=>readReviewedGithubSource(tx,{...scope(l),serviceId:s.id,source:s.source}));if(!result.ok)throw Error('Source no longer reviewed');source.set(l.w,result.witness);}
  if(!fixtureWebBinary)throw Error('Application binary must be the exact smoke-tested file.');
  const ports=await integratedTestWorkers(sql,pol,source,fixtureArchive,fixtureWebBinary);
  try{
   if(!pg)throw Error('No exclusively owned test cluster.');
   // Actual default broker resolves the same genuinely opened native DB. The
   // locator is local/nonsecret; the temporary signer exists in this process only.
   vi.stubEnv('ZENITH_PLATFORM_DB','postgres');vi.stubEnv('ZENITH_PLATFORM_DB_URL',pg.publicLocator);
   vi.stubEnv('ZENITH_CONTROL_SIGNING_JWK',JSON.stringify(generateKeyPairSync('ed25519').privateKey.export({format:'jwk'})));
   const broker=await platformBroker();expect(isDefaultPlatformBrokerFor(broker,sql)).toBe(true);
   const starter=createIsolatedWorkflowStarterForTests(sql,broker,t.client,cfg,queue);
   const activities=createIsolatedReleaseActivities(sql,worker,ports.resolve,()=>Context.current().info.workflowExecution!);
   const tw=await Worker.create({connection:t.nativeConnection,namespace:cfg.namespace,taskQueue:queue,activities:{...activities},
    workflowsPath:resolve('src/lib/workflows/definitions/explicitAwsRelease.ts'),maxConcurrentActivityTaskExecutions:1,maxConcurrentWorkflowTaskExecutions:2,shutdownGraceTime:'3s'});
   await tw.runUntil(async()=>{
    const run=async(l:Lane,intent?:RollbackIntent):Promise<ExecutionRef>=>{
      const s=scope(l),actor=subject(l),rv=await reviewExecutionRequest(sql,actor,{...s,...intent});if(!rv.ok)throw Error('Review: '+rv.code);
      const requestId=randomUUID(),req={...s,...intent,requestId,executionReviewToken:rv.executionReviewToken,expectedMode:l.kind};
      const queued=await requestExecution(sql,actor,req);if(!queued.ok)throw Error('Queue: '+queued.code);
      const ref:ExecutionRef={...s,operationId:queued.operationId,deploymentId:queued.deploymentId,revisionId:queued.revisionId};
      expect(await prepareExecutionStart(sql,ref,'unregistered-worker')).toMatchObject({ok:false});
      const ready=await prepareExecutionStart(sql,ref,worker);expect(ready,JSON.stringify(ready)).toMatchObject({ok:true});
      const endpoint=digest({address:cfg.address,tls:cfg.tls});
      // Obtain each existing server-side facet, never a synthetic approval.
      await sql.tx(tx=>assertReleaseStartAuthority(tx,ref,cfg.namespace,endpoint,queue));
      const control=createExecutionBroker(sql,async()=>broker);
      const policy=await control.approvalStatus(ref.operationId);
      if(!policy.approved||policy.rejected||!policy.dispatchApproval){
       const reevaluation=await control.reevaluate(ref.operationId);
       throw Error('Verified native start held by current broker: '+JSON.stringify({mode:l.kind,approved:policy.approved,rejected:policy.rejected,requires:policy.dispatchApproval?.requiredApprovalCount,outcome:reevaluation.outcome,reasons:reevaluation.reasons}));
      }
      const started=await starter.start('explicitRelease',ref);if(!started)throw Error('Could not start actual scoped workflow');
      const expectedId='op-'+ref.operationId+(recoveryEpoch?'-e1':'');
      expect(started.workflowId).toBe(expectedId);
      expect(await sql.query("select o.workflow_id,o.recovery_epoch::integer epoch,i.binding->>'workflowId' bound_id from platform.operations o join platform.workflow_start_intents i on (i.workspace_id,i.operation_id)=(o.workspace_id,o.id) where o.workspace_id=$1 and o.id=$2",[ref.workspaceId,ref.operationId])).toEqual([{workflow_id:expectedId,epoch:recoveryEpoch,bound_id:expectedId}]);
      const handle=t!.client.workflow.getHandle(expectedId,started.runId);
      // Do not leave a long-poll result() RPC alive after a failed fixture.
      // Count independently committed stages, not repeated "still pending" calls.
      // Bound total time and time without forward progress independently: a slow
      // but progressing native SQL+Temporal worker must not become a false fail.
      const startedAt=Date.now();let advancedAt=startedAt,observed=-1;
      for(;;){
       const st=await handle.describe(),rows=await sql.query<{stage:string;state:string}>('select stage,state from zenith_execution.stage_attempts where operation_id=$1 order by stage',[ref.operationId]);
       const n=rows.filter(v=>v.state==='observed').length;if(n>observed){observed=n;advancedAt=Date.now();}
       if(st.status.name==='COMPLETED')break;
       if(st.status.name!=='RUNNING'||Date.now()-startedAt>145_000||Date.now()-advancedAt>52_000){
        throw Error('Local workflow stopped progressing: '+JSON.stringify({mode:l.kind,intent:intent?.intent??'deploy',temporal:st.status.name,rows,
         events:ports.events.filter(v=>v.op===ref.operationId),customerLeafReads:ports.customer.reads.filter(x=>x.startsWith(ref.operationId+'/')),
         customerLeafEffects:ports.customer.effects.filter(x=>x.startsWith(ref.operationId+'/')),managedEffects:ports.mcalls.filter(x=>x.endsWith(ref.operationId))}));
       }
       await new Promise(resolve=>setTimeout(resolve,800));
      }
      const attempt=await handle.result();
      const startRows=await sql.query('select phase from platform.workflow_start_intents where operation_id=$1',[ref.operationId]);
      const attempts=await sql.query('select stage,state from zenith_execution.stage_attempts where operation_id=$1 order by generation',[ref.operationId]);
      expect(attempt,JSON.stringify({mode:l.kind,events:ports.events,startRows,attempts})).toEqual({operationId:ref.operationId,state:'verified'});
      expect(await readExecutionRequest(sql,actor,req)).toMatchObject({ok:true,state:'verified',mode:l.kind});
      const [position]=await sql.query('select deployed_revision_id,active_deployment_id from public.environments where id=$1 and workspace_id=$2',[l.e,l.w]);
      expect(position).toStrictEqual({deployed_revision_id:ref.revisionId,active_deployment_id:null});
      expect(await sql.query("select stage,state from zenith_execution.stage_attempts where operation_id=$1 order by array_position(ARRAY['build','publish','provision','rollout','verify'],stage)", [ref.operationId])).toEqual(['build','publish','provision','rollout','verify'].map(stage=>({stage,state:'observed'})));
      expect(await sql.query('select phase from platform.workflow_start_intents where operation_id=$1 and workspace_id=$2',[ref.operationId,l.w])).toEqual([{phase:'acknowledged'}]);
      expect(await sql.query('select receipt_digest from zenith_execution.publications where operation_id=$1',[ref.operationId])).toHaveLength(1);
      expect(await requestExecution(sql,actor,req)).toMatchObject({operationId:ref.operationId,revisionId:ref.revisionId,state:'verified'});
      return ref;
    };
    const managed=issued[1].l,customer=issued[0].l;
    const managedA=await run(managed),customerA=await run(customer);
    await verifyRollbackSequence(sql,managed,managedA,ports,run);
    const customerR=await verifyRollbackSequence(sql,customer,customerA,ports,run);
    await verifyNestedCustomerRestore(sql,customer,customerA,customerR,ports,run);
   });
  }finally{ports.close();}
 },360000);
});
