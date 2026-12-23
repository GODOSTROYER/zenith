/** Real native SQL contracts in disposable, in-memory PGlite. Generated qualification/binding
 * records are fixtures; no external server, credential read, HTTP request or provider call. */
import {readFile} from 'node:fs/promises';
import {generateKeyPairSync,sign} from 'node:crypto';
import {authRelayRoutesDigest,customerGatewayBytes,customerGatewayReceipt} from '@/lib/beta/customer-execution/egress';
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import type {PlatformDbHandle} from '@/lib/controlplane/db';
import {digest} from '@/lib/controlplane/digest';
import {confirmExternalConnectionPlan,reviewExternalConnectionPlan,type ExternalConnectionPlanInput} from '@/lib/beta/external-connections/plans';
import {EXTERNAL_CONNECTION_PROFILES} from '@/lib/beta/external-connections/families';
import {changeProjectRepository} from '@/lib/sources/github/project-source';
import {readReviewedGithubSource,retainStagedGithubSource} from '@/lib/sources/github/release-source-witness';
import {inspectExecutionConfiguration} from '@/lib/beta/execution-config';
import {inspectPlanningBindingRecords} from '@/lib/beta/execution-config/private';
import {reviewManagedAwsDestination,selectManagedAwsDestination} from '@/lib/beta/release-intake';
import {readCustomerExecutionPolicy} from '@/lib/beta/customer-execution/policy';
import {readManagedExecutionPolicy} from '@/lib/beta/managed-aws/execution/policy';
import {supabaseAuthContract,type ApprovedRelay} from '@/lib/beta/managed-aws/execution/egress';
import {seedSyntheticCustomerReview} from '../../_support/customer-release-fixtures';
import {seedSyntheticCustomerExecutionPolicy} from '../../_support/customer-execution-fixtures';
import {seedExecutionFixtureAuthority} from '../../_support/execution-protocol-fixtures';
import {localGateDb} from '../self-service-release/held-intake.fixture';
import {seedManagedAssignmentFixture} from '../managed-aws-workload.fixture';
import {seedManagedPhaseCPolicy} from '../managed-phase-c.fixture';

const region='ap-south-1', serviceId='one-web', actorId='operator', scope=(group:string)=>({workspaceId:'space-'+group,projectId:'project-'+group,environmentId:'env-'+group});
const customer=scope('customer'),managed=scope('managed');
type Scope=ReturnType<typeof scope>;
const who=(s:Scope)=>({workspaceId:s.workspaceId,actorId});
const input=(s:Scope,profile:ExternalConnectionPlanInput['profile']='postgres-direct'):ExternalConnectionPlanInput=>({
  projectId:s.projectId,environmentId:s.environmentId,serviceId,profile,intent:'attach-existing'});
let db:PlatformDbHandle, managedRelayUntil:string, customerRelayUntil:string;
const hardLimit=100_000;
async function populate(s:Scope,mode:'customer-owned'|'zenith-managed'){
  const {workspaceId:w,projectId:p,environmentId:e}=s,account=mode==='customer-owned'?'333333333333':'222222222222';
  const c='connection-'+w, native='native-'+w, binding='binding-'+w, repo='fixture/'+w;
  const source={type:'git' as const,repo:'https://github.com/'+repo,ref:'a'.repeat(40),dockerfile:'Dockerfile',contextDir:'',contextDigest:digest('context-'+w)};
  const vars=['DATABASE_URL','SUPABASE_ANON_KEY'];
  const keyRef=(k:string)=>'vault:'+p+'/'+serviceId+'/'+k;
  const host='private-db.'+w+'.example.org', authHost='private-auth.'+w+'.example.org';
  const env:({key:string;secretRef:string}|{key:string;value:string})[]=vars.map(key=>({key,secretRef:keyRef(key)}));
  env.push({key:'SUPABASE_URL',value:'https://'+authHost});
  const manifest={version:1,services:[{id:serviceId,name:'portfolio',kind:'web',source,port:8080,healthPath:'/healthz',env,replicas:1,size:'small',ownership:'managed'}],resources:[],routes:[],bindings:[]};
  const deps:('postgres'|'supabase-auth')[]=['postgres','supabase-auth'];
  await db.query("insert into public.workspaces(id,workspace_id,slug,name) values($1,$1,$1,'Synthetic')",[w]);
  for(const [id,role] of [[actorId,'admin'],['second-admin','admin'],['editor','editor'],['viewer','viewer']])await db.query("insert into public.members(id,workspace_id,role) values($1,$2,$3)",[id,w,role]);
  await db.query("insert into public.projects(id,workspace_id,slug,name,data) values($1,$2,$1,'Synthetic',$3::text::jsonb)",[p,w,JSON.stringify({workingManifest:manifest})]);
  if(mode==='customer-owned')await db.query("insert into public.connections(id,workspace_id,provider,status,data) values($1,$2,'aws','healthy',$3::text::jsonb)",[c,w,JSON.stringify({region,platformConnectionId:native})]);
  await db.query("insert into public.environments(id,workspace_id,project_id,class,connection_id,data) values($1,$2,$3,'sandbox',$4,$5::text::jsonb)",[e,w,p,mode==='customer-owned'?c:null,JSON.stringify({managementMode:mode==='customer-owned'?'zenith_managed':'manual',region,target:{provider:'aws',region}})]);
  await db.query("insert into platform.github_source_bindings(workspace_id,binding_id,app_id,installation_id,repository_id,owner,repo,version,bound_by) values($1,$2,'7',2,$3,'fixture',$1,1,$4)",[w,binding,mode==='customer-owned'?51:52,actorId]);
  await changeProjectRepository(db,w,actorId,{projectId:p,bindingId:binding,expectedVersion:0,ref:'main',root:'',contextDir:''},async()=>{});
  await retainStagedGithubSource(db,{workspaceId:w,projectId:p,serviceId,repository:repo,repositoryId:mode==='customer-owned'?51:52,
    commitSha:source.ref,dockerfile:'Dockerfile',contextDir:'',contextDigest:source.contextDigest,bindingId:binding,bindingVersion:1,sourceVersion:1,root:'',branch:'main',
    requirements:{format:'zenith.github.runtime-requirements.v1',state:'complete',port:8080,healthPath:'/healthz',
      variables:env.map(v=>({name:v.key,classification:'secretRef' in v?'secret':'config'})),dependencies:deps}},async()=>{});
  const src=await db.tx(tx=>readReviewedGithubSource(tx,{workspaceId:w,projectId:p,serviceId,source}));
  if(!src.ok)throw Error('Test source registration was refused.');
  const secrets=[];
  for(const key of vars){
    const ref=keyRef(key);
    await db.query("insert into public.secrets(workspace_id,ref,iv,auth_tag,ciphertext) values($1,$2,'fixture','fixture','NEVER-READ')",[w,ref]);
    const [stored]=await db.query<{version:number;rowFence:string;updatedAt:string}>(`select version,xmin::text "rowFence",to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') "updatedAt" from public.secrets where workspace_id=$1 and ref=$2`,[w,ref]);
    secrets.push({key,ref,...stored,targetArn:'arn:aws:secretsmanager:'+region+':'+account+':secret:zenith/'+[w,p,e,serviceId,key].join('/')+'-ABC123',targetVersion:'b'.repeat(32),deliveryReceipt:digest(['delivery',w,key])});
  }
  const signer=generateKeyPairSync('ed25519'),key=signer.publicKey.export({type:'spki',format:'der'}).toString('base64');
  const body={protocol:'customer-supabase-auth-relay.v2' as const,...s,accountId:account,region,gatewayHost:authHost,upstreamHost:'abcdeabcdeabcdeabcde.supabase.co',vpc:'vpc-0123456789abcdef0',securityGroup:'sg-0123456789abcdef0',endpointId:'vpce-0123456789abcdef0',defaultDeny:true as const,directInternet:false as const,certificateVerified:true as const,forwardRedirects:false as const,routesDigest:authRelayRoutesDigest,observedAt:new Date(Date.now()-5000).toISOString(),validUntil:new Date(Date.now()+65_000).toISOString()};
  const authGateway={key,body,signature:sign(null,customerGatewayBytes(body),signer.privateKey).toString('base64')};if(mode==='customer-owned')customerRelayUntil=body.validUntil;
  const egress=[{kind:'postgres' as const,host,port:5432,key:'DATABASE_URL',policyReceipt:digest(['db',w])},{kind:'supabase-auth' as const,host:authHost,port:443,key:'SUPABASE_URL',policyReceipt:mode==='customer-owned'?customerGatewayReceipt(body,key):digest(['auth',w])}];
  await db.query(`insert into public.beta_execution_config_bindings(workspace_id,project_id,environment_id,service_id,mode,account_id,region,source_digest,generation,state,bindings,observed_at,valid_until)
    values($1,$2,$3,$4,$5,$6,$7,$8,1,'active',$9::text::jsonb,now()-interval '2 seconds',now()+interval '1 hour')`,[w,p,e,serviceId,mode,account,region,src.digest,JSON.stringify({schema:'zenith.runtime-config.v1',secrets,egress})]);
  const confScope={...s,serviceId,commitSha:source.ref,sourceDigest:src.digest,manifest,mode,region,accountId:account};
  const records=await db.tx(tx=>inspectPlanningBindingRecords(tx,confScope));
  if(!records.ok)throw Error('Synthetic versioned inventory could not be reviewed: '+records.code);
  const conf=records.summary;
  // A records-only review of legacy data cannot return task secret locators or
  // authorize either production path, even when all legacy gates are current.
  expect(Object.keys(records).sort()).toEqual(['egress','ok','summary']);
  expect(JSON.stringify(records)).not.toContain('arn:aws:secretsmanager');
  expect(await db.tx(tx=>inspectExecutionConfiguration(tx,confScope))).toEqual({ok:false,code:'secret_binding_unavailable'});
  let driver;
  if(mode==='customer-owned'){
    await seedSyntheticCustomerReview(db,{scope:s,productId:c,nativeId:native,region,accountId:account});
    const registered=await seedSyntheticCustomerExecutionPolicy(db,s);
    await db.query('update zenith_beta_customer.execution_policy set generation=generation+1,policy=$4::text::jsonb where workspace_id=$1 and project_id=$2 and environment_id=$3',
      [w,p,e,JSON.stringify({...registered,authGateway,egressSetDigest:digest(['customer-runtime.egress.v1',egress.map(({kind,host,port,policyReceipt})=>({kind,host,port,policyReceipt}))])})]);
    driver=await readCustomerExecutionPolicy(db,s);
  } else {
    await seedManagedAssignmentFixture(db,s);
    const proposal=await reviewManagedAwsDestination(db,who(s),{projectId:p,environmentId:e});
    if(!proposal.ok)throw Error('Fixture managed target not available: '+proposal.code);
    expect(await selectManagedAwsDestination(db,who(s),{projectId:p,environmentId:e,choiceDigest:proposal.choiceDigest})).toMatchObject({ok:true,state:'selected'});
    const {q,a}=await seedManagedPhaseCPolicy(db,s);
    managedRelayUntil=new Date(Date.now()+25_000).toISOString();
    const relay=(g:typeof egress[number],n:number):ApprovedRelay=>({kind:g.kind,host:g.host,port:g.kind==='postgres'?5432:443,policyReceipt:g.policyReceipt,
      secretSetDigest:conf.secretSetDigest,configDigest:conf.configDigest,vpcId:a.network.vpcId,accountId:account,region,
      endpointId:'vpce-'+String(n).repeat(17),endpointSg:'sg-'+String(n).repeat(17),endpointServiceId:'vpce-svc-'+String(n).repeat(17),
      privateZoneId:'Z012345ABC',relayImage:'sha256:'+digest(['relay',n]),upstreamContractDigest:digest(['upstream',n]),
      qualificationAt:new Date(Date.now()-5_000).toISOString(),qualificationUntil:managedRelayUntil,
      ...(g.kind==='supabase-auth'?{authRoutePolicyDigest:digest(supabaseAuthContract)}:{})});
    await db.query('update zenith_beta_managed.execution_profile set version=version+1,qualification=$4::text::jsonb where workspace_id=$1 and project_id=$2 and environment_id=$3',[w,p,e,JSON.stringify({...q,egressRelays:egress.map((g,i)=>relay(g,i+1))})]);
    driver=await readManagedExecutionPolicy(db,s);
  }
  if(!driver)throw Error('Mode qualification was refused');
  await seedExecutionFixtureAuthority(db,{...s,actorId,mode,providerPolicyDigest:driver.digest,targetDigest:driver.targetDigest,workerIdentity:'offline',temporalNamespace:'offline',endpointDigest:digest('unused')});
}
beforeAll(async()=>{db=await localGateDb();
  for(const f of ['0041_explicit_execution.sql','0042_beta_execution_configuration.sql','0044_beta_customer_execution.sql','0045_managed_execution_qualification.sql'])
    await db.exec(await readFile('supabase/migrations/'+f,'utf8'));
  await populate(customer,'customer-owned');await populate(managed,'zenith-managed');
},hardLimit);
afterAll(async()=>{await db?.close();});
describe('real scoped read-only connection plans',()=>{
  it('reviews the two independent owners; never claims direct/pooler or connects; a confirmation only rereads the same plan',async()=>{
    for(const [scope,mode] of [[customer,'customer-owned'],[managed,'zenith-managed']] as const){
      for(const profile of ['postgres-direct','postgres-session-pooler'] as const){
        const q=input(scope,profile),r=await reviewExternalConnectionPlan(db,who(scope),q);
        expect(r).toMatchObject({ok:true,status:'binding-records-reviewed',effect:'none',evidence:'postgres-tcp-5432-only',profileVariantVerified:false,mode,confirmation:'not-confirmed'});
        if(!r.ok||r.status!=='binding-records-reviewed')throw Error('No current plan');
        expect(Date.parse(r.recheckBy)).toBeLessThanOrEqual(Date.parse(mode==='zenith-managed'?managedRelayUntil:customerRelayUntil));
        const ack=await confirmExternalConnectionPlan(db,who(scope),{...q,expectedReview:r.review});
        expect(ack).toMatchObject({ok:true,confirmation:'records-unchanged',effect:'none',review:r.review});
        const otherProfile=profile==='postgres-direct'?'postgres-session-pooler':'postgres-direct';
        expect(await confirmExternalConnectionPlan(db,who(scope),{...q,profile:otherProfile,expectedReview:r.review})).toEqual({ok:false,code:'stale_review'});
        expect(await confirmExternalConnectionPlan(db,{...who(scope),actorId:'second-admin'},{...q,expectedReview:r.review})).toEqual({ok:false,code:'stale_review'});
        for(const value of ['.example.org','arn:aws','vault:','NEVER-READ','ap-south-1','333333333333','222222222222','sqlite:','sourceDigest','targetArn'])expect(JSON.stringify(r)).not.toContain(value);
      }
    }
    expect(await reviewExternalConnectionPlan(db,who(managed),input(managed,'supabase-auth'))).toMatchObject({status:'binding-records-reviewed',evidence:'limited-user-auth-https-443',effect:'none'});
    expect(await reviewExternalConnectionPlan(db,who(customer),input(customer,'supabase-auth'))).toMatchObject({status:'binding-records-reviewed',evidence:'limited-user-auth-https-443',effect:'none'});
    expect(await db.query('select state from zenith_execution.requests')).toEqual([]);
  },hardLimit);
  it('every created resource/not-offered and every unqualified dependency/cannot confirm, including incompatible 6543',async()=>{
    for(const profile of EXTERNAL_CONNECTION_PROFILES){
      expect(await reviewExternalConnectionPlan(db,who(customer),{...input(customer,profile),intent:'provision-new'})).toMatchObject({status:'provision-not-offered',review:null,effect:'none'});
      if(!['postgres-direct','postgres-session-pooler','supabase-auth'].includes(profile)){
        expect(await reviewExternalConnectionPlan(db,who(customer),input(customer,profile))).toMatchObject({status:'catalog-only',review:null});
        expect(await confirmExternalConnectionPlan(db,who(customer),{...input(customer,profile),expectedReview:'a'.repeat(64)})).toEqual({ok:false,code:'stale_review'});
      }
    }
  },hardLimit);
  it('conceals foreign/absent scopes, denies non-admins and never falls back to a project, environment or neighboring service',async()=>{
    for(const [s,q] of [[who(customer),input(managed)],[who(customer),{...input(customer),serviceId:'sibling'}],
      [who(customer),{...input(customer),environmentId:managed.environmentId}],[{...who(customer),actorId:'editor'},input(customer)],
      [{...who(customer),actorId:'viewer'},input(customer)],[{...who(customer),actorId:'absent'},input(customer,'redis-valkey')]] as const){
      expect(await reviewExternalConnectionPlan(db,s,q)).toEqual({ok:false,code:'not_authorized'});
    }
  },hardLimit);
  it('withdraws a broad v1 BYOC gateway without reinterpreting it, and refuses an expired *nested* managed relay despite fresh policy and config',async()=>{
    const sentinel=Error('undo synthetic negative records');
    await expect(db.tx(async tx=>{
      const archive=await reviewExternalConnectionPlan(tx,who(customer),input(customer,'supabase-auth'));
      if(!archive.ok||archive.status!=='binding-records-reviewed')throw Error('Expected first finite v2 receipt');
      await tx.query(`update zenith_beta_customer.execution_policy set generation=generation+1,
        policy=jsonb_set(policy,'{authGateway,body,protocol}',to_jsonb('customer-supabase-auth-relay.v1'::text)) where workspace_id=$1`,[customer.workspaceId]);
      expect(await reviewExternalConnectionPlan(tx,who(customer),input(customer,'supabase-auth'))).toMatchObject({ok:true,status:'needs-review',review:null});
      expect(await confirmExternalConnectionPlan(tx,who(customer),{...input(customer,'supabase-auth'),expectedReview:archive.review})).toEqual({ok:false,code:'stale_review'});

      const original=await reviewExternalConnectionPlan(tx,who(managed),input(managed));
      if(!original.ok||original.status!=='binding-records-reviewed')throw Error('Expected current managed receipt');
      // The broader runtime policy remains genuinely pinned. Only its independently qualified link is expired.
      await tx.query(`update zenith_beta_managed.execution_profile set version=version+1,
         qualification=jsonb_set(qualification,'{egressRelays,0,qualificationUntil}',to_jsonb($2::text)) where workspace_id=$1`,[managed.workspaceId,new Date(Date.now()-1000).toISOString()]);
      const current=await readManagedExecutionPolicy(tx,managed);if(!current)throw Error('Expected active parent policy');
      await tx.query("update zenith_execution.policies set version=version+1,provider_policy_digest=$2 where workspace_id=$1",[managed.workspaceId,current.digest]);
      expect(await reviewExternalConnectionPlan(tx,who(managed),input(managed))).toMatchObject({status:'needs-review',reason:'egress-unconfirmed',review:null});
      expect(await confirmExternalConnectionPlan(tx,who(managed),{...input(managed),expectedReview:original.review})).toEqual({ok:false,code:'stale_review'});
      throw sentinel;
    })).rejects.toBe(sentinel);
  },hardLimit);
  it('invalidates a previous review after loss/reinstatement of membership and after real vault metadata rotates or policy is revoked',async()=>{
    const q=input(customer),r=await reviewExternalConnectionPlan(db,who(customer),q);
    if(!r.ok||r.status!=='binding-records-reviewed')throw Error('Missing earlier qualified record');
    const check=()=>confirmExternalConnectionPlan(db,who(customer),{...q,expectedReview:r.review});
    await db.query("update public.members set role='viewer' where workspace_id=$1 and id=$2",[customer.workspaceId,actorId]);expect(await check()).toEqual({ok:false,code:'not_authorized'});
    await db.query("update public.members set role='admin' where workspace_id=$1 and id=$2",[customer.workspaceId,actorId]);expect(await check()).toEqual({ok:false,code:'stale_review'});
    const again=await reviewExternalConnectionPlan(db,who(customer),q);if(!again.ok||again.status!=='binding-records-reviewed')throw Error('Missing new review');
    await db.query('update public.secrets set version=version+1 where workspace_id=$1',[customer.workspaceId]);
    expect(await reviewExternalConnectionPlan(db,who(customer),q)).toMatchObject({status:'needs-review',reason:'bindings-unconfirmed',review:null});
    expect(await confirmExternalConnectionPlan(db,who(customer),{...q,expectedReview:again.review})).toEqual({ok:false,code:'stale_review'});
    await db.query('update zenith_execution.policies set enabled=false,version=version+1 where workspace_id=$1',[managed.workspaceId]);
    expect(await reviewExternalConnectionPlan(db,who(managed),input(managed))).toMatchObject({status:'needs-review',reason:'runtime-unconfirmed',review:null});
  },hardLimit);
});
