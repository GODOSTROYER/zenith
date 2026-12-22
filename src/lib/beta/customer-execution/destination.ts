/** Only an admitted administrator deliberately selecting a named, independently enrolled
 * customer account can convert a pristine local Sandbox. Nothing here connects to AWS or deploys. */
import {digest} from '@/lib/controlplane/digest';
import type {Sql} from '@/lib/controlplane/types';
import {allow,member,type Row} from '../release-intake/authority';
import {dbNow,refuse,transaction,id,hash,n,millis,isObj,type ScopeInput,type Subject} from '../release-intake/contracts';
import {pristineLocalDestination} from '../release-intake/pristine-local';
import {safeCloudLabel} from '@/lib/view/cloud-label';
import {readCustomerExecutionPolicy,readPristineCustomerCandidate} from './policy';
type Choice=ScopeInput&{productConnectionId:string};
export type CustomerDestinationProposal={ok:true;state:'available'|'selected';mode:'customer-owned';dispatchEnabled:false;productConnectionId:string;accountLabel:string;accountSuffix:string;region:string;previousRegion:'local';previousDestination:'local-sandbox';choiceDigest:string;validUntil:string};
function choice(db:Sql,who:Subject,scope:Choice,expected?:string){
 return transaction<CustomerDestinationProposal>(db,expected!==undefined,async tx=>{
  allow(who,scope);if(!id(scope.productConnectionId)||expected!==undefined&&!hash(expected))return refuse('invalid_input');if(await member(tx,who)!=='admin')return refuse('denied');
  const {workspaceId,actorId}=who,{projectId,environmentId,productConnectionId}=scope,sc={workspaceId,projectId,environmentId},a=[workspaceId,projectId,environmentId];
  const [enrolled]=await tx.query(`select 1 from zenith_execution.enrollments where workspace_id=$1 and actor_id=$2 and enabled and valid_until>clock_timestamp() for share`,[workspaceId,actorId]);if(!enrolled)return refuse('denied');
  if((await tx.query('select 1 from public.projects where workspace_id=$1 and id=$2 for share',a.slice(0,2))).length!==1)return refuse('denied');
  const [e]=await tx.query<Row>('select class,connection_id,active_deployment_id,deployed_revision_id,version,data from public.environments where workspace_id=$1 and project_id=$2 and id=$3 for update',a);
  if(!e||!isObj(e.data)||!Number.isSafeInteger(n(e.version))||n(e.version)<1)return refuse('target_unavailable');
  const [prod]=await tx.query<Row>("select id,version,data from public.connections where workspace_id=$1 and id=$2 and provider='aws' and status='healthy' and data->>'revokedAt' is null for share",[workspaceId,productConnectionId]);if(!prod||!isObj(prod.data))return refuse('target_unavailable');
  const label=safeCloudLabel(typeof prod.data.label==='string'?prod.data.label:undefined,'Customer AWS account');
  const dto=(state:'available'|'selected',accountId:string,region:string,choiceDigest:string,validUntil:string):CustomerDestinationProposal=>({ok:true,state,dispatchEnabled:false,mode:'customer-owned',productConnectionId,accountLabel:label,accountSuffix:accountId.slice(-4),region,choiceDigest,validUntil,previousRegion:'local',previousDestination:'local-sandbox'});
  if(e.connection_id===productConnectionId&&isObj(e.data.betaCustomerChoice)){
   const p=await readCustomerExecutionPolicy(tx,sc),m=e.data.betaCustomerChoice;
   if(!p||!hash(m.choiceDigest)||m.policyDigest!==p.digest||m.productConnectionId!==productConnectionId)return refuse('review_changed');
   const [r]=await tx.query<Row>(`select selected_by,valid_until from zenith_beta_customer.destination_intents where (workspace_id,project_id,environment_id,product_id,choice_digest,policy_digest)=($1,$2,$3,$4,$5,$6) for share`,[...a,productConnectionId,m.choiceDigest,p.digest]);
   if(!r||expected!==undefined&&(expected!==m.choiceDigest||r.selected_by!==actorId))return refuse('review_changed');return dto('selected',p.accountId,p.region,m.choiceDigest,new Date(millis(r.valid_until)).toISOString());
  }
  const pristine=await pristineLocalDestination(tx,sc,e,expected!==undefined),bound=await readPristineCustomerCandidate(tx,sc,productConnectionId);
  if(!bound||!pristine)return refuse('target_unavailable');const p=bound.policy,now=await dbNow(tx),until=Math.min(Date.parse(p.validUntil),(Math.floor(now/300000)+1)*300000),end=new Date(until).toISOString();
  if(p.connectionId!==prod.data.platformConnectionId||p.region!==prod.data.region||until<=now)return refuse('target_unavailable');
  const token=digest(['customer.destination.v1',sc,actorId,e.version,pristine,productConnectionId,prod.version,label,p.digest,bound.bindingVersion,end]);
  if(expected===undefined)return dto('available',p.accountId,p.region,token,end);if(expected!==token)return refuse('review_changed');
  const marker={choiceDigest:token,productConnectionId,policyDigest:p.digest};
  const inserted=await tx.query(`insert into zenith_beta_customer.destination_intents(workspace_id,project_id,environment_id,previous_version,choice_digest,policy_digest,product_id,selected_by,region,valid_until)
   select $1,$2,$3,$4,$5,$6,$7,$8,$9,$10::timestamptz where clock_timestamp()<$10::timestamptz returning choice_digest`,[...a,e.version,token,p.digest,productConnectionId,actorId,p.region,end]);
  if(inserted.length!==1)return refuse('review_changed');
  const updated=await tx.query(`update public.environments set connection_id=$4,version=version+1,updated_at=clock_timestamp(),
   data=data||jsonb_build_object('managementMode','zenith_managed','region',$5::text,'target',jsonb_build_object('provider','aws','region',$5::text,'selectedAt',clock_timestamp()),'connectionGeneration',1,'betaCustomerChoice',$6::text::jsonb)
   where workspace_id=$1 and project_id=$2 and id=$3 and connection_id=$7 and version=$8 and active_deployment_id is null and deployed_revision_id is null returning id`,
   [...a,productConnectionId,p.region,JSON.stringify(marker),pristine.connectionId,e.version]);
  if(updated.length!==1||(await readCustomerExecutionPolicy(tx,sc))?.digest!==p.digest)return refuse('review_changed');
  await tx.query(`insert into public.workspace_versions as v(workspace_id,version,touched_projects,updated_at) values($1,1,jsonb_build_array($2::text),clock_timestamp())
   on conflict(workspace_id) do update set version=v.version+1,touched_projects=excluded.touched_projects,updated_at=excluded.updated_at`,[workspaceId,projectId]);
  return dto('selected',p.accountId,p.region,token,end);
 });
}
export const reviewCustomerAwsDestination=(db:Sql,who:Subject,s:Choice)=>choice(db,who,s);
export const selectCustomerAwsDestination=(db:Sql,who:Subject,s:Choice&{choiceDigest:string})=>choice(db,who,s,s.choiceDigest);
