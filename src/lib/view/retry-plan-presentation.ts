import {retryRecordId} from "./retry-eligibility";
import type {ActionPlan} from "@/lib/actions/core";

/** Presentation for the local-only retry. A new/unknown warning must be reviewed, not leaked or silently dismissed. */
export function retryPlanPresentation(raw:ActionPlan,reviewed?:unknown):ActionPlan {
  const blocked:ActionPlan={summary:"Exact retry unavailable.",blocked:"This exact retry is no longer available. Close the review and recheck.",details:[],warnings:[],costDeltaUsd:0,risk:"high",requiresApproval:true,requiredRole:"editor"};
  if(!raw || typeof reviewed!=="boolean" || raw.requiresApproval!==reviewed || raw.blocked || raw.risk!=="high" || raw.requiredRole!=="editor" || typeof raw.requiresApproval!=="boolean" || !Array.isArray(raw.warnings))return blocked;
  const warnings:string[]=[];
  for(const warning of raw.warnings){
    if(warning==="Steps already completed on the stopped run are re-checked; this is not a resume.") continue;
    if(warning==="This plan deletes stateful resources. Their data will be destroyed.")
      warnings.push("This local plan deletes stateful resources and destroys their data.");
    else if(warning==="V2 settings are included in this change. The product cost estimate covers V1 services and resources; it does not price placement, native nodes or provider tuning.")
      warnings.push("The model does not estimate every setting in this saved definition.");
    else return {...blocked,blocked:"This plan includes a warning that this review cannot safely show. No retry can be confirmed here."};
  }
  return {summary:"Create a new local Sandbox run from the saved revision.",details:["Every step runs again. Your draft is not deployed.",raw.requiresApproval?"A separate approval is required before the new run applies.":"The new Sandbox run starts after confirmation."],
    warnings,costDeltaUsd:0,risk:"high",requiresApproval:raw.requiresApproval,requiredRole:"editor"};
}

/** Reuse the action’s public result shape. A failed or mismatched reply never identifies a new run. */
export function confirmedRetryRun(input:unknown,data:unknown):string|undefined {
  if(!input||typeof input!=="object"||!data||typeof data!=="object")return;
  const req=input as {deploymentId?:unknown;expectedRevisionId?:unknown}, out=data as {deploymentId?:unknown;revisionId?:unknown;retryOf?:unknown;simulated?:unknown};
  return retryRecordId(req.deploymentId)&&retryRecordId(req.expectedRevisionId)&&out.retryOf===req.deploymentId&&out.revisionId===req.expectedRevisionId&&out.simulated===true&&retryRecordId(out.deploymentId)&&out.deploymentId!==req.deploymentId?out.deploymentId:undefined;
}
