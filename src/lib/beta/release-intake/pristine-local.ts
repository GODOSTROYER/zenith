import type {Sql} from "@/lib/controlplane/types";
import type {AwsBetaScope} from "../aws-target";
import type {Row} from "./authority";
import {id,isObj,n,refuse} from "./contracts";

/** Only for an intentionally local, provider-disabled rehearsal. The existing Sandbox connection is never edited/deleted. */
export async function pristineLocalDestination(tx:Sql,sc:AwsBetaScope,e:Row,confirm:boolean){
 if(!id(e.connection_id)||e.class!=="sandbox"||e.active_deployment_id!==null||e.deployed_revision_id!==null||!isObj(e.data)||
  e.data.region!=="local"||e.data.betaReleaseTarget!==undefined||!(e.data.connectionGeneration===undefined||e.data.connectionGeneration===0)||
  !(e.data.managementMode===undefined||e.data.managementMode==="manual")||
  !(e.data.target===undefined||(isObj(e.data.target)&&e.data.target.provider==="sandbox"&&e.data.target.region==="local"))||
  !isObj(e.data.policies)||e.data.policies.approvalRequired!==false)return refuse("target_unavailable");
 const [c]=await tx.query<Row>(`select id,provider,status,version,data from public.connections where workspace_id=$1 and id=$2 for share`,[sc.workspaceId,e.connection_id]);
 if(!c||c.provider!=="sandbox"||c.status!=="healthy"||!Number.isFinite(n(c.version))||!isObj(c.data)||c.data.region!=="local"||
  !Object.keys(c.data).every(k=>["label","region","grantedPermissions","createdAt"].includes(k))||
  !Array.isArray(c.data.grantedPermissions)||c.data.grantedPermissions.length!==1||
  c.data.grantedPermissions[0]!=="No cloud access — the sandbox runs inside Zenith and simulates deployments.")return refuse("target_unavailable");
 const [installed]=await tx.query<{complete:boolean}>(`select to_regclass('platform.operations') is not null and to_regclass('platform.resources') is not null as complete`);
 if(installed?.complete!==true)return refuse("target_unavailable");
 // The old product has no common per-env lock for op/resource insertions. A tiny non-waiting SHARE lock on
 // CONFIRM only closes the empty-predicate race in a disposable local installation; never reuse this route live.
 if(confirm)await tx.query("lock table platform.operations,platform.resources,public.revisions,public.deployments in share mode nowait");
 const args=[sc.workspaceId,sc.projectId,sc.environmentId];
 const occupied=await tx.query(`select 1 where exists(select 1 from public.deployments where workspace_id=$1 and (project_id=$2 or environment_id=$3))
  or exists(select 1 from public.revisions where workspace_id=$1 and project_id=$2)
  or exists(select 1 from platform.operations where workspace_id=$1 and (project_id=$2 or environment_id=$3))
  or exists(select 1 from platform.resources where workspace_id=$1 and (project_id=$2 or environment_id=$3))`,args);
 if(occupied.length)return refuse("target_unavailable");
 return {kind:"local-sandbox" as const,region:"local",connectionId:e.connection_id,connectionVersion:n(c.version),connectionData:c.data};
}
