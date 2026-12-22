import {agentAdmin} from "../../_lib/coding-agent";
import {db} from "@/lib/db/store";
import {platformDb} from "@/lib/controlplane/db/open";
import {route,json} from "@/lib/server/context";
import {HOME_WORKSPACE_ID,uniqueGithubCandidates} from "@/lib/view/github-resume-projects";
import {confirmedUnstartedProjects} from "@/lib/sources/github/resumable-projects";
export const dynamic="force-dynamic";
export const runtime="nodejs";
const deny=()=>json({error:{message:"Project setup is unavailable."}},404);
export const GET=route({storedRecordReadOnly:true,existingMembershipRead:true},async req=>{
 const q=req.nextUrl.searchParams,workspace=q.get("workspace"),principal=q.get("principal");
 if(req.signal.aborted||!workspace||!principal||!HOME_WORKSPACE_ID.test(workspace)||!HOME_WORKSPACE_ID.test(principal)||
  [...q.keys()].length!==2||q.getAll("workspace").length!==1||q.getAll("principal").length!==1||
  req.headers.get("x-zenith-workspace")!==workspace)return deny();
 async function admitted(){try{const c=await agentAdmin(req);return c.agent.workspaceId===workspace&&c.agent.userId===principal;}catch{return false;}}
 if(!await admitted())return deny();
 function candidates(){const d=db(),started=new Set(d.deployments.map(run=>run.projectId)),revisioned=new Set(d.revisions.map(r=>r.projectId));
  return uniqueGithubCandidates(d.projects,workspace!).filter(p=>!started.has(p.id)&&!revisioned.has(p.id)&&d.environments.some(e=>e.projectId===p.id));}
 const before=candidates();
 try{
  const checked=before.length?await confirmedUnstartedProjects(await platformDb(),workspace,before):[];
  if(!await admitted()||req.signal.aborted)return deny();
  const current=new Map(candidates().map(p=>[p.id,p.slug]));
  return json({workspaceId:workspace,principalId:principal,projects:checked.filter(p=>current.get(p.id)===p.slug)});
 }catch{return json({error:{message:"Project setup could not be checked."}},503);}
});
