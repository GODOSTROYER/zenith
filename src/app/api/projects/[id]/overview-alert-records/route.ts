import {db} from "@/lib/db/store";
import {demoAuthActive,refuseIfAuthUnconfigured} from "@/lib/server/auth-mode";
import {ApiError,currentRequest,json,requireWorkspace,route,scopedProject} from "@/lib/server/context";
import {storedAlertOverview} from "@/lib/alerts/overview-observations";
import {safeAlertRecordId} from "@/lib/view/overview-alert-records";
export const dynamic="force-dynamic";
const unavailable=()=>new ApiError("Alert records unavailable for this selection.",404);
function safeFailure(e:unknown){if(e instanceof ApiError)return json({error:{message:"Alert records unavailable."}},e.status);}
/** Only scoped aggregates and a public internal incident handle. No new evaluation, dispatch, network, save or delivery. */
export const GET=route<{id:string}>({errorResponse:safeFailure},async(req,{id})=>{
  const ctx=currentRequest(),user=ctx?.user,member=ctx?.member;
  if(!user&&!demoAuthActive()){refuseIfAuthUnconfigured();throw new ApiError("Sign in to read alert records.",401);}
  const ws=requireWorkspace(),principalId=user?.id??"local";
  if(user&&(!member||member.id!==user.id||member.workspaceId!==ws.id||!["admin","editor","viewer"].includes(member.role)))throw new ApiError("Workspace access unavailable.",403);
  const q=req.nextUrl.searchParams;
  if(!safeAlertRecordId(id)||[...q.keys()].some(k=>!["env","workspace","principal"].includes(k))||
    ["env","workspace","principal"].some(k=>q.getAll(k).length!==1)||q.get("workspace")!==ws.id||q.get("principal")!==principalId)throw unavailable();
  const env=q.get("env");if(!safeAlertRecordId(env))throw unavailable();
  const p=scopedProject(id);if(p.workspaceId!==ws.id||p.id!==id)throw unavailable();
  const record=storedAlertOverview(db(),{workspaceId:ws.id,projectId:id,environmentId:env,principalId});
  if(!record)throw unavailable();return json(record);
});
