import type { ServiceMarkKind } from "./mark-kinds";
export const categories=["All","Code","Apps","Data","Storage","External","Templates"] as const;
export type Category=typeof categories[number];
export interface CatalogItem {id:string;title:string;desc:string;category:Exclude<Category,"All">;mark:ServiceMarkKind;mode:"service"|"resource"|"template"|"preview";kind?:string}
export const catalogItems:CatalogItem[]=[
 {id:"github-repository",title:"GitHub repository",desc:"Choose a repository and branch",category:"Code",mark:"github",mode:"service",kind:"web"},
 {id:"docker-image",title:"Docker image",desc:"Run a container",category:"Code",mark:"docker",mode:"service",kind:"web"},
 {id:"web-service",title:"Web service",desc:"Publish a website",category:"Apps",mark:"nextjs",mode:"service",kind:"web"},
 {id:"private-api",title:"Private API",desc:"Serve your app internally",category:"Apps",mark:"nodejs",mode:"preview"},
 {id:"background-worker",title:"Background worker",desc:"Run jobs in the background",category:"Apps",mark:"python",mode:"service",kind:"worker"},
 {id:"scheduled-task",title:"Scheduled task",desc:"Run a recurring job",category:"Apps",mark:"cron",mode:"service",kind:"cron"},
 {id:"postgresql",title:"PostgreSQL",desc:"Store relational data",category:"Data",mark:"postgres",mode:"resource",kind:"postgres"},
 {id:"mysql",title:"MySQL",desc:"Add a SQL database",category:"Data",mark:"mysql",mode:"preview"},
 {id:"mongodb",title:"MongoDB",desc:"Store documents",category:"Data",mark:"mongodb",mode:"preview"},
 {id:"redis",title:"Redis",desc:"Cache data or queue jobs",category:"Data",mark:"redis",mode:"resource",kind:"redis"},
 {id:"object-storage",title:"Object storage",desc:"Store files and uploads",category:"Storage",mark:"object-storage",mode:"resource",kind:"object_store"},
 {id:"persistent-volume",title:"Persistent volume",desc:"Keep files between releases",category:"Storage",mark:"volume",mode:"preview"},
 {id:"supabase",title:"Supabase",desc:"Link an existing project",category:"External",mark:"supabase",mode:"preview"},
 {id:"external-database",title:"External database",desc:"Use your own database",category:"External",mark:"external-database",mode:"resource",kind:"postgres"},
 {id:"template-web-app-database",title:"Web app + database",desc:"Website with PostgreSQL",category:"Templates",mark:"web",mode:"template"},
 {id:"template-worker-queue",title:"Worker + queue",desc:"Background jobs with a managed queue",category:"Templates",mark:"worker",mode:"template"},
];
export function filterCatalog(category:string|undefined,query:string|undefined) {
 const resolved=categories.find(c=>c.toLowerCase()===category?.toLowerCase())??"All";const q=query?.trim().toLowerCase()??"";
 return catalogItems.filter(i=>(resolved==="All"||i.category===resolved)&&(!q||(i.title+" "+i.id+" "+i.desc).toLowerCase().includes(q)));
}

/** External references are stored in the manifest. Reject connection strings and credentials. */
export function validExternalReference(raw:string):boolean {
 const id=raw.trim();
 return id.length>0 && id.length<=512 && !/[\s@?#=]/.test(id) && !id.includes("://");
}
/** Normalize a GitHub clone URL to owner/repo without storing URL credentials. */
export function githubRepository(raw:string):string|null {
 const input=raw.trim().replace(/^https:\/\/github\.com\//i,"").replace(/^git@github\.com:/i,"").replace(/\.git$/i,"");
 return /^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(input) && !input.endsWith("/.") && !input.endsWith("/..") ? input : null;
}
