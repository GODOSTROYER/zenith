/** End-to-end up to a *queued* request with genuine PG17, signed fixture
 * identity, immutable synthetic private source and both independently scoped AWS
 * target registrations. Conditional worker/Temporal coverage is separate. */
import {NextRequest,origin,db,env,installPrivateSourceFixture,lanes,project,stageProductInputs,state,transportCalls,v1View} from '../self-service-release/private-source-entry.fixture';
import {randomUUID} from 'node:crypto';
import {describe,expect,it} from 'vitest';
import {digest} from '@/lib/controlplane/digest';
import {readReviewedGithubSource} from '@/lib/sources/github/release-source-witness';
import {inspectExecutionConfiguration} from '@/lib/beta/execution-config';
import {cancelExecutionRequest,readExecutionRequest,requestExecution,reviewExecutionRequest} from '@/lib/beta/execution-protocol';
import {ownedFixturePgEndpoint,temporaryNativePostgres} from '../../../scripts/ops/fixtures/beta-release-intake/temporary-postgres';
import {seedNativeTwoModeGate} from '../self-service-release/held-intake.fixture';
import {portfolioArchiveFiles} from './portfolio.fixture';
import {migrateExecutionFixture,reapplyExecutionFixture,scope,subject,seedBothExecutionPolicies} from './joined-setup.fixture';
const bin=process.env.ZENITH_PHASE_C_TEST_PG_BIN;
if(process.env.ZENITH_PHASE_C_NATIVE_REQUIRED==='1'&&!bin)throw Error('Native test explicitly required but local PostgreSQL binaries unset.');
describe.skipIf(!bin)('first-project private source through two genuine native execution admissions',()=>{
 let p:Awaited<ReturnType<typeof temporaryNativePostgres>>|undefined;
 installPrivateSourceFixture({openDatabase:async()=>{p=await temporaryNativePostgres(bin!);await migrateExecutionFixture(p.db);return p.db;},
  closeDatabase:async()=>{if(p){await p.cleanup();expect(ownedFixturePgEndpoint(p.db)).toBeUndefined();}},executionFiles:portfolioArchiveFiles});
 it('does not equate a stored draft, held rehearsal, spoofed request, or either mode with public serving',async()=>{
  const sql=state.sql!;if(!ownedFixturePgEndpoint(sql))throw Error('Expected genuine local native PostgreSQL');
  expect(ownedFixturePgEndpoint({kind:'postgres',identity:'127.0.0.1'})).toBeUndefined();
  // This is deliberately not a fake Supabase HTTP deployment: bare local
  // native PG + two signed fixture identities cannot turn on production ingress.
  const {GET,POST}=await import('@/app/api/beta/execution-requests/route');
  const context={params:Promise.resolve({})}, tenant=lanes[0];
  const requestScope={workspaceId:tenant.w,principalId:tenant.actor,projectId:tenant.p,environmentId:tenant.e};
  const fakeLaunch={operation:'deploy',...requestScope,requestId:randomUUID(),expectedMode:'zenith-managed',executionReviewToken:'a'.repeat(64)};
  for(const res of [await GET(new NextRequest(origin+'/api/beta/execution-requests?'+new URLSearchParams(requestScope)),context),
   await POST(new NextRequest(origin+'/api/beta/execution-requests',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(fakeLaunch)}),context)]){
   expect(res.status).toBe(404);expect(await res.json()).toStrictEqual({ok:false,code:'not_enrolled'});
  }
  expect(await sql.query('select operation_id from zenith_execution.requests')).toHaveLength(0);
  const issued=await stageProductInputs(true);
  await seedNativeTwoModeGate(sql,issued.map(({l})=>({l,project:project(l),environment:env(l),connection:db().connections.find(c=>c.id===l.c&&c.workspaceId===l.w)!})));
  for(const {l,observed} of issued){
   expect(observed.plan.services).toMatchObject([{kind:'web',port:8080,healthPath:'/healthz'}]);
   const svc=v1View(project(l).workingManifest).services[0];if(svc.source.type!=='git')throw Error('No reviewed immutable git source');
   const rec=await sql.tx(tx=>readReviewedGithubSource(tx,{...scope(l),serviceId:svc.id,source:svc.source}));if(!rec.ok)throw Error('No native reviewed GitHub source: '+rec.reason);
   expect(rec.witness.requirements).toMatchObject({state:'complete',port:8080,healthPath:'/healthz',variables:[],dependencies:[]});
   const [row]=await sql.query<{manifest:unknown}>("select data->'workingManifest' manifest from public.projects where id=$1 and workspace_id=$2",[l.p,l.w]);
   const cfg=await sql.tx(tx=>inspectExecutionConfiguration(tx,{...scope(l),serviceId:svc.id,mode:l.kind,accountId:l.kind==='customer-owned'?'333333333333':'222222222222',region:'ap-south-1',sourceDigest:rec.digest,commitSha:rec.witness.commitSha,manifest:row.manifest}));
   expect(cfg,JSON.stringify({cfg,manifest:row.manifest})).toMatchObject({ok:true,port:8080,healthPath:'/healthz',secretCount:0,externalCount:0});
  }
  for(const l of lanes)expect(await reviewExecutionRequest(sql,subject(l),scope(l))).toMatchObject({ok:false}); // held policy is insufficient
  await seedBothExecutionPolicies(sql,lanes,{namespace:'fixture-native-admission',endpointDigest:digest('unstarted fixture Temporal')});
  const requests=[];
  for(const l of lanes){
    const s=scope(l),actor=subject(l),viewer={workspaceId:l.w,actorId:l.viewer};
    expect(await reviewExecutionRequest(sql,viewer,s)).toMatchObject({ok:false});
    const other=lanes.find(n=>n!==l)!;
    expect(await reviewExecutionRequest(sql,subject(other),s)).toMatchObject({ok:false});
    const review=await reviewExecutionRequest(sql,actor,s);if(!review.ok)throw Error('Expected independently verified '+l.kind+' review: '+review.code);
    expect(review).toMatchObject({ok:true,mode:l.kind,configuration:{port:8080,healthPath:'/healthz',secretCount:0,externalCount:0}});
    const request={...s,requestId:randomUUID(),executionReviewToken:review.executionReviewToken,expectedMode:l.kind};
    expect(await requestExecution(sql,actor,{...request,expectedMode:other.kind})).toMatchObject({ok:false});
    const result=await requestExecution(sql,actor,request);if(!result.ok)throw Error('Expected scoped queued request: '+result.code);
    const expectedState=env(l).class==='staging'?'approval_pending':'queued';
    expect(result).toMatchObject({state:expectedState,mode:l.kind,previousRevisionId:null});
    if(expectedState==='approval_pending'){
     const core=await import('@/lib/beta/execution-protocol/worker-authority');
     const ref={...s,operationId:result.operationId,deploymentId:result.deploymentId,revisionId:result.revisionId};
     expect(await core.prepareExecutionStart(sql,ref,'fixture-execution-worker')).toMatchObject({ok:false});
     expect(await sql.query('select stage from zenith_execution.stage_attempts where operation_id=$1',[result.operationId])).toHaveLength(0);
    }
    expect(await requestExecution(sql,actor,request)).toStrictEqual(result);
    expect(await readExecutionRequest(sql,subject(other),request)).toMatchObject({ok:false});
    expect(await cancelExecutionRequest(sql,viewer,request)).toMatchObject({ok:false});
    expect(await sql.query('select deployed_revision_id,active_deployment_id from public.environments where id=$1 and workspace_id=$2',[l.e,l.w])).toStrictEqual([{deployed_revision_id:null,active_deployment_id:result.deploymentId}]);
    requests.push({l,request,result});
  }
  expect(requests[0].result.revisionId).not.toBe(requests[1].result.revisionId);
  // Install/update script replay on nonempty, committed data must preserve
  // both tenants' reservations and the exact active identity and phase.
  const snapshot=()=>sql.query('select operation_id,deployment_id,revision_id,request_id,mode,state from zenith_execution.requests order by workspace_id');
  const beforeReplay=await snapshot();await reapplyExecutionFixture(sql);expect(await snapshot()).toStrictEqual(beforeReplay);

  expect(await cancelExecutionRequest(sql,subject(lanes[0]),requests[0].request)).toMatchObject({state:'cancelled'});
  expect(await readExecutionRequest(sql,subject(lanes[1]),requests[1].request)).toMatchObject({state:'queued'});
  expect(await sql.query('select id from zenith_execution.publications')).toHaveLength(0);
  expect(await sql.query('select phase from platform.workflow_start_intents')).toHaveLength(0);
  expect(transportCalls()).toBe(0);
 },120000);
});
