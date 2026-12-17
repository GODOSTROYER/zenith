export const SUBJECTS=["scale","first-deploy","draft","release"] as const;
export type Subject=(typeof SUBJECTS)[number];
export type Phase="setup"|"running"|"results";
export function subjectOf(raw?:string):Subject{return SUBJECTS.includes(raw as Subject)?raw as Subject:"scale";}
export function phaseOf(raw?:string):Phase{return raw==="run"||raw==="running"?"running":raw==="results"?"results":"setup";}
export function replicasOf(raw:string|undefined,current:number){const n=raw==null?NaN:Number(raw);return raw?.trim() && Number.isInteger(n) && n>=1 && n<=10 ? n : Math.min(10,Math.max(1,current+1));}
export function returnToReview(slug:string,subject:Subject,env?:string){const base="/p/"+encodeURIComponent(slug),q=env?"?env="+encodeURIComponent(env):"";return subject==="first-deploy"?base+"/setup/review"+q:subject==="release"?base+"/draft/readiness"+q:subject==="draft"?base+"/draft"+q:base+"?panel=review"+(env?"&env="+encodeURIComponent(env):"");}
export function dependentNames(serviceId:string,bindings:readonly {from:string;to:string}[],nodes:readonly {id:string;name:string}[]){
 const set=new Set(bindings.flatMap(b=>b.from===serviceId?[b.to]:b.to===serviceId?[b.from]:[]));
 return nodes.filter(n=>n.id!==serviceId&&set.has(n.id)).map(n=>n.name);
}
