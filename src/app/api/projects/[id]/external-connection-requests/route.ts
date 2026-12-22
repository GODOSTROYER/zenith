/** Requesting or withdrawing operator review changes one private ledger, not runtime configuration. No public operator decision. */
import type {NextRequest} from "next/server";
import {ApiError,currentRequest,json,route} from "@/lib/server/context";
import {assertBrowserSession} from "@/app/api/platform/v1/_lib/browser";
import {isBrokerError} from "@/lib/capabilities/errors";
import {isSupabaseConfigured} from "@/lib/supabase/env";
import {platformDb} from "@/lib/controlplane/db/open";
import {assertDefaultMcpProductTopology} from "@/lib/controlplane/db/repos/workflow-start-deploy-authority";
import {externalRequestBoundary,externalRequestIngress,externalRequestProject} from "@/lib/beta/external-connections/request-ingress";
import {listExternalConnectionRequestKeys,proposeExternalConnectionRequest,submitExternalConnectionRequest,readExternalConnectionRequest,withdrawExternalConnectionRequest} from "@/lib/beta/external-connections/requests";
import {planId,planReviewFreshness} from "@/lib/view/scoped-external-plan";
import {orderQuery,orderReply,orderWrite,orderCodes,type OrderCode,type OrderReply} from "@/lib/view/external-request-wire";
import {readOrderBody} from "./body";

export const runtime="nodejs",dynamic="force-dynamic";
const output=(data:unknown,status=200)=>{const r=json(data,status);r.headers.set("cache-control","private, no-store, max-age=0");r.headers.set("vary","Cookie, X-Zenith-Workspace");r.headers.set("referrer-policy","no-referrer");return r;};
const deny=(status=404,code:OrderCode="unavailable")=>output({ok:false,code},status);
const errorResponse=(err:unknown)=>{
  if(err instanceof ApiError&&err.platformCode==="mfa_required")return deny(403,"verification_required");
  const s=err instanceof ApiError||isBrokerError(err)?err.status:503;
  return s===400||s===415||s===413?deny(400,"invalid_input"):s>=500?deny(503):deny();
};
const nativeFailure=(code:unknown)=>{
  if(code==="not_authorized"||code==="not_found")return deny();
  if(code==="invalid_input")return deny(400,"invalid_input");
  const parsed=orderCodes.safeParse(code);return !parsed.success||code==="unavailable"?deny(503):deny(409,parsed.data);
};
async function current(req:NextRequest,projectId:string,mutation:boolean){
  if(externalRequestProject(req.nextUrl.pathname)!==projectId)throw new ApiError("Unavailable.",404);
  const a=currentRequest(),u=a?.user,ws=a?.workspace?.id,m=a?.member;
  if(!isSupabaseConfigured()||!m||!u||!ws||m.id!==u.id||m.workspaceId!==ws||m.role!=="admin"||
     !planId.safeParse(ws).success||!planId.safeParse(u.id).success||req.headers.get("x-zenith-workspace")!==ws)throw new ApiError("Unavailable.",404);
  const proof=await assertBrowserSession(req,{mutation});if(proof.principal.kind!=="user"||proof.principal.id!==u.id||proof.workspaceId!==ws)throw new ApiError("Unavailable.",404);
  req.signal.throwIfAborted();const db=await platformDb();await assertDefaultMcpProductTopology(db);req.signal.throwIfAborted();
  return {db,subject:{workspaceId:ws,actorId:u.id},scope:{workspaceId:ws,principalId:u.id,projectId}};
}
function publicReply(data:unknown){
  const v=orderReply.safeParse(data);return !v.success||v.data.view==="proposal"&&planReviewFreshness(v.data.proposal.expiresAt)!=="valid"?deny(503):output(v.data);
}
type Read=Extract<Awaited<ReturnType<typeof readExternalConnectionRequest>>,{ok:true}>["request"];
function recordProjection(r:Read){
  return r===null?null:{requestId:r.requestId,profile:r.profile,selectedKeys:r.selectedKeys,state:r.state,version:r.version,requestedAt:r.requestedAt,updatedAt:r.updatedAt,
    canWithdraw:r.canWithdraw,effect:r.effect,setup:r.setup,keyStates:r.keyStates.map(k=>({key:k.key,state:k.state}))};
}
const get=route<{id:string}>({storedRecordReadOnly:true,existingMembershipRead:true,workspaceRole:"admin",errorResponse},async(req,{id:projectId})=>{
  if(req.nextUrl.search.length>1024)return deny(400,"invalid_input");
  const q=req.nextUrl.searchParams,one:Record<string,unknown>=Object.create(null),key=q.getAll("key");
  for(const [k,v] of q){if(k==="key")continue;if(Object.hasOwn(one,k)||!["environmentId","serviceId","profile","view","requestId"].includes(k))return deny(400,"invalid_input");one[k]=v;}
  if(key.length>0)one.selectedKeys=key;if(q.size>7)return deny(400,"invalid_input");
  const p=orderQuery.safeParse(one);if(!p.success)return deny(400,"invalid_input");
  const {db,subject,scope}=await current(req,projectId,false),{environmentId,serviceId,profile}=p.data;
  const base={projectId,environmentId,serviceId,profile},cfg=externalRequestIngress();if(!cfg||cfg.origin!==req.nextUrl.origin)return deny();
  const common={ok:true,scope:{...scope,environmentId,serviceId},profile,requestEnabled:cfg.stage==="request"};
  if(p.data.view==="keys"){
    const r=await listExternalConnectionRequestKeys(db,subject,base);if(!r.ok)return nativeFailure(r.code);
    if(r.profile!==profile)return deny(503);return publicReply({...common,view:"keys",eligibleKeySets:r.eligibleKeySets});
  }
  if(p.data.view==="proposal"){
    if(!common.requestEnabled)return deny(409,"request_paused");
    const r=await proposeExternalConnectionRequest(db,subject,{...base,selectedKeys:p.data.selectedKeys});if(!r.ok)return nativeFailure(r.code);
    if(r.profile!==profile||r.selectedKeys.join("/")!==p.data.selectedKeys.join("/"))return deny(503);
    return publicReply({...common,view:"proposal",proposal:{profile:r.profile,selectedKeys:r.selectedKeys,proposalToken:r.proposalToken,expiresAt:r.expiresAt,
      effect:r.effect,setup:r.setup,keyStates:r.keyStates.map(k=>({key:k.key,state:k.state}))}});
  }
  const r=await readExternalConnectionRequest(db,subject,{...base,...(p.data.requestId?{requestId:p.data.requestId}:{})});if(!r.ok)return nativeFailure(r.code);
  if(r.request&&p.data.requestId&&r.request.requestId!==p.data.requestId)return deny(503);
  return publicReply({...common,view:"status",request:recordProjection(r.request)});
});
// workspaceRole:"admin" is required by the narrow ledger-write exception. The common wrapper checks the live session and requires MFA step-up *before* the handler.
const post=route<{id:string}>({externalConnectionRecordWrite:true,workspaceRole:"admin",errorResponse},async(req,{id:projectId})=>{
  const p=orderWrite.safeParse(await readOrderBody(req));if(!p.success)return deny(400,"invalid_input");
  const {db,subject,scope}=await current(req,projectId,true),{environmentId,serviceId,profile,requestId}=p.data;
  const common={projectId,environmentId,serviceId,profile,requestId},cfg=externalRequestIngress();if(!cfg||cfg.origin!==req.nextUrl.origin)return deny();
  if(p.data.operation==="submit"&&cfg.stage!=="request")return deny(409,"request_paused");
  const r=p.data.operation==="submit"?await submitExternalConnectionRequest(db,subject,{...common,selectedKeys:p.data.selectedKeys,proposalToken:p.data.proposalToken})
    :await withdrawExternalConnectionRequest(db,subject,{...common,expectedVersion:p.data.expectedVersion});
  if(!r.ok)return nativeFailure(r.code);
  if(!r.request||r.request.requestId!==requestId||r.request.profile!==profile||
    (p.data.operation==="submit"&&r.request.selectedKeys.join("/")!==p.data.selectedKeys.join("/"))||
    (p.data.operation==="withdraw"&&r.request.state!=="withdrawn"))return deny(503);
  const response={ok:true as const,scope:{...scope,environmentId,serviceId},profile,requestEnabled:cfg.stage==="request",view:"status" as const,request:recordProjection(r.request)} satisfies Partial<OrderReply>;
  return publicReply(response);
});
type Ctx={params:Promise<{id:string}>};
export const GET=(r:NextRequest,c:Ctx)=>externalRequestBoundary(r,"GET")?get(r,c):deny();
export const POST=(r:NextRequest,c:Ctx)=>externalRequestBoundary(r,"POST")?post(r,c):deny();
const noMethod=()=>{const r=deny(405);r.headers.set("allow","GET, POST");return r;};
export const PUT=noMethod,PATCH=noMethod,DELETE=noMethod,OPTIONS=noMethod;
export const HEAD=()=>{const r=noMethod();return new Response(null,{status:r.status,headers:r.headers});};
