import type {Deployment,DeploymentStatus} from "@/lib/domain/types";
import {isOverviewAttempt,overviewAttemptSteps,reviewRecordId} from "./overview-record-scope";

export interface HistoryScope {workspaceId:string;projectId:string;environmentId:string}
export interface RunReadEnvelope {scope?:Partial<HistoryScope>&{deploymentId?:string};deployment?:Deployment}
type Page={scope?:Partial<HistoryScope>;deployments:Deployment[];total:number;nextCursor?:string};
const statuses:ReadonlySet<DeploymentStatus>=new Set(["planning","awaiting_approval","applying","verifying","succeeded","failed","rolling_back","rolled_back","cancelled"]);
export const historyUnavailable=()=>new Error("This deployment record is unavailable in the selected project and environment.");
// A marked native record is an index entry only. A malformed or future protocol must never fall back to legacy controls.
export function scopedAttempt(row:Deployment|undefined,projectId:string,environmentId:string,workspaceId?:string):Deployment|undefined {
  if(!isOverviewAttempt(row,projectId,environmentId)||!statuses.has(row.status)||!Array.isArray(row.steps)||!Array.isArray(row.outputs)||
    typeof row.changeSummary!=="string"||typeof row.createdAt!=="string" || (row.previousRevisionId!==undefined&&!reviewRecordId(row.previousRevisionId)))return;
  if(workspaceId && "workspaceId" in row && row.workspaceId!==workspaceId)return;
  if(row.executionProtocol!==undefined && (row.executionProtocol!=="explicit-v1" || row.guidedReviewHeld===true ||
    row.executor!=="workflow" || !reviewRecordId(row.operationId)))return;
  return overviewAttemptSteps(row);
}
export function historyScopeMatches(expected:HistoryScope,actual?:Partial<HistoryScope>):boolean {
  return !!actual && actual.workspaceId===expected.workspaceId && actual.projectId===expected.projectId && actual.environmentId===expected.environmentId;
}
export function checkedHistoryPage(want:HistoryScope,page?:Page):Omit<Page,"scope">&{scope:HistoryScope} {
  if(!page||!historyScopeMatches(want,page.scope)||!Array.isArray(page.deployments)||!Number.isSafeInteger(page.total)||page.total<page.deployments.length||
    (page.nextCursor!==undefined&&(!/^[0-9]{1,12}$/.test(page.nextCursor)||!page.deployments.length)))throw historyUnavailable();
  const rows:Deployment[]=[],seen=new Set<string>();
  for(const d of page.deployments){const row=scopedAttempt(d,want.projectId,want.environmentId,want.workspaceId);if(!row||seen.has(row.id))throw historyUnavailable();seen.add(row.id);rows.push(row);}
  return {...page,scope:want,deployments:rows};
}
export function checkedRequestedAttempt(want:HistoryScope,id:string,reply:RunReadEnvelope,environmentIds:readonly string[],explicitEnv?:string|null):Deployment {
  const env=reply?.scope?.environmentId;
  if(!reviewRecordId(id)||!reviewRecordId(env)||environmentIds.filter(candidate=>candidate===env).length!==1||(explicitEnv!=null&&env!==explicitEnv)||
    !historyScopeMatches({...want,environmentId:env},reply?.scope)||reply?.scope?.deploymentId!==id||reply.deployment?.id!==id)throw historyUnavailable();
  const row=scopedAttempt(reply.deployment,want.projectId,env,want.workspaceId);if(!row)throw historyUnavailable();return row;
}

/** Two independent reads may update status/steps, never the identity of the deployment they describe. */
export function sameAttemptIdentity(a:Deployment,b:Deployment):boolean {
  return a.id===b.id && a.projectId===b.projectId && a.environmentId===b.environmentId && a.revisionId===b.revisionId &&
    a.operationId===b.operationId && a.executionProtocol===b.executionProtocol && (a.guidedReviewHeld===true)===(b.guidedReviewHeld===true) && a.previousRevisionId===b.previousRevisionId && a.createdAt===b.createdAt;
}
