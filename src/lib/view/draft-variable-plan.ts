import type { ActionPlan } from "@/lib/actions/core";
import { isManifestConfigKey } from "@/lib/view/service-config-comparison";

export const VARIABLE_PLAN_BLOCKED = "This change cannot be applied. Check your access, the draft entry and the workspace secret store, then review again.";
export const PROJECT_SECRET_SCOPE_NOTICE = "This is a shared secret, not an environment-specific value. Every service in this workspace using the reference can be affected.";
const REQUIRED_APPROVAL = "Approval is required. This panel cannot authorize the change.";
const INCOMPLETE = "The plan includes consequences this panel cannot safely summarize. Nothing can be applied here.";

/** Unlike the legacy editor, this compact surface never prints prose/locators from the server's plan or errors. */
export function privateVariablePlan(action:string,input:Record<string,unknown>,plan:ActionPlan) {
 const key=input.key, r=plan.variableReview;
 const expected=action==="system.setEnvVar"?(input.value===null?"remove-literal":"set-literal"):action==="system.rotateSecret"?"rotate-secret":
   action==="system.removeSecret"?"remove-secret":action==="system.setSecret"?(typeof input.secretValue==="string"?"store-secret":"record-reference"):null;
 const allowed=expected && isManifestConfigKey(key) && r?.serviceId===input.serviceId && r?.key===key && r?.operation===expected &&
   typeof r.workspaceId==="string" && !!r.workspaceId && typeof r.projectId==="string" && !!r.projectId && typeof r.draftVersion==="string" && !!r.draftVersion &&
   Number.isSafeInteger(r.coveredWarnings) && r.coveredWarnings>=0 && r.coveredWarnings===plan.warnings.length;
 const fallback={summary:"Review configuration change",details:[] as string[],warnings:[] as string[]};
 if(plan.blocked)return {...fallback,blocked:VARIABLE_PLAN_BLOCKED};
 if(plan.requiresApproval)return {...fallback,blocked:REQUIRED_APPROVAL};
 if(!allowed||!r)return {...fallback,blocked:INCOMPLETE};
 const warnings:string[]=[],details:string[]=[];
 const serviceNote="This action does not deploy or restart the service.";
 const summary={
   "set-literal":"Set the draft value for ","remove-literal":"Remove draft variable ","store-secret":"Store a new value for ",
   "record-reference":"Record a draft reference for ","rotate-secret":"Rotate the stored value for ","remove-secret":"Remove secret reference ",
 }[r.operation]+key;
 switch(r.operation){
  case "set-literal": details.push("The literal is saved in the project draft, not the secret store."); break;
  case "remove-literal": details.push("Removes this explicit key from the service draft."); break;
  case "record-reference": details.push("Records a shared reference, not an environment-specific value. No value is stored or verified."); break;
  case "store-secret":
    if(r.stored!=="new"&&r.stored!=="replaced")return {...fallback,blocked:INCOMPLETE};
    details.push(r.stored==="new"?"Writes the value to the workspace secret store and records the reference.":"Replaces the stored value and records its reference in the service draft.");
    details.push(PROJECT_SECRET_SCOPE_NOTICE);
    if(r.replacesLiteral)warnings.push("Existing revisions can still contain the old literal.");
    break;
  case "rotate-secret": details.push(PROJECT_SECRET_SCOPE_NOTICE,"Replaces the stored value, not the manifest reference. The previous stored value cannot be recovered."); break;
  case "remove-secret":{
    const actionDetail={kept:"Other consumers still need the stored value, so it stays in the secret store.",deleted:"The last reference is being removed. Its stored value is also permanently deleted; it cannot be recovered.",absent:"There is no value in the workspace secret store; only the reference is removed.",external:"Only the draft reference is removed. A value in your own secret manager is untouched."};
    if(!r.stored||!(r.stored in actionDetail))return {...fallback,blocked:INCOMPLETE};
    const consequence=actionDetail[r.stored as keyof typeof actionDetail]; if(r.stored==="deleted")warnings.push(consequence);else details.push(consequence);
    warnings.push("A service that requires this key may fail on its next deployment."); break;
  }
 }
 if(r.shared&&r.operation!=="remove-secret")warnings.push("Other services share this reference. A stored-value change also affects those consumers.");
 details.push(serviceNote);
 // Known warnings are converted to typed, bounded prose. Unknown warnings do
 // not inherit consent just because their count matches a previous version.
 const covered=(w:string)=>{
   if(r.operation==="rotate-secret"||r.operation==="store-secret"){
     if(w==="Services already running keep the copy they were given at deploy time. A next deployment may require separately qualified secret delivery."||w==="Services already running keep the copy they were given at deploy time. They pick this up on the next deploy, not now.")return true;
     if(r.shared && r.operation==="rotate-secret" && (w.includes(" is shared. Replacing its stored source affects ")||w.includes(" is shared. Rotating it re-credentials "))&&w.endsWith("give that one its own reference with system.setSecret first."))return true;
     if(r.shared && r.operation==="store-secret" && w.includes(" also read ")&&w.endsWith("Store it under a reference of its own instead if that is not what you mean."))return true;
     if(r.replacesLiteral&&r.operation==="store-secret"&&w.includes(" currently holds a plaintext value on ")&&w.endsWith("the old one survives only in revisions already recorded."))return true;
   }
   if(r.operation==="remove-secret"){
     if(w.endsWith(" loses "+key+" at the next deploy and will fail at runtime if it still reads it."))return true;
     if(w==="Anything already running keeps the value it was given at deploy time until it is redeployed — removing it here does not pull it out of a live container.")return true;
     if(r.stored==="kept"&&w.startsWith("The only thing left reading ")&&w.endsWith(" with system.setSecret and remove that."))return true;
   }
   return false;
 };
 if(plan.variableViewPrepared?plan.warnings.some(w=>!warnings.includes(w)):plan.warnings.some(w=>!covered(w)))return {...fallback,blocked:INCOMPLETE};
 return {summary,details,warnings,blocked:undefined};
}

/** This is a bounded consequence comparison, not a capability or permission token.
 * Never put literal bytes, secret locators or actor names in the client receipt. */
export function variableEffect(plan:ActionPlan, action:string, input:Record<string,unknown>) {
 const view=privateVariablePlan(action,input,plan), v=plan.variableReview;
 if(view.blocked||!v)return undefined;
 return JSON.stringify([v.workspaceId,v.projectId,v.draftVersion,v.serviceId,v.key,v.operation,v.stored??null,v.storedVersion??null,v.storedObservedAt??null,!!v.shared,!!v.replacesLiteral,plan.risk,!!plan.requiresApproval,plan.requiredRole??null,plan.costDeltaUsd,view.warnings]);
}
