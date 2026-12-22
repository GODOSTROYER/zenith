/** Shared by the passive read, the reviewed plan, and execution. No engine import or action registration. */
import type {ActionContext} from "@/lib/actions/core";
import {db,q,revisionManifestAsync} from "@/lib/db/store";
import {diffManifests,validateManifest} from "@/lib/domain/graph";
import {emptyManifest} from "@/lib/domain/types";
import {environmentPricer} from "@/lib/cost/environment";
import {statefulDeletionBlock} from "@/lib/bridge/guards";
import {parseManifest} from "@/lib/resources/manifest-v2";
import {v2OnlySections} from "@/lib/resources/upgrade";
import type {RetryEligibilityCode} from "@/lib/view/retry-eligibility";
import {sandboxRetryGate} from "./retry-sandbox-guard";

type Held=Exclude<RetryEligibilityCode,"eligible">;
const hold=(code:Held,reason:string)=>({ok:false as const,code,reason});
const changed=()=>hold("review-changed","The selected retry or its policy changed. Review it again.");
const missing=()=>hold("scope-mismatch","The selected deployment is not available in this project and environment.");
export type RetryInput={deploymentId:string;expectedRevisionId?:string;expectedApprovalRequired?:boolean;expectedProduction?:boolean};
function locate(ctx:ActionContext,input:RetryInput){
  const store=db(),rows=store.deployments.filter(d=>d.id===input.deploymentId);
  if(rows.length!==1)return missing();
  const d=rows[0],ps=store.projects.filter(p=>p.id===d.projectId),es=store.environments.filter(e=>e.id===d.environmentId);
  if(ps.length!==1||ps[0].workspaceId!==ctx.workspaceId||es.length!==1||es[0].projectId!==ps[0].id||
    ctx.projectId!==undefined&&ctx.projectId!==ps[0].id||ctx.environmentId!==undefined&&ctx.environmentId!==es[0].id)return missing();
  const env=es[0],why=sandboxRetryGate(ctx,d,env,"retry");if(why)return hold(why.code,why.reason);
  if(!["production","staging","sandbox"].includes(env.class)||typeof env.policies?.approvalRequired!=="boolean"||typeof env.policies?.allowStatefulDeletion!=="boolean"||
    (input.expectedRevisionId!==undefined&&input.expectedRevisionId!==d.revisionId)||
    (input.expectedApprovalRequired!==undefined&&input.expectedApprovalRequired!==env.policies.approvalRequired)||
    (input.expectedProduction!==undefined&&input.expectedProduction!==(env.class==="production")))return changed();
  const revs=store.revisions.filter(r=>r.id===d.revisionId);
  if(revs.length!==1||revs[0].projectId!==ps[0].id||!Number.isSafeInteger(revs[0].number)||revs[0].number<1)
    return hold("revision-unavailable","The exact saved revision could not be read.");
  const baseline=env.deployedRevisionId&&store.revisions.filter(r=>r.id===env.deployedRevisionId);
  if(baseline&&(baseline.length!==1||baseline[0].projectId!==ps[0].id))return hold("baseline-unavailable","The current recorded revision could not be read.");
  const rev=revs[0],conn=q.connection(env.connectionId);
  // Capture scalars, not object references: the file store mutates records in place. Compare on every await boundary.
  const marker=JSON.stringify([ctx.actor.id,ctx.workspaceId,ctx.projectId,ctx.environmentId,d.id,d.projectId,d.environmentId,d.revisionId,d.previousRevisionId,d.status,d.createdAt,d.endedAt,d.requestedPlacement,
    rev.id,rev.number,rev.createdAt,env.id,env.name,env.class,env.connectionId,env.connectionGeneration??0,env.region,env.activeDeploymentId,env.deployedRevisionId,env.policies,env.target,
    conn?.region,conn?.status,conn?.revokedAt,conn?.platformConnectionId]);
  return {ok:true as const,stopped:d,revision:rev,environment:env,marker};
}
export function recheckImmutableRetry(ctx:ActionContext,input:RetryInput,marker:string){
  const now=locate(ctx,input);return !now.ok?now:now.marker!==marker?changed():now;
}
export async function inspectImmutableRetry(ctx:ActionContext,input:RetryInput){
  const s=locate(ctx,input);if(!s.ok)return s;
  const snapshot=await revisionManifestAsync(s.revision.id);
  let next=recheckImmutableRetry(ctx,input,s.marker);if(!next.ok)return next;
  if(!snapshot)return hold("revision-unavailable","The exact saved revision could not be read.");
  if(snapshot.version===2&&v2OnlySections(snapshot).length)return hold("revision-unsupported","The local engine cannot execute every part of this saved revision. Review the draft instead.");
  try{if(!parseManifest(snapshot).ok || validateManifest(snapshot).some(i=>i.level==="error"))return hold("revision-invalid","The saved revision did not pass validation. Review the draft instead.");}
  catch{return hold("revision-invalid","The saved revision did not pass validation. Review the draft instead.");}
  const live=s.environment.deployedRevisionId?await revisionManifestAsync(s.environment.deployedRevisionId):undefined;
  next=recheckImmutableRetry(ctx,input,s.marker);if(!next.ok)return next;
  if(s.environment.deployedRevisionId&&(!live||!parseManifest(live).ok||live.version===2&&v2OnlySections(live).length>0))return hold("baseline-unavailable","The current recorded revision could not be read.");
  const changes=diffManifests(live??emptyManifest(),snapshot,environmentPricer(s.environment));
  const deletion=await statefulDeletionBlock(s.environment,changes);
  next=recheckImmutableRetry(ctx,input,s.marker);if(!next.ok)return next;
  if(deletion)return hold("stateful-deletion","Retry would remove stored data protected by this environment’s deletion policy. Review the draft instead.");
  return {...next,changes};
}
