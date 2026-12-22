/** A retry is a separate, explicitly confirmed local rehearsal of one immutable revision.
 * A label or a current Sandbox alone cannot prove which target a previous run requested. */
import {db,isPostgres,q} from "@/lib/db/store";
import type {ActionContext} from "@/lib/actions/core";
import type {Deployment,Environment} from "@/lib/domain/types";
import {demoAuthActive} from "@/lib/server/auth-mode";
import {isServerless} from "@/lib/serverless";
import {attemptRequestedTarget,currentConfiguredTarget} from "@/lib/view/recorded-deployment-target";

export type SandboxRetryGateCode = "scope-mismatch"|"editor-required"|"unsupported-target"|"target-unrecorded"|"target-changed"|"not-stopped"|"newer-attempt"|"active-attempt"|"baseline-changed"|"production-approval";
const hold=(code:SandboxRetryGateCode,reason:string)=>({code,reason});
type Hold=ReturnType<typeof hold>;
const unsupported=()=>hold("unsupported-target","Retrying the same revision is only available on a healthy, local Sandbox connection. For other providers, review the saved draft and use the normal deployment workflow.");
const unknown=()=>hold("target-unrecorded","The original target is not recorded for this attempt. Review the current draft before planning another deployment.");
const targetChanged=()=>hold("target-changed","The local Sandbox account or environment region no longer matches the recorded retry target.");

/** Used by both the passive eligibility read and the final action gates. Reasons are static; never expose API/manifest errors. */
export function sandboxRetryGate(ctx:ActionContext,d:Deployment,env:Environment|undefined,stage:"retry"|"approve"):Hold|undefined{
  const saved=q.deployment(d.id), currentEnv=env&&q.environment(env.id);
  if(!saved||saved.projectId!==d.projectId||saved.environmentId!==d.environmentId||saved.revisionId!==d.revisionId||saved.createdAt!==d.createdAt)
    return hold("scope-mismatch","The selected deployment record changed. Reopen its recorded attempt.");
  d=saved;env=currentEnv;
  if(!env || env.id!==d.environmentId || env.projectId!==d.projectId ||
     q.project(d.projectId)?.workspaceId!==ctx.workspaceId || (ctx.projectId && ctx.projectId!==d.projectId) ||
     (ctx.environmentId && ctx.environmentId!==env.id))return hold("scope-mismatch","This deployment is not in the selected project and environment.");
  const memberships=db().members.filter(m=>m.workspaceId===ctx.workspaceId&&m.id===ctx.actor.id);
  const role=memberships.length===1?memberships[0].role:
    memberships.length===0&&ctx.actor.id==="local"&&demoAuthActive()?"admin":undefined;
  if(ctx.actor.type!=="user" || ctx.integration || (role!=="admin" && (stage==="approve" || role!=="editor")))
    return hold("editor-required",stage==="approve"?"A workspace admin must approve this retry directly in Zenith.":"A workspace editor must review an immutable retry directly in Zenith.");
  const rows=db().connections.filter(c=>c.id===env.connectionId);
  const c=rows.length===1?rows[0]:undefined;
  if(d.executionProtocol==="explicit-v1"||isPostgres()||isServerless()||d.guidedReviewHeld||(d.executor!==undefined&&d.executor!=="engine")||d.operationId!==undefined||d.workflowStartedAt!==undefined||
      !c||c.provider!=="sandbox"||c.workspaceId!==ctx.workspaceId||c.status!=="healthy"||c.revokedAt!==undefined||c.platformConnectionId!==undefined)return unsupported();
  if(stage==="retry" ? d.status!=="failed"&&d.status!=="cancelled" : d.status!=="awaiting_approval")
    return hold("not-stopped",stage==="retry"?"Only a failed or cancelled deployment can be retried.":"This retry is no longer awaiting approval.");
  if(q.deploymentsOf(env.id)[0]?.id!==d.id)
    return hold("newer-attempt","A newer deployment exists in this environment. Review its status before retrying.");
  if(env.activeDeploymentId)return hold("active-attempt","Another deployment holds this environment. Wait for it to settle and review again.");
  if((env.deployedRevisionId??null)!==(d.previousRevisionId??null))return hold("baseline-changed","The recorded revision changed after this run. Review a new deployment instead of retrying it.");
  if(env.class==="production"&&!env.policies.approvalRequired)return hold("production-approval","This production environment requires a separate deployment approval for a retry.");

  const checkOriginal=(run:Deployment):Hold|undefined=>{
    const target=attemptRequestedTarget(run,ctx.workspaceId,d.projectId,d.environmentId);
    if(target.state!=="recorded"||!run.requestedPlacement)return unknown();
    if(run.executionProtocol==="explicit-v1"||run.requestedPlacement.provider!=="sandbox"||(run.executor!==undefined&&run.executor!=="engine")||run.guidedReviewHeld||
      run.operationId!==undefined||run.workflowStartedAt!==undefined)return unsupported();
    if(run.requestedPlacement.targetRecordId!==c.id||run.requestedPlacement.region!==env.region ||
      currentConfiguredTarget({workspaceId:ctx.workspaceId,projectId:d.projectId,environmentId:d.environmentId,environment:env,connections:[c]}).state!=="recorded")return targetChanged();
  };
  const now=checkOriginal(d);
  if(now||stage==="retry")return now;
  // Approval must preserve the stopped request, not only the pending child row.
  const original=d.retryOf?q.deployment(d.retryOf):undefined;
  if(!original||original.id===d.id||original.projectId!==d.projectId||original.environmentId!==d.environmentId||
    original.revisionId!==d.revisionId||(original.status!=="failed"&&original.status!=="cancelled"))return unknown();
  return checkOriginal(original);
}

export function sandboxRetryRefusal(ctx:ActionContext,d:Deployment,env:Environment|undefined,stage:"retry"|"approve"){
  return sandboxRetryGate(ctx,d,env,stage)?.reason;
}
