import type {Sql} from "@/lib/controlplane/types";
import type {ResumeProject} from "@/lib/view/github-resume-projects";
/** Ask for affirmative unstarted rows by workspace and exact project id. No repo names, identifiers, ref or grants leave the store.
 * Even a detached/revoked source means the project has previously been attached: do not label it an abandoned start again. */
export async function confirmedUnstartedProjects(sql:Sql,workspaceId:string,candidates:ResumeProject[]):Promise<ResumeProject[]>{
 const eligible=new Set<string>(),batch=100;
 for(let i=0;i<candidates.length;i+=batch){
  const part=candidates.slice(i,i+batch),keys=new Set(part.map(p=>p.id));
  const rows=await sql.query<{id:string}>(`select c.id from jsonb_array_elements_text($2::jsonb) c(id)
   where not exists (select 1 from platform.github_project_sources p where p.workspace_id=$1 and p.project_id=c.id)`,
   [workspaceId,JSON.stringify([...keys])]);
  for(const row of rows){if(!row||!keys.has(row.id)||eligible.has(row.id))throw new Error("Unconfirmed project setup.");eligible.add(row.id);}
 }
 return candidates.filter(p=>eligible.has(p.id));
}
