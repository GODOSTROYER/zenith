/** Changes only an explicitly opted-in local product selection, never an AWS account or serving target. */
import {pristineLocalDestination} from "./pristine-local";
import type {Sql} from "@/lib/controlplane/types";
import {digest} from "@/lib/controlplane/digest";
import {allow,member,type Row} from "./authority";
import {dbNow,hash,id,isObj,millis,n,refuse,transaction,type ScopeInput,type Subject} from "./contracts";
import {storedEvidence} from "./evidence";
import {assignmentDigest,choiceMarker,chosenAwsRegion,confirmedManagedChoice,type ManagedWitness} from "./managed-intent-store";

export type ManagedDestinationProposal={ok:true;state:"available"|"selected";dispatchEnabled:false;mode:"zenith-managed";
 region:string;managedTargetId:string;bindingVersion:number;choiceDigest:string;validUntil:string;previousDestination:"local-sandbox"|"unconnected-aws";previousRegion:string};
async function managedDestination(db:Sql,who:Subject,scope:ScopeInput,confirm?:{choiceDigest:string}){
 return transaction<ManagedDestinationProposal>(db,!!confirm,async tx=>{
  allow(who,scope);if(confirm&&!hash(confirm.choiceDigest))return refuse("invalid_input");
  if(await member(tx,who)!=="admin")return refuse("denied");
  const {workspaceId,actorId}=who,{projectId,environmentId}=scope,sc={workspaceId,projectId,environmentId},args=[workspaceId,projectId,environmentId];
  const p=await tx.query("select id from public.projects where workspace_id=$1 and id=$2 for share",args.slice(0,2));
  const rows=await tx.query<Row>("select class,connection_id,deployed_revision_id,active_deployment_id,version,data from public.environments where workspace_id=$1 and project_id=$2 and id=$3 for update",args);
  if(p.length!==1||rows.length!==1)return refuse("denied");
  const e=rows[0];
  if(e.deployed_revision_id!==null||!(e.class==="sandbox"||e.class==="staging")||!isObj(e.data)||
   !(e.data.managementMode===undefined||e.data.managementMode==="manual"||e.data.managementMode==="fully_managed")||
   !Number.isSafeInteger(n(e.version))||n(e.version)<1)return refuse("target_unavailable");
  const local=e.connection_id!==null?await pristineLocalDestination(tx,sc,e,!!confirm):null;
  const w=await storedEvidence.target(tx,sc,"zenith-managed");
  if(!w||w.target.kind!=="zenith-managed"||w.target.workspaceId!==workspaceId||w.target.projectId!==projectId||w.target.environmentId!==environmentId||
   !hash(w.digest)||!id(w.target.managedTargetId)||!Number.isSafeInteger(w.target.bindingVersion)||w.target.bindingVersion<1||
   (!local&&!chosenAwsRegion(e.data,w.target.region))||!(millis(w.validUntil)>await dbNow(tx)))return refuse("target_unavailable");
  const m:ManagedWitness={...w,target:w.target},existing=await confirmedManagedChoice(tx,sc,e.data,m),a=assignmentDigest(m);
  const choiceDigest=existing?.choiceDigest??digest(["zenith.managed-aws.admin-choice.v1",sc,actorId,e.version,e.data.managementMode??null,e.data.target??null,local,a]);
  const previousDestination=existing?.previousDestination??local?.kind??"unconnected-aws",previousRegion=existing?.previousRegion??local?.region??m.target.region;
  const response=(state:"available"|"selected"):ManagedDestinationProposal=>({ok:true,dispatchEnabled:false,mode:"zenith-managed",state,region:m.target.region,
   managedTargetId:m.target.managedTargetId,bindingVersion:m.target.bindingVersion,choiceDigest,previousDestination,previousRegion,validUntil:new Date(millis(m.validUntil)).toISOString()});
  if(confirm&&confirm.choiceDigest!==choiceDigest)return refuse("review_changed");
  if(existing)return response("selected");
  if(e.active_deployment_id!==null)return refuse("environment_busy");
  // Never silently convert a historical provider/Kubernetes destination. Only our earlier, explicitly
  // cancelled local holds can coexist with a new empty-destination choice.
  const history=await tx.query(`select 1 from public.deployments d where (d.workspace_id,d.project_id,d.environment_id)=($1,$2,$3)
   and not exists(select 1 from public.beta_release_intake i where (i.workspace_id,i.project_id,i.environment_id,i.deployment_id,i.revision_id)=
   (d.workspace_id,d.project_id,d.environment_id,d.id,d.revision_id) and i.state='cancelled' and d.status='cancelled') limit 1`,args);
  if(history.length)return refuse("target_unavailable");
  if(!confirm)return response("available");
  const records=await tx.query(`insert into public.beta_managed_destination_intent(workspace_id,project_id,environment_id,choice_digest,assignment_digest,managed_target_id,region,binding_version,environment_version,selected_by,previous_destination,previous_region)
   select $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$12,$13 where clock_timestamp()<$11::timestamptz returning choice_digest`,
  [...args,choiceDigest,a,m.target.managedTargetId,m.target.region,m.target.bindingVersion,e.version,actorId,m.validUntil,previousDestination,previousRegion]);
  if(records.length!==1)return refuse("review_changed");
  const res=await tx.query(`update public.environments set
   data=jsonb_set(jsonb_set(case when $6::boolean then
    jsonb_set(jsonb_set(jsonb_set(data,'{region}',to_jsonb($7::text)),'{target}',jsonb_build_object('provider','aws','region',$7::text,'selectedAt',clock_timestamp())),
    '{connectionGeneration}',to_jsonb(1::int)) else data end,'{managementMode}','"fully_managed"'::jsonb),'{betaReleaseTarget}',$4::text::jsonb),
   connection_id=null,version=version+1,updated_at=clock_timestamp()
   where (workspace_id,project_id,id)=($1,$2,$3) and version=$5 and active_deployment_id is null and deployed_revision_id is null and connection_id is not distinct from $8::text returning id`,
   [...args,JSON.stringify(choiceMarker(choiceDigest,m)),e.version,!!local,m.target.region,e.connection_id]);
  if(res.length!==1)return refuse("review_changed");
  await tx.query(`insert into public.workspace_versions as v(workspace_id,version,touched_projects,updated_at) values($1,1,jsonb_build_array($2::text),clock_timestamp())
   on conflict(workspace_id) do update set version=v.version+1,touched_projects=excluded.touched_projects,updated_at=excluded.updated_at`,[workspaceId,projectId]);
  return response("selected");
 });
}
export const reviewManagedAwsDestination=(db:Sql,who:Subject,scope:ScopeInput)=>managedDestination(db,who,scope);
export const selectManagedAwsDestination=(db:Sql,who:Subject,scope:ScopeInput&{choiceDigest:string})=>managedDestination(db,who,scope,{choiceDigest:scope.choiceDigest});
