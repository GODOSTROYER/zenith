import { db } from "@/lib/db/store";
import { providerRegistry } from "@/lib/providers/types";
import { demoAuthActive, refuseIfAuthUnconfigured } from "@/lib/server/auth-mode";
import { ApiError, currentRequest, json, requireWorkspace, route, scopedProject } from "@/lib/server/context";
import { isBackpressureError, clampRetryAfter } from "@/lib/ops/errors";
import { workspaceCloudInventory } from "@/lib/view/cloud-account-inventory";
import type { CloudAccountOverview } from "@/lib/view/cloud-account-overview";

export const dynamic = "force-dynamic";
const scopeUnavailable = () => new ApiError("Account information is unavailable in this scope.", 404);

/** Never echo a supplied slug/principal, upstream detail, or credentials into recovery UI. */
function safeReadFailure(error:unknown): Response | undefined {
  if(isBackpressureError(error)) {
    const status=[402,429,503].includes(error.status) ? error.status : 503;
    const res=json({error:{message:"Workspace accounts are temporarily unavailable."}},status);
    res.headers.set("retry-after",String(clampRetryAfter(error.retryAfterSec)));return res;
  }
  if(!(error instanceof ApiError)) return undefined; // standard request handler logs unexpected errors privately
  const message=error.status===401 ? "Sign in to view workspace accounts."
    : error.status===403 ? "Workspace account access is unavailable."
    : error.status===404 ? "Account information is unavailable in this scope." : "Workspace accounts could not be read.";
  return json({error:{message}},error.status);
}

/** Count only the browser session's saved workspace records. No provider call or action. */
export const GET = route<{id:string}>({errorResponse:safeReadFailure}, async (req,{id})=>{
  const state=currentRequest(), person=state?.user;
  const demo=!person && demoAuthActive();
  if(!person && !demo) {refuseIfAuthUnconfigured();throw new ApiError("Sign in to view workspace accounts.",401);}
  const workspace=requireWorkspace();
  const member=state?.member;
  if(person && (!member || member.id!==person.id || member.workspaceId!==workspace.id || !["viewer","editor","admin"].includes(member.role)))
    throw new ApiError("Workspace account access is unavailable.",403);
  const principalId=person?.id ?? "local";
  const query=req.nextUrl.searchParams;
  function matches(key:string,value:string) {
    const expected=query.getAll(key);
    return !expected.length || (expected.length===1 && expected[0]===value);
  }
  if([...query.keys()].some(key=>!["workspace","project","principal"].includes(key)) || !matches("workspace",workspace.id) || !matches("principal",principalId)) throw scopeUnavailable();
  const project=scopedProject(id);
  if(project.workspaceId!==workspace.id || !matches("project",project.id)) throw scopeUnavailable();
  const inventory=workspaceCloudInventory({workspaceId:workspace.id,connections:db().connections,
    providers:[...providerRegistry().values()].map(({id,availability})=>({id,availability}))});
  const body:CloudAccountOverview={projectId:project.id,workspaceId:workspace.id,principalId,role:person && member ? member.role : null,
    observedAt:new Date().toISOString(),inventory};
  return json(body);
});
