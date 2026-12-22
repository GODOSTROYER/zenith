/** Existing authenticated administrator + exact native project/environment/service. No invitations, runtime boot, credentials, provider calls or writes. */
import type {NextRequest} from "next/server";
import {ApiError,currentRequest,json,route} from "@/lib/server/context";
import {assertBrowserSession} from "@/app/api/platform/v1/_lib/browser";
import {isBrokerError} from "@/lib/capabilities/errors";
import {isSupabaseConfigured} from "@/lib/supabase/env";
import {executionIngress} from "@/lib/beta/execution-ingress";
import {platformDb} from "@/lib/controlplane/db/open";
import {assertDefaultMcpProductTopology} from "@/lib/controlplane/db/repos/workflow-start-deploy-authority";
import {reviewExternalConnectionPlan} from "@/lib/beta/external-connections/plans";
import {planId,planIntent,planProfile,planResponse,planReviewFreshness} from "@/lib/view/scoped-external-plan";
export const runtime="nodejs", dynamic="force-dynamic";
const reply=(body:unknown,status=200)=>{const r=json(body,status);r.headers.set("cache-control","private, no-store, max-age=0");r.headers.set("vary","Cookie, X-Zenith-Workspace");r.headers.set("referrer-policy","no-referrer");return r;};
const deny=(status=404)=>reply({ok:false,code:status===400?"invalid_input":"unavailable"},status);
const errorResponse=(e:unknown)=>{
  const status=e instanceof ApiError||isBrokerError(e)?e.status:503;
  return deny(status===400?400:status>=500?503:404);
};
const get=route<{id:string}>({storedRecordReadOnly:true,existingMembershipRead:true,errorResponse},async(req,{id:projectId})=>{
  const q=req.nextUrl.searchParams,keys=["environmentId","serviceId","profile","intent"];
  if(q.size!==keys.length||keys.some(k=>q.getAll(k).length!==1)||!planId.safeParse(projectId).success||
    req.nextUrl.pathname!==`/api/projects/${encodeURIComponent(projectId)}/external-connection-plan`)return deny(400);
  const env=planId.safeParse(q.get("environmentId")),svc=planId.safeParse(q.get("serviceId")),p=planProfile.safeParse(q.get("profile")),i=planIntent.safeParse(q.get("intent"));
  if(!env.success||!svc.success||!p.success||!i.success)return deny(400);
  const actual=currentRequest(),user=actual?.user,member=actual?.member,workspaceId=actual?.workspace?.id;
  if(!isSupabaseConfigured()||!user||!member||!workspaceId||!planId.safeParse(workspaceId).success||!planId.safeParse(user.id).success||
     member.role!=="admin"||member.id!==user.id||member.workspaceId!==workspaceId)return deny();
  const proof=await assertBrowserSession(req,{mutation:false});
  if(proof.principal.kind!=="user"||proof.principal.id!==user.id||proof.workspaceId!==workspaceId)return deny();
  req.signal.throwIfAborted();
  const db=await platformDb();await assertDefaultMcpProductTopology(db);req.signal.throwIfAborted();
  const scope={workspaceId,principalId:user.id,projectId,environmentId:env.data,serviceId:svc.data};
  const result=await reviewExternalConnectionPlan(db,{workspaceId,actorId:user.id},{projectId,environmentId:env.data,serviceId:svc.data,profile:p.data,intent:i.data});req.signal.throwIfAborted();
  if(!result.ok)return deny(result.code==="invalid_input"?400:result.code==="unavailable"?503:404);
  if(result.status==="binding-records-reviewed"&&(planReviewFreshness(result.recheckBy)!=="valid"||
     result.profileVariantVerified!==false||result.confirmation!=="not-confirmed"||!/^([a-f0-9]{64})$/.test(result.review)||
     (result.mode!=="customer-owned"&&result.mode!=="zenith-managed")))return deny(503);
  if(result.profile!==p.data||result.intent!==i.data||!result.planningOnly||result.effect!=="none")return deny(503);
  const fields={profile:result.profile,intent:result.intent,status:result.status,next:result.next};
  const dto=planResponse.safeParse({ok:true,scope,plan: result.status==="binding-records-reviewed"
    ? {...fields,evidence:result.evidence,recheckBy:result.recheckBy} : {...fields,reason:result.reason}});
  return dto.success?reply(dto.data):deny(503);
});
type Ctx={params:Promise<{id:string}>};
export function GET(req:NextRequest,ctx:Ctx){
  if(req.method!=="GET")return notAllowed();
  const origin=executionIngress()?.origin,from=req.headers.get("origin"),site=req.headers.get("sec-fetch-site");
  if(!origin||req.nextUrl.origin!==origin||from!==null&&from!==origin||site!==null&&site!=="same-origin"||
     req.headers.has("authorization")||req.headers.has("x-zenith-actor")||req.headers.has("x-zenith-actor-key"))return deny();
  return get(req,ctx);
}
const notAllowed=()=>{const r=deny(405);r.headers.set("allow","GET");return r;};
export const POST=notAllowed,PUT=notAllowed,PATCH=notAllowed,DELETE=notAllowed,OPTIONS=notAllowed;
export const HEAD=()=>{const r=notAllowed();return new Response(null,{status:r.status,headers:r.headers});};
