/** Navigation hints only. Positive evidence of an abandoned GitHub start is not repo access or a deployment. */
import type { Project } from "@/lib/domain/types";
export interface ResumeProject {id:string;slug:string}
export const HOME_WORKSPACE_ID=/^[A-Za-z0-9_-]{1,100}$/;
const SLUG=/^[a-z0-9][a-z0-9-]{0,179}$/;
/** A marker created at the explicit name/confirm step; don't label existing ordinary blank projects as GitHub drafts. */
export function githubSetupCandidate(p:Project,workspaceId:string):boolean {
 const m=p.workingManifest;
 return p.workspaceId===workspaceId && HOME_WORKSPACE_ID.test(p.id) && SLUG.test(p.slug) &&
  p.origin?.type==="blank" && p.origin.setup==="github" && m?.version===1 &&
  [m.services,m.resources,m.bindings,m.routes].every(xs=>Array.isArray(xs)&&xs.length===0);
}
export function uniqueGithubCandidates(ps:readonly Project[],workspaceId:string):ResumeProject[]{
 const local=ps.filter(p=>p?.workspaceId===workspaceId), idCounts=new Map<string,number>(),slugCounts=new Map<string,number>();
 // Slugs are tenant-local; environment/revision records refer to globally unique project IDs.
 for(const p of ps)if(p&&typeof p.id==="string")idCounts.set(p.id,(idCounts.get(p.id)??0)+1);
 for(const p of local)slugCounts.set(p.slug,(slugCounts.get(p.slug)??0)+1);
 return local.filter(p=>githubSetupCandidate(p,workspaceId)&&idCounts.get(p.id)===1&&slugCounts.get(p.slug)===1).map(({id,slug})=>({id,slug}));
}
