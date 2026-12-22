import {ApiError,currentRequest,json,requireWorkspace,route} from "@/lib/server/context";
import {demoAuthActive} from "@/lib/server/auth-mode";
import {db} from "@/lib/db/store";
import {isNavigator} from "@/lib/server/actor";
import {isBackpressureError,clampRetryAfter} from "@/lib/ops/errors";
import {readDeploymentLogSnapshot} from "@/lib/server/deployment-log-journal";
import {JournalCursorExpired} from "@/lib/server/deployment-journal-cursor";
import {journalId,journalCursor,sameJournalScope,type JournalScope} from "@/lib/view/deployment-log-journal";
export const dynamic="force-dynamic";
const hidden=()=>new ApiError("The selected journal is unavailable.",404);
const exactKeys=["workspace","principal","project","env","revision"] as const;
function safeFailure(e:unknown){
 const status=e instanceof JournalCursorExpired?409:e instanceof ApiError?e.status:isBackpressureError(e)?e.status:503;
 const r=json({error:{message:status===409?"Refresh the journal snapshot.":"The selected journal is unavailable."}},status);
 if(isBackpressureError(e))r.headers.set("retry-after",String(clampRetryAfter(e.retryAfterSec)));return r;
}
export const GET=route<{id:string}>({storedRecordReadOnly:true,errorResponse:safeFailure},async(req,{id})=>{
 const q=req.nextUrl.searchParams,view=q.get("view")??"deployment",cursor=q.get("cursor")??undefined;
 if(!journalId(id)||isNavigator(req))throw hidden();
 if(!["deployment","build"].includes(view)||[...q.keys()].some(k=>!(["view","cursor",...exactKeys] as string[]).includes(k)||q.getAll(k).length!==1)||
    cursor!==undefined&&!journalCursor(cursor))throw new ApiError("Invalid journal selection.",400);
 const explicit=exactKeys.some(k=>q.has(k));
 if(explicit&&exactKeys.some(k=>!journalId(q.get(k))))throw hidden();
 function resolve(){
  const reqState=currentRequest(),user=reqState?.user;
  if(!user&&!demoAuthActive())throw hidden();
  const ws=requireWorkspace().id,actor=user?.id??"local",store=db();
  const members=store.members.filter(m=>m.workspaceId===ws&&m.id===actor);
  const role=members.length===1?members[0].role:!user&&!members.length&&demoAuthActive()?"admin":undefined;
  if(!role||!["viewer","admin","editor"].includes(role)||user&&(!reqState?.member||reqState.member.id!==actor||reqState.member.workspaceId!==ws||reqState.member.role!==role))throw hidden();
  const ds=store.deployments.filter(d=>d.id===id);if(ds.length!==1||ds[0].executionProtocol==="explicit-v1")throw hidden();const d=ds[0];
  const projects=store.projects.filter(p=>p.id===d.projectId),es=store.environments.filter(e=>e.id===d.environmentId),rs=store.revisions.filter(r=>r.id===d.revisionId);
  if(projects.length!==1||projects[0].workspaceId!==ws||!journalId(d.projectId)||!journalId(d.environmentId)||!journalId(d.revisionId)||
    es.length>1||es.some(e=>e.projectId!==d.projectId)||rs.length>1||rs.some(r=>r.projectId!==d.projectId))throw hidden();
  // An archived run can outlive its environment or manifest. Its recorded scoped IDs still locate its journal, not live resources.
  const scope:JournalScope={workspaceId:ws,principalId:actor,role,projectId:d.projectId,environmentId:d.environmentId,deploymentId:id,revisionId:d.revisionId};
  if(explicit&&[ws,actor,d.projectId,d.environmentId,d.revisionId].some((v,i)=>v!==q.get(exactKeys[i])))throw hidden();
  const stamp=JSON.stringify([d.id,d.revisionId,d.createdAt,d.status,d.executor,d.steps.map(s=>[s.id,s.status])]);
  return {d,scope,stamp};
 }
 const initial=resolve();
 const snapshot=await readDeploymentLogSnapshot(initial.scope.workspaceId,initial.d,view==="build"?"build":"deployment",req.signal,{scope:initial.scope,cursor});
 const latest=resolve();
 if(!sameJournalScope(initial.scope,latest.scope)||initial.stamp!==latest.stamp)throw new ApiError("Journal changed during this read.",409);
 return json(snapshot);
});
