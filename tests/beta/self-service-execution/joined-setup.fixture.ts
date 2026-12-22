/** No DSN or credential arguments: all fixture writes require the specifically
 * constructed local PostgreSQL cluster, not just a hostname or a test flag. */
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {expect} from 'vitest';
import {seedSyntheticCustomerReview} from '../../_support/customer-release-fixtures';
import {seedManagedAssignmentFixture} from '../managed-aws-workload.fixture';
import {reviewManagedAwsDestination,selectManagedAwsDestination} from '@/lib/beta/release-intake';
import {reviewCustomerAwsDestination,selectCustomerAwsDestination} from '@/lib/beta/customer-execution/destination';
import {readCustomerExecutionPolicy} from '@/lib/beta/customer-execution/policy';
import {readServingEnrollment} from '@/lib/beta/trusted-release/enrollment';
import {tenantNamespace} from '@/lib/beta/managed-aws/plan';
import type {PlatformDbHandle} from '@/lib/controlplane/db';
import {ownedFixturePgEndpoint} from '../../../scripts/ops/fixtures/beta-release-intake/temporary-postgres';
import {seedExecutionFixtureAuthority} from '../../_support/execution-protocol-fixtures';
import {seedSyntheticCustomerExecutionPolicy} from '../../_support/customer-execution-fixtures';
import {seedManagedPhaseCPolicy} from '../managed-phase-c.fixture';
import {mirrorStagedProjects,migrateReleaseFixture,type Group,type NativeFixtureGroups} from '../self-service-release/held-intake.fixture';

export const migrations=['0041_explicit_execution.sql','0042_beta_execution_configuration.sql','0043_verified_release_observations.sql','0044_beta_customer_execution.sql','0045_managed_execution_qualification.sql'] as const;
const script=(n:string)=>readFile(join(process.cwd(),'supabase','migrations',n),'utf8');
export function mustOwnLocal(db:PlatformDbHandle){if(!ownedFixturePgEndpoint(db))throw Error('This suite may use only its own disposable native PostgreSQL cluster.');}
export async function migrateExecutionFixture(db:PlatformDbHandle){mustOwnLocal(db);await migrateReleaseFixture(db);
 for(const n of ['0027_product_flush_atomic.sql',...migrations])await db.exec(await script(n));}
export async function reapplyExecutionFixture(db:PlatformDbHandle){mustOwnLocal(db);for(const n of migrations)await db.exec(await script(n));}
export const scope=(l:Group)=>({workspaceId:l.w,projectId:l.p,environmentId:l.e}),subject=(l:Group)=>({workspaceId:l.w,actorId:l.actor});
export const worker='fixture-execution-worker';
export async function seedBothExecutionPolicies(db:PlatformDbHandle,groups:readonly Group[],temporal:{namespace:string;endpointDigest:string},pristineCustomerProfile?:Awaited<ReturnType<typeof seedSyntheticCustomerExecutionPolicy>>){
 mustOwnLocal(db);const [a,b]=groups;if(a.kind!=='customer-owned'||b.kind!=='zenith-managed')throw Error('Expected independently owned A/B scopes');
 const cp=pristineCustomerProfile??await seedSyntheticCustomerExecutionPolicy(db,scope(a));const customer=await db.tx(tx=>readCustomerExecutionPolicy(tx,scope(a)));
 if(!customer)throw Error('Real customer policy refused fresh synthetic native enrollment');
 const managed=await seedManagedPhaseCPolicy(db,scope(b));const tenant=tenantNamespace(managed.a);
 const region=cp.region;const customerIngress={account:cp.accountId,targetGroupArn:cp.targetGroupArn,host:cp.hostname,observerRoleArn:cp.observe.arn,observerRoleId:cp.observe.roleId};
 const managedAccount=managed.a.operator.managedWorkloadAccountId;
 const managedIngress={account:managedAccount,targetGroupArn:`arn:aws:elasticloadbalancing:${region}:${managedAccount}:targetgroup/zm-${tenant.slice(0,24)}/${managed.a.network.targetGroupId}`,host:'portfolio-managed.fixture.invalid',observerRoleArn:managed.q.inspectorRole,observerRoleId:managed.q.inspectorRoleId};
 const configs=[{l:a,p:customer,g:customerIngress},{l:b,p:managed.policy,g:managedIngress}];
 for(const {l,p,g} of configs){const s=scope(l),mode=l.kind;
  await seedExecutionFixtureAuthority(db,{...s,actorId:l.actor,mode,providerPolicyDigest:p.digest,targetDigest:p.targetDigest,workerIdentity:worker,
   temporalNamespace:temporal.namespace,endpointDigest:temporal.endpointDigest,globalSlots:8,workspaceSlots:4});
  const ep={...s,mode,providerPolicyDigest:p.digest,targetDigest:p.targetDigest,region,accountId:g.account};expect(await db.tx(tx=>readServingEnrollment(tx,ep))).toBeNull();
  const alb='arn:aws:elasticloadbalancing:'+region+':'+g.account+':',lb='app/test/'+ '1'.repeat(16),listener=lb+'/'+'2'.repeat(16);
  const policy={host:g.host,path:'/healthz',lbArn:alb+'loadbalancer/'+lb,listenerArn:alb+'listener/'+listener,ruleArn:alb+'listener-rule/'+listener+'/'+'3'.repeat(16),
   certificateArn:'arn:aws:acm:'+region+':'+g.account+':certificate/00112233-4455-4677-8899-aabbccddeeff',targetGroupArn:g.targetGroupArn,
   logBucket:'fixture-access-'+g.account,logOwner:g.account,logPrefix:'test-audit',region,observerRoleArn:g.observerRoleArn,observerRoleId:g.observerRoleId};
  await db.query(`insert into zenith_execution.ingress_enrollments(workspace_id,project_id,environment_id,mode,version,enabled,provider_policy_digest,target_digest,policy,valid_until)
    values($1,$2,$3,$4,1,true,$5,$6,$7::text::jsonb,clock_timestamp()+interval '25 minutes')`,[l.w,l.p,l.e,mode,p.digest,p.targetDigest,JSON.stringify(policy)]);
  expect(await db.tx(tx=>readServingEnrollment(tx,ep))).toMatchObject({digest:expect.stringMatching(/^[a-f0-9]{64}$/)});
 }
 return {customer,managed,region};
}

/** Both signed product projects were created normally and still point at their
 * own free Sandbox. Qualifying a synthetic AWS account is deliberately separate
 * from selecting it; confirm never starts a deployment or changes autonomy. */
export async function enrollBothPristineDestinations(db:PlatformDbHandle,groups:NativeFixtureGroups){
 mustOwnLocal(db);await mirrorStagedProjects(db,groups);
 const [a,b]=groups.map(x=>x.l), sc=scope(a), customerId='customer-engineering-aws', region='ap-south-1';
 for(const {l} of groups){
  expect(await db.query("select class,connection_id,data->>'region' region from public.environments where id=$1 and workspace_id=$2",[l.e,l.w])).toEqual([{class:'sandbox',connection_id:l.c,region:'local'}]);
  await db.query("insert into zenith_execution.enrollments(workspace_id,actor_id,version,enabled,valid_until) values($1,$2,1,true,now()+interval '1 hour')",[l.w,l.actor]);
 }
 await db.query("insert into public.connections(id,workspace_id,provider,status,data) values($1,$2,'aws','healthy',$3::text::jsonb)",[customerId,a.w,JSON.stringify({label:'Customer engineering AWS',region,platformConnectionId:'native-'+customerId,grantedPermissions:[]})]);
 await seedSyntheticCustomerReview(db,{scope:sc,productId:customerId,nativeId:'native-'+customerId,region,accountId:'333333333333',controlAccount:'111111111111',managedAccount:'222222222222'});
 await seedManagedAssignmentFixture(db,scope(b));
 const cp=await seedSyntheticCustomerExecutionPolicy(db,sc,customerId), choice={...sc,productConnectionId:customerId};
 expect(await reviewCustomerAwsDestination(db,{workspaceId:a.w,actorId:a.viewer},choice)).toMatchObject({ok:false,code:'denied'});
 const review=await reviewCustomerAwsDestination(db,subject(a),choice);
 if(!review.ok)throw Error('Pristine customer target unavailable: '+review.code);
 expect(review).toMatchObject({state:'available',previousDestination:'local-sandbox',region,dispatchEnabled:false});
 expect(await selectCustomerAwsDestination(db,subject(a),{...choice,choiceDigest:review.choiceDigest})).toMatchObject({ok:true,state:'selected',dispatchEnabled:false});
 const m=await reviewManagedAwsDestination(db,subject(b),scope(b));if(!m.ok)throw Error('Pristine managed target unavailable: '+m.code);
 expect(m).toMatchObject({state:'available',previousDestination:'local-sandbox',dispatchEnabled:false});
 expect(await selectManagedAwsDestination(db,subject(b),{...scope(b),choiceDigest:m.choiceDigest})).toMatchObject({ok:true,state:'selected',dispatchEnabled:false});
 expect(await db.query("select state from zenith_execution.requests")).toHaveLength(0);
 expect(await db.query("select environment_id from platform.environment_settings")).toHaveLength(0);
 return cp;
}
