import type { CloudConnection, Environment, Project } from "@/lib/domain/types";
import type { SelectedAwsEnvironment } from "@/lib/beta/aws-target-preflight";
import { contentHash } from "@/lib/domain/hash";

export type SavedAwsOwner = "customer-owned" | "zenith-managed" | null;
export interface OwnershipSelection {projectId:string;owner:SavedAwsOwner;connectionId?:string;generation:number;observationKey?:string}
type Records={projects:ReadonlyArray<Pick<Project,"id"|"workspaceId">>;environments:readonly Environment[];connections:readonly CloudConnection[]};
export function publicOwnershipId(value:unknown):value is string {
  return typeof value==="string" && /^[A-Za-z0-9_-]{1,100}$/.test(value)
    && !/^(?:\d{12}|(?:AKIA|ASIA)[A-Z0-9]{16}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,})$/.test(value);
}
/** The saved selection is not independent ownership evidence. Only an authorized admin's caller may project it. */
export function savedAwsEnvironment(data:Records,workspaceId:string,environmentId:string) {
  if(!publicOwnershipId(workspaceId)||!publicOwnershipId(environmentId))return;
  const projects=new Set(data.projects.filter(p=>p.workspaceId===workspaceId).map(p=>p.id));
  const entries=data.environments.filter(e=>e.id===environmentId && projects.has(e.projectId));
  if(entries.length!==1)return;
  const env=entries[0];
  if(!publicOwnershipId(env.projectId)||data.projects.filter(p=>p.id===env.projectId).length!==1)return;
  const matches=data.connections.filter(c=>c.id===env.connectionId && c.workspaceId===workspaceId);
  const conn=matches.length===1 ? matches[0]:undefined;
  const owner = env.managementMode==="zenith_managed"?"customer-owned":env.managementMode==="fully_managed"?"zenith-managed":null;
  const request:SelectedAwsEnvironment={scope:{workspaceId,projectId:env.projectId,environmentId},managementMode:env.managementMode,
    target:env.target?{provider:env.target.provider,region:env.target.region}:undefined,region:env.region,
    connection:conn && publicOwnershipId(conn.id) ? {id:conn.id,provider:conn.provider,region:conn.region,
      platformId:conn.platformConnectionId,revoked:!!conn.revokedAt||conn.status!=="healthy"}:undefined};
  const generation=Number.isSafeInteger(env.connectionGeneration) && env.connectionGeneration!>=0 ? env.connectionGeneration! : 0;
  const key=JSON.stringify([request.scope,owner,env.target?.provider,env.target?.region,env.region,env.connectionId,generation,conn?.provider,conn?.region,conn?.platformConnectionId,conn?.status,conn?.revokedAt]);
  const selection:OwnershipSelection={projectId:env.projectId,owner,generation,...(conn&&publicOwnershipId(conn.id)?{connectionId:conn.id}:{}),
    // Local scheduling hint for a rerender, not IAM proof or a bearer capability.
    observationKey:contentHash(key)};
  return {request,selection,key};
}
