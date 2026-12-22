import {db} from "@/lib/db/store";
import {inspectImmutableRetry,recheckImmutableRetry} from "@/lib/actions/defs/inspect-immutable-retry";
import {demoAuthActive,refuseIfAuthUnconfigured} from "@/lib/server/auth-mode";
import {ApiError,buildCtx,currentRequest,json,requireWorkspace,route} from "@/lib/server/context";
import {isNavigator} from "@/lib/server/actor";
import {clampRetryAfter,isBackpressureError} from "@/lib/ops/errors";
import {RETRY_EVIDENCE_MS,retryRecordId,sameRetryScope,type RetryScope,type RetryEligibilityWire} from "@/lib/view/retry-eligibility";
export const dynamic="force-dynamic";
const hidden=()=>new ApiError("Retry check unavailable.",404);
const qs=["workspace","principal","project","env","revision"] as const;
function failure(err:unknown){
  const status=err instanceof ApiError?err.status:isBackpressureError(err)?err.status:503;
  const response=json({error:{message:"Retry check unavailable."}},status);
  if(isBackpressureError(err))response.headers.set("retry-after",String(clampRetryAfter(err.retryAfterSec)));
  return response;
}
/** Does not initialize the provider runtime, resume work, make a plan or invoke an action. */
export const GET=route<{id:string}>({storedRecordReadOnly:true,errorResponse:failure},async(req,{id})=>{
  const p=req.nextUrl.searchParams;
  if(isNavigator(req)||!retryRecordId(id)||[...p.keys()].some(k=>!(qs as readonly string[]).includes(k))||
      qs.some(k=>p.getAll(k).length!==1||!retryRecordId(p.get(k))))throw hidden();
  const projectId=p.get("project")!,environmentId=p.get("env")!,revisionId=p.get("revision")!;
  function authorize():RetryScope {
    const state=currentRequest(),u=state?.user;
    if(!u&&!demoAuthActive()){refuseIfAuthUnconfigured();throw new ApiError("Retry check unavailable.",401);}
    const workspaceId=requireWorkspace().id,principalId=u?.id??"local";
    if(workspaceId!==p.get("workspace")||principalId!==p.get("principal"))throw hidden();
    const d=db(),members=d.members.filter(m=>m.workspaceId===workspaceId&&m.id===principalId);
    const role=members.length===1?members[0].role:!u&&!members.length&&demoAuthActive()?"admin":undefined;
    if(!role||!["admin","editor","viewer"].includes(role)||u&&(!state?.member||state.member.id!==u.id||state.member.workspaceId!==workspaceId||state.member.role!==role))
      throw new ApiError("Retry check unavailable.",403);
    const ps=d.projects.filter(x=>x.id===projectId),es=d.environments.filter(x=>x.id===environmentId),runs=d.deployments.filter(x=>x.id===id);
    if(ps.length!==1||ps[0].workspaceId!==workspaceId||es.length!==1||es[0].projectId!==projectId||runs.length!==1||
      runs[0].projectId!==projectId||runs[0].environmentId!==environmentId||runs[0].executionProtocol==="explicit-v1"||runs[0].revisionId!==revisionId)throw hidden();
    return {workspaceId,principalId,role,projectId,environmentId,deploymentId:id,revisionId};
  }
  const before=authorize(),ctx=buildCtx({projectId,environmentId},{id:before.principalId,type:"user",name:"Workspace member"});
  const inspected=await inspectImmutableRetry(ctx,{deploymentId:id,expectedRevisionId:revisionId});
  const now=authorize();if(!sameRetryScope(before,now))throw new ApiError("Retry check changed.",409);
  const final=inspected.ok?recheckImmutableRetry(ctx,{deploymentId:id,expectedRevisionId:revisionId},inspected.marker):inspected;
  const t=Date.now(),body:RetryEligibilityWire={scope:now,code:final.ok?"eligible":final.code,checkedAt:new Date(t).toISOString(),
    validUntil:new Date(t+RETRY_EVIDENCE_MS).toISOString(),...(final.ok?{approvalRequired:final.environment.policies.approvalRequired}:{})};
  return json(body);
});
