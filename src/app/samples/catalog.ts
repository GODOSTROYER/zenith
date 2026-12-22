import { blueprints } from "@/lib/blueprints";
import type { ResourceKind, ServiceKind } from "@/lib/domain/types";

type NodeKind = ServiceKind | ResourceKind;
export interface PreviewNode { name: string; kind: NodeKind }
export interface SamplePreview {
  id: string; name: string; intent: string; services: number; resources: number;
  routes: number; path: PreviewNode[]; linked: boolean; other: PreviewNode[];
}

const names: Record<NodeKind, string> = {
  static:"Static frontend",web:"Web service",worker:"Background worker",cron:"Scheduled job",
  postgres:"Postgres",redis:"Redis cache",object_store:"Object storage",queue:"Job queue",email:"Email",
};
const descriptions: Partial<Record<string,string>> = {
  "static-api":"A static frontend calls an API that reads from Postgres.",
  "api-worker":"An API adds jobs to a queue; a worker processes them in the background.",
  "saas-standard":"A web app and worker share data, a job queue and email.",
  "ai-app":"A web service hands longer model jobs to an inference worker.",
  "internal-tool":"A small web app backed by Postgres for an internal dashboard.",
  "cron-automation":"An hourly job keeps state in Postgres and sends email reports.",
  "local-resources":"Object storage and a queue, with no app service or public route.",
};
const displayName=(node:{name:string;kind:NodeKind})=>node.kind==="web"&&node.name==="api"?"API":
  node.kind==="worker"&&node.name==="inference"?"Inference worker":names[node.kind];

/** Only the first-party, in-process blueprint factories run here. Their transient node IDs are
 * used to follow real bindings; none of their generated hostnames, IDs, env or config is returned.
 * Rendering this catalog cannot query a workspace or create/persist a deployment. */
export function sampleCatalog(): SamplePreview[] {
  const priority=["static-api","api-worker","internal-tool","ai-app","saas-standard","cron-automation","local-resources"];
  return [...blueprints].sort((a,b)=>(priority.includes(a.id)?priority.indexOf(a.id):priority.length)-
    (priority.includes(b.id)?priority.indexOf(b.id):priority.length)).map(blueprint=>{
    const m=blueprint.manifestFactory("sample");
    const rows=[...m.services,...m.resources];
    const byId=new Map(rows.map(row=>[row.id,row]));
    const chosen=new Set<string>();
    const node=(r:typeof rows[number]):PreviewNode=>({name:displayName(r),kind:r.kind});
    const chain: PreviewNode[]=[];
    let current=rows[0];
    while (current && !chosen.has(current.id) && chain.length<3) {
      chosen.add(current.id);chain.push(node(current));
      const edge=m.bindings.find(b=>b.from===current.id && !chosen.has(b.to) && byId.has(b.to));
      if (!edge) break;
      current=byId.get(edge.to)!;
    }
    const linked=chain.length>1;
    if(!linked && m.services.length===0) for(const row of rows) {
      if(chosen.has(row.id))continue;
      chosen.add(row.id);chain.push(node(row));
    }
    return {id:blueprint.id,name:blueprint.name,intent:descriptions[blueprint.id]??"Inspect the components declared by this sample.",
      services:m.services.length,resources:m.resources.length,routes:m.routes.length,path:chain,linked,
      other:rows.filter(r=>!chosen.has(r.id)).map(node)};
  });
}
