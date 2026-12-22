import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {digest} from '@/lib/controlplane/digest';
import type {PlatformDbHandle} from '@/lib/controlplane/db';
import {changeProjectRepository} from '@/lib/sources/github/project-source';
import {retainStagedGithubSource} from '@/lib/sources/github/release-source-witness';
import {migrateReleaseFixture} from '../self-service-release/held-intake.fixture';
import {seedSyntheticCustomerReview} from '../../_support/customer-release-fixtures';
import {seedManagedAssignmentFixture} from '../managed-aws-workload.fixture';
import {reviewManagedAwsDestination,selectManagedAwsDestination} from '@/lib/beta/release-intake';
import {proposeExternalConnectionRequest,type ExternalRequestScope} from '@/lib/beta/external-connections/requests';

export const who={workspaceId:'review-fixture',actorId:'11111111-1111-4111-8111-111111111111'};
export const other='22222222-2222-4222-8222-222222222222', ops='33333333-3333-4333-8333-333333333333';
export const base:ExternalRequestScope={projectId:'portfolio',environmentId:'staging',serviceId:'web',profile:'postgres-direct'};
export const sc={workspaceId:who.workspaceId,projectId:base.projectId,environmentId:base.environmentId};
export const files=(file:string)=>readFile('supabase/migrations/'+file,'utf8');
export const nativeRef=(key:string)=>'vault:'+base.projectId+'/'+base.serviceId+'/'+key;
export async function installRequestFixture(sql:PlatformDbHandle){
 await migrateReleaseFixture(sql); // refuses any DB except this test's in-memory/attested native one
 for(const f of ['0041_explicit_execution.sql','0042_beta_execution_configuration.sql','0046_external_connection_requests.sql'])await sql.exec(await files(f));
 const {workspaceId:w,actorId}=who,{projectId:p,environmentId:e,serviceId}=base,c='customer-fixture',region='ap-south-1';
 const source={type:'git',repo:'https://github.com/fixture/portfolio',ref:'a'.repeat(40),dockerfile:'Dockerfile',contextDir:'',contextDigest:digest('source')};
 const manifest={version:1,services:[{id:serviceId,name:'web',kind:'web',source,port:8080,healthPath:'/healthz',env:[]}],resources:[],routes:[],bindings:[]};
 await sql.query("insert into public.workspaces(id,workspace_id,slug,name) values($1,$1,$1,'Fixture')",[w]);
 for(const [id,role] of [[actorId,'admin'],[other,'admin'],['reader','viewer'],['editor','editor']])await sql.query('insert into public.members(id,workspace_id,role) values($1,$2,$3)',[id,w,role]);
 await sql.query("insert into public.projects(id,workspace_id,slug,name,data) values($1,$2,$1,'Fixture',$3::text::jsonb)",[p,w,JSON.stringify({workingManifest:manifest})]);
 await sql.query("insert into public.connections(id,workspace_id,provider,status,data) values($1,$2,'aws','healthy',$3::text::jsonb)",[c,w,JSON.stringify({region,platformConnectionId:'native-'+c})]);
 await sql.query("insert into public.environments(id,workspace_id,project_id,class,connection_id,data) values($1,$2,$3,'sandbox',$4,$5::text::jsonb)",[e,w,p,c,JSON.stringify({managementMode:'zenith_managed',region,target:{provider:'aws',region}})]);
 await seedSyntheticCustomerReview(sql,{scope:sc,productId:c,nativeId:'native-'+c,region,accountId:'333333333333'});
 await sql.query("insert into platform.github_source_bindings(workspace_id,binding_id,app_id,installation_id,repository_id,owner,repo,version,bound_by) values($1,'one-binding','1',2,7,'fixture','portfolio',1,$2)",[w,actorId]);
 await changeProjectRepository(sql,w,actorId,{projectId:p,bindingId:'one-binding',expectedVersion:0,ref:'main',root:'',contextDir:''},async()=>{});
 await retainStagedGithubSource(sql,{workspaceId:w,projectId:p,serviceId,repository:'fixture/portfolio',repositoryId:7,commitSha:source.ref,dockerfile:'Dockerfile',contextDir:'',contextDigest:source.contextDigest,
 bindingId:'one-binding',bindingVersion:1,sourceVersion:1,root:'',branch:'main',requirements:{format:'zenith.github.runtime-requirements.v1',state:'complete',port:8080,healthPath:'/healthz',
 variables:[{name:'DATABASE_URL',classification:'secret'},{name:'POSTGRES_URL',classification:'secret'},{name:'SUPABASE_URL',classification:'config'},
 {name:'SUPABASE_PUBLISHABLE_KEY',classification:'secret'},{name:'NEXT_PUBLIC_SUPABASE_URL',classification:'config'},{name:'PUBLIC_SUPABASE_ANON_KEY',classification:'secret'}],dependencies:['postgres','supabase-auth']}},async()=>{});
 const managed={...sc,environmentId:'managed'};
 await sql.query("insert into public.environments(id,workspace_id,project_id,class,connection_id,data) values($1,$2,$3,'sandbox',null,$4::text::jsonb)",[managed.environmentId,w,p,JSON.stringify({region,target:{provider:'aws',region},managementMode:'manual'})]);
 await seedManagedAssignmentFixture(sql,managed);
 const opt=await reviewManagedAwsDestination(sql,who,{projectId:p,environmentId:managed.environmentId});
 if(!opt.ok)throw Error('Managed fixture unavailable');const picked=await selectManagedAwsDestination(sql,who,{projectId:p,environmentId:managed.environmentId,choiceDigest:opt.choiceDigest});
 if(!picked.ok)throw Error('Managed fixture was not selected');
}
export async function form(db:PlatformDbHandle,scope=base,actor=who,keys=['DATABASE_URL']){
 const planned=await proposeExternalConnectionRequest(db,actor,{...scope,selectedKeys:keys});
 if(!planned.ok)throw Error('Fixture request proposal unavailable: '+planned.code);
 return {...scope,selectedKeys:planned.selectedKeys,proposalToken:planned.proposalToken,requestId:randomUUID()};
}
