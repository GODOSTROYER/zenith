/** Private cosmetic preferences. Query/body scope is a witness, not a grant or an account selector. */
import { z } from "zod";
import { requireAccountUser } from "@/lib/server/account";
import { ApiError, currentRequest, json, requireWorkspace, route } from "@/lib/server/context";
import { db, isPostgres } from "@/lib/db/store";
import { guideKey, guideProgress } from "@/lib/guide/progress";
import { readGuidePreferences, saveGuidePreference } from "@/lib/guide/preferences";
import { readWaitlistJson, sameOrigin } from "@/lib/waitlist/http";
import { isBackpressureError, clampRetryAfter } from "@/lib/ops/errors";

export const dynamic = "force-dynamic";
const scopeId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const Patch = z.object({ workspaceId:scopeId, expectedPrincipalId:scopeId, tour:guideKey, progress:guideProgress,
  intentId:z.string().uuid(), onlyIfMissing:z.literal(true).optional() }).strict();
const held=()=>new ApiError("Guide selection changed.",409);
function failure(e:unknown){
  const status=e instanceof ApiError?e.status:isBackpressureError(e)?e.status:503;
  const r=json({error:{message:"Guide preferences are unavailable for this account and workspace."}},status);
  if(isBackpressureError(e))r.headers.set("retry-after",String(clampRetryAfter(e.retryAfterSec)));return r;
}
async function scope(w:string|null, p:string|null,signal:AbortSignal){
  const user=requireAccountUser(), workspace=requireWorkspace(), initial=currentRequest()?.member;
  if(!scopeId.safeParse(w).success||!scopeId.safeParse(p).success||user.id!==p||workspace.id!==w||initial?.id!==p||initial.workspaceId!==w)throw held();
  let role:string|undefined;
  if(isPostgres()){
    const {pgClient}=await import("@/lib/db/postgres-store");
    const {data,error}=await pgClient().from("members").select("id,role").eq("workspace_id",workspace.id).eq("id",user.id)
      .abortSignal(AbortSignal.any([signal,AbortSignal.timeout(3500)])).maybeSingle();
    if(error)throw new ApiError("Current membership unavailable.",503);
    if(data?.id===user.id)role=data.role;
  }else{
    const rows=db().members.filter(m=>m.workspaceId===w&&m.id===p);if(rows.length===1)role=rows[0].role;
  }
  signal.throwIfAborted();
  if(!role || !["admin","editor","viewer"].includes(role) || role!==initial.role)throw held();
  return {workspaceId:workspace.id,principalId:user.id};
}
export const GET=route({storedRecordReadOnly:true,existingMembershipRead:true,errorResponse:failure},async req=>{
  const q=req.nextUrl.searchParams;if([...q.keys()].some(k=>!["workspaceId","expectedPrincipalId"].includes(k)||q.getAll(k).length!==1))throw new ApiError("Invalid guide query.",400);
  const s=await scope(q.get("workspaceId"),q.get("expectedPrincipalId"),req.signal);
  return json({...s,progress:readGuidePreferences(s.principalId,s.workspaceId)});
});
export const PATCH=route({accountGuidePreferenceWrite:true,errorResponse:failure},async req=>{
  sameOrigin(req);
  if(!req.headers.get("origin")&&req.headers.get("sec-fetch-site")!=="same-origin")throw new ApiError("A same-origin browser is required.",403);
  const p=Patch.safeParse(await readWaitlistJson(req,4096));
  if(!p.success)throw new ApiError("Invalid guide preference.",400);
  const {workspaceId,expectedPrincipalId,tour,progress,intentId,onlyIfMissing}=p.data;
  const s=await scope(workspaceId,expectedPrincipalId,req.signal);
  const result=await saveGuidePreference(s.principalId,s.workspaceId,tour,progress,onlyIfMissing);
  await scope(workspaceId,expectedPrincipalId,req.signal); // Failure after commit is uncertain; the same exact intent can safely repeat.
  return json({...s,tour,intentId,progress:result});
});
