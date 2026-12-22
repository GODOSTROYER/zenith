/** Authenticated saved provider history, not a cloud query and never a replay/deploy/rollback endpoint. */
import {currentRequest,json,route,ApiError} from "@/lib/server/context";
import {isBrokerError} from "@/lib/capabilities/errors";
import {assertBrowserSession} from "@/app/api/platform/v1/_lib/browser";
import {isSupabaseConfigured} from "@/lib/supabase/env";
import {platformDb} from "@/lib/controlplane/db/open";
import {assertDefaultMcpProductTopology} from "@/lib/controlplane/db/repos/workflow-start-deploy-authority";
import {recordedRelease} from "@/lib/beta/trusted-release/recorded";
import {journalId} from "@/lib/view/deployment-log-journal";
export const runtime="nodejs",dynamic="force-dynamic";
const fail=(n=404)=>new ApiError("Release evidence unavailable.",n);
const out=(body:unknown,n=200)=>{const r=json(body,n);r.headers.set("cache-control","private, no-store");return r;};
export const GET=route<{id:string}>({storedRecordReadOnly:true,existingMembershipRead:true,errorResponse:e=>out({error:"Unavailable"},e instanceof ApiError||isBrokerError(e)?e.status:503)},async(req,{id})=>{
 const query=req.nextUrl.searchParams,keys=["workspace","principal","project","env","revision","operation","source","after"];
 if(!journalId(id)||query.size!==keys.length||keys.some(k=>query.getAll(k).length!==1)||keys.slice(0,6).some(k=>!journalId(query.get(k))))throw fail();
 const kind=query.get("source"),offset=query.get("after")!;if(kind!=="build"&&kind!=="runtime"||!/^(0|[1-9]\d{0,15})$/.test(offset)||!Number.isSafeInteger(Number(offset)))throw fail();
 const ctx=currentRequest(),user=ctx?.user,m=ctx?.member,ws=ctx?.workspace?.id;
 if(!isSupabaseConfigured()||!user||!m||!ws||m.id!==user.id||ws!==m.workspaceId||ws!==query.get("workspace")||user.id!==query.get("principal"))throw fail();
 const proof=await assertBrowserSession(req,{mutation:false});if(proof.principal.kind!=="user"||proof.principal.id!==user.id||proof.workspaceId!==ws)throw fail();
 req.signal.throwIfAborted();const db=await platformDb();await assertDefaultMcpProductTopology(db);
 const q={workspaceId:ws,projectId:query.get("project")!,environmentId:query.get("env")!,deploymentId:id,revisionId:query.get("revision")!,operationId:query.get("operation")!};
 const result=await recordedRelease(db,{workspaceId:ws,actorId:user.id,role:m.role},q,kind,Number(offset));req.signal.throwIfAborted();
 if(!result)throw fail();return out({scope:{...q,principalId:user.id,role:m.role},page:{source:kind,after:Number(offset)},result});
});
