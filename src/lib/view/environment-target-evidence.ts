import type {CloudConnection, Environment, ProviderId} from "@/lib/domain/types";
import {safeCloudLabel} from "./cloud-label";

export type TargetEvidenceState="loading"|"missing"|"unscoped"|"unproven"|"checked"|"attention"|"revoked";
export interface EnvironmentTargetEvidenceModel {
  state:TargetEvidenceState;
  label?:string;
  providerId?:ProviderId;
  region?:string;
  checkedAt?:string;
  href?:string;
}
type TargetEnv=Pick<Environment,"id"|"projectId"|"connectionId">;
type TargetConnection=Pick<CloudConnection,"id"|"workspaceId"|"label"|"provider"|"region"|"status"|"lastCheckedAt"|"revokedAt"|"createdAt">;
interface Input { env:TargetEnv; workspaceId?:string; projectId?:string; projectSlug?:string; connections?:readonly TargetConnection[];
  connectionsLoaded:boolean; now?:number; }
const internalId=(x:unknown):x is string=>typeof x==="string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(x);
const providers:readonly ProviderId[]=["aws","azure","gcp","kubernetes","localstack","sandbox","zenith"];
const dateRE=/^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
function instant(value:string|undefined):number|undefined {
  if(!value) return undefined;
  const parts=dateRE.exec(value); if(!parts) return undefined;
  const year=Number(parts[1]), month=Number(parts[2]), day=Number(parts[3]);
  if(month<1||month>12||day<1||day>new Date(Date.UTC(year,month,0)).getUTCDate())return undefined;
  const time=Date.parse(value);return Number.isFinite(time) ? time : undefined;
}

/** Record history, not a provider probe or a claim a workload is serving.
 * Resolve the saved target uniquely; never fill in a "first" workspace/account. */
export function environmentTargetEvidence(input:Input):EnvironmentTargetEvidenceModel {
  const {env,workspaceId,projectId,projectSlug}=input;
  if(!internalId(workspaceId)||!internalId(projectId)||!internalId(env.id)||env.projectId!==projectId) return {state:"unscoped"};
  if(!input.connectionsLoaded||!input.connections)return {state:"loading"};
  if(!internalId(env.connectionId)) return {state:"missing"};
  const matches=input.connections.filter(c=>c.workspaceId===workspaceId && c.id===env.connectionId);
  if(matches.length!==1) return {state:matches.length>1 ? "unscoped" : "missing"};
  const c=matches[0], providerId=providers.includes(c.provider)?c.provider:undefined;
  const label=safeCloudLabel(c.label,"Saved connection");
  const region=/^(?:[a-z]{2}(?:-(?:gov|iso|isob))?-[a-z]+-[1-9][0-9]?|local|localstack|sandbox)$/.test(c.region)?c.region:undefined;
  const href=internalId(projectSlug) ? "/p/"+encodeURIComponent(projectSlug)+"/cloud-accounts/health/"+encodeURIComponent(c.id)+"?env="+encodeURIComponent(env.id) : undefined;
  const base={label,providerId,region,href};
  if(c.revokedAt) return {...base,state:"revoked"};
  const at=instant(c.lastCheckedAt), created=instant(c.createdAt), now=input.now??Date.now();
  const checkedAt=at!==undefined && Number.isFinite(now) && at<=now && (created===undefined||created<=at) ? new Date(at).toISOString() : undefined;
  if(c.status==="degraded"||c.status==="disconnected")return {...base,state:"attention",checkedAt};
  if(c.status==="healthy" && checkedAt)return {...base,state:"checked",checkedAt};
  return {...base,state:"unproven"};
}
