import type {CloudConnection,Deployment,Environment,Project,ProviderId,RequestedDeploymentPlacement,Revision} from "@/lib/domain/types";
import {safeCloudLabel} from "./cloud-label";

const valid=(x:unknown):x is string=>typeof x==="string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(x);
const productRef=(x:unknown):x is string=> valid(x) && (/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x)||!/\d{12}/.test(x))
  && !/^(?:(?:AKIA|ASIA)[A-Z0-9]{16}$|gh[pousr]_|github_pat_|(?:sk|rk)[-_]|arn[-:.]|vault[-:])/i.test(x);
const validRegion=(x:unknown):x is string=>typeof x==="string" && /^[a-z][a-z0-9-]{0,62}$/.test(x);
const providers:Record<ProviderId,string>={aws:"AWS",sandbox:"Local sandbox",localstack:"LocalStack",gcp:"Google Cloud",azure:"Azure",kubernetes:"Kubernetes",zenith:"Zenith"};
const providerOf=(v:unknown):v is ProviderId=>typeof v==="string" && Object.hasOwn(providers,v);
function safeLabel(value:unknown,provider:ProviderId){
  if(provider==="sandbox" || provider==="localstack") return providers[provider];
  if(typeof value!=="string" || /(?:\b(?:svc|service|deployment|connection|role|revision)[_:-][a-z0-9_-]{3,}|\b(?:gh[pousr]_|github_pat_|(?:sk|rk)[-_])[A-Za-z0-9_-]{8,}|[=\/\\]|(?:AKIA|ASIA)[A-Z0-9]{16}|[a-z0-9_-]{38,})/i.test(value))return providers[provider];
  return safeCloudLabel(value,providers[provider]);
}
/** Capture only verified record linkage from the request path, before any async
 * external operation. No customer account identifiers, role ARNs, output URLs,
 * current permissions or provider diagnostics are part of this receipt. */
export function snapshotRequestedPlacement(
  run:{id:string;projectId:string;environmentId:string;revisionId:string},workspaceId:string|undefined,
  project:Pick<Project,"id"|"workspaceId">|undefined,env:Pick<Environment,"id"|"projectId"|"connectionId"|"region">,
  revision:Pick<Revision,"id"|"projectId">,connections:readonly CloudConnection[],
):RequestedDeploymentPlacement|undefined {
  if(!valid(workspaceId)||!valid(run.id)||!valid(run.projectId)||!valid(run.environmentId)||!valid(run.revisionId)||
    project?.workspaceId!==workspaceId||project.id!==run.projectId||env.id!==run.environmentId||env.projectId!==project.id||
    revision.id!==run.revisionId||revision.projectId!==project.id||!validRegion(env.region)) return;
  const targets=connections.filter(c=>c.id===env.connectionId&&c.workspaceId===workspaceId);
  if(targets.length!==1||!productRef(targets[0].id)||!providerOf(targets[0].provider))return;
  const c=targets[0];
  if(!safeRecordedRegion(env.region,c.provider))return;
  return {source:"request-v1",deploymentId:run.id,workspaceId,projectId:project.id,environmentId:env.id,revisionId:revision.id,
    targetRecordId:c.id,provider:c.provider,label:safeLabel(c.label,c.provider),region:env.region};
}
type RunRef=Pick<Deployment,"id"|"projectId"|"environmentId"|"revisionId"|"requestedPlacement">;
/** Explicit wire allowlist: never spread deserialized historical metadata. */
function safeRecordedRegion(region:unknown,provider:ProviderId):region is string {
  return validRegion(region) && !/secret|passw|token|credential|[0-9]{12}|^[a-z0-9]{32,}$/i.test(region)
    && (provider!=="aws" || /^[a-z]{2}(?:-gov|-iso[a-z]?)?-[a-z]+-[1-9]\d?$/.test(region));
}
function publicPlacement(d:RunRef,workspaceId?:string):RequestedDeploymentPlacement|undefined {
  const s=d.requestedPlacement;
  if(!s||s.source!=="request-v1"||!valid(workspaceId)||s.workspaceId!==workspaceId||!valid(d.id)||s.deploymentId!==d.id||
    !valid(d.environmentId)||s.environmentId!==d.environmentId||!valid(d.projectId)||s.projectId!==d.projectId||
    !valid(d.revisionId)||s.revisionId!==d.revisionId||!productRef(s.targetRecordId)||!providerOf(s.provider)||!safeRecordedRegion(s.region,s.provider)) return;
  return {source:"request-v1",workspaceId,projectId:d.projectId,environmentId:d.environmentId,revisionId:d.revisionId,
    deploymentId:d.id,targetRecordId:s.targetRecordId,provider:s.provider,label:safeLabel(s.label,s.provider),region:s.region};
}
type EnvironmentRef=Pick<Environment,"id"|"projectId"|"deployedRevisionId">;
export type RecordedDeploymentTarget={state:"unavailable"}|{state:"recorded";label:string;provider:string;region:string};
/** Selected attempt only. The captured request is not actual execution, a later retry, IAM or current availability. */
export function attemptRequestedTarget(d:RunRef|undefined,workspaceId?:string,projectId?:string,environmentId?:string):RecordedDeploymentTarget{
  if(!d||!valid(projectId)||!valid(environmentId)||d.projectId!==projectId||d.environmentId!==environmentId)return {state:"unavailable"};
  const s=publicPlacement(d,workspaceId);
  return s?{state:"recorded",label:s.label,provider:providers[s.provider],region:s.region}:{state:"unavailable"};
}
/** Do not construct environment from run fields. The caller supplies an independently authorized current environment row. */
export function currentConfiguredTarget({workspaceId,projectId,environmentId,environment,connections}:{
    workspaceId?:string;projectId?:string;environmentId?:string;
    environment:Pick<Environment,"id"|"projectId"|"connectionId"|"region"|"target">|undefined;
    connections:readonly Pick<CloudConnection,"id"|"workspaceId"|"provider"|"label"|"region">[];
}):RecordedDeploymentTarget{
  if(!valid(workspaceId)||!valid(projectId)||!valid(environmentId)||!environment||environment.projectId!==projectId||
    environment.id!==environmentId||!productRef(environment.connectionId))return {state:"unavailable"};
  const rows=connections.filter(c=>c.id===environment.connectionId&&c.workspaceId===workspaceId),c=rows[0];
  if(rows.length!==1||!providerOf(c.provider)||!safeRecordedRegion(environment.region,c.provider)||
    (environment.target&&(environment.target.region!==environment.region||environment.target.provider!==c.provider)))return {state:"unavailable"};
  // Environment region is independently configured, not necessarily the account's default region.
  return {state:"recorded",label:safeLabel(c.label,c.provider),provider:providers[c.provider],region:environment.region};
}
/** Guard the existing deployment wire shape's optional receipt independently; leave legacy snapshot/step/permission semantics alone. */
export function withPublicRequestedPlacement(d:Deployment,workspaceId?:string):Deployment{
  if(!Object.hasOwn(d,"requestedPlacement"))return d;
  const copy={...d};delete (copy as {requestedPlacement?:RequestedDeploymentPlacement}).requestedPlacement;
  const receipt=publicPlacement(d,workspaceId);return receipt?{...copy,requestedPlacement:receipt}:copy;
}
/** Two different timestamps/revisions are not joined. Legacy runs lack this
 * field; changes to today's account cannot supply missing historical evidence. */
export function recordedDeploymentTarget(
  env:EnvironmentRef,d?:Deployment,workspaceId?:string,history?:RequestedDeploymentPlacement|null
):RecordedDeploymentTarget {
  // A current bootstrap that found no unique historical success wins over the
  // newest attempt, even when two deployments reused the very same revision.
  // Direct per-run consumers (undefined history) can still show the exact run.
  if(history===null)return {state:"unavailable"};
  const latest=d && d.status==="succeeded" && d.environmentId===env.id && d.projectId===env.projectId && d.revisionId===env.deployedRevisionId
    ? publicPlacement(d,workspaceId) : undefined;
  const older=history && history.environmentId===env.id && history.projectId===env.projectId && history.revisionId===env.deployedRevisionId
    ? publicPlacement({id:history.deploymentId,projectId:env.projectId,environmentId:env.id,revisionId:history.revisionId,requestedPlacement:history},workspaceId) : undefined;
  const s=history!==undefined ? older : latest;
  return s?{state:"recorded",label:s.label,provider:providers[s.provider],region:s.region}:{state:"unavailable"};
}

/** Bootstrap already scans these rows. Preserve one latest attempt, plus a
 * tiny immutable receipt for the distinct recorded revision, without exposing
 * other attempts, their outputs, raw identifiers, or account configuration. */
export function workspaceDeploymentPlacement(workspaceId:string,environments:readonly EnvironmentRef[],runs:readonly Deployment[]){
  const owners=new Map<string,EnvironmentRef|null>();
  for(const e of environments)owners.set(e.id,owners.has(e.id)?null:e);
  const latest=new Map<string,Deployment>();
  const historical=new Map<string,Deployment|null>();
  for(const run of runs){
    const env=owners.get(run.environmentId);
    if(!env||run.projectId!==env.projectId)continue;
    const prior=latest.get(env.id);
    if(!prior||prior.createdAt<run.createdAt)latest.set(env.id,run);
    if(run.status==="succeeded" && env.deployedRevisionId===run.revisionId){
      historical.set(env.id,historical.has(env.id)?null:run);
    }
  }
  const deployments:Deployment[]=[];
  const recordedPlacements:Record<string,RequestedDeploymentPlacement>=Object.create(null);
  for(const e of environments){
    if(!owners.get(e.id))continue;
    const last=latest.get(e.id);
    if(last)deployments.push(withPublicRequestedPlacement(last,workspaceId));
    const historic=historical.get(e.id);
    const h=historic && publicPlacement(historic,workspaceId);
    if(h)recordedPlacements[e.id]=h;
  }
  return {deployments,recordedPlacements};
}
