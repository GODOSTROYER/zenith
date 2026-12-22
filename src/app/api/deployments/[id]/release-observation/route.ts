/** Stored, bounded, authenticated status only. No provider reads, write handler or deployment effect. */
import { db } from "@/lib/db/store";
import { isNavigator } from "@/lib/server/actor";
import { ApiError,currentRequest,json,requireWorkspace,route } from "@/lib/server/context";
import { readBetaReleaseObservation, type ObservationReaderScope } from "@/lib/server/beta-release-observation";
import { journalId } from "@/lib/view/deployment-log-journal";
export const dynamic="force-dynamic";
export const runtime="nodejs";
const keys=["workspace","principal","project","env","revision"] as const;
const hidden=(n=404)=>new ApiError("Release observations unavailable.",n);
export const GET=route<{id:string}>({storedRecordReadOnly:true,errorResponse:e=>json({error:{message:"Release observations unavailable."}},e instanceof ApiError?e.status:503)},async(req,{id})=>{
  const p=req.nextUrl.searchParams;
  if(isNavigator(req)||!journalId(id)||[...p.keys()].some(k=>!(keys as readonly string[]).includes(k))||keys.some(k=>p.getAll(k).length!==1||!journalId(p.get(k))))throw hidden();
  function resolve(): ObservationReaderScope {
    const state=currentRequest(),actor=state?.user?.id;if(!actor)throw hidden(401);
    const workspace=requireWorkspace().id;if(workspace!==p.get("workspace")||actor!==p.get("principal"))throw hidden();
    const data=db(),matches=data.members.filter(m=>m.workspaceId===workspace&&m.id===actor),member=matches[0];
    if(matches.length!==1||!["viewer","editor","admin"].includes(member.role)||!state?.member||state.member.role!==member.role||state.member.workspaceId!==workspace||state.member.id!==actor)throw hidden(403);
    const pr=p.get("project")!,en=p.get("env")!,rev=p.get("revision")!;
    const projects=data.projects.filter(x=>x.id===pr),envs=data.environments.filter(x=>x.id===en),runs=data.deployments.filter(x=>x.id===id),revs=data.revisions.filter(x=>x.id===rev);
    if(projects.length!==1||projects[0].workspaceId!==workspace||envs.length!==1||envs[0].projectId!==pr||runs.length!==1||runs[0].projectId!==pr||runs[0].environmentId!==en||
        runs[0].revisionId!==rev||revs.length!==1||revs[0].projectId!==pr)throw hidden();
    return {workspaceId:workspace,principalId:actor,role:member.role,projectId:pr,environmentId:en,deploymentId:id,revisionId:rev};
  }
  const before=resolve(),observation=await readBetaReleaseObservation(before,req.signal),after=resolve();
  if(JSON.stringify(before)!==JSON.stringify(after))throw hidden(409);
  if(!observation)throw hidden();
  return json({scope:after,observation});
});
