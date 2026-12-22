import type {Deployment,Environment} from "@/lib/domain/types";

export type InspectionIntent="log"|"recovery"|"summary";
type Params={getAll:(key:string)=>string[]};
/** Section links bind to a single exact environment/detail view. A duplicate is not a valid choice. */
export function inspectionIntent(params:Params,envId:string):InspectionIntent|"invalid"|undefined{
  const sections=params.getAll("section");
  if(!sections.length)return;
  if(sections.length!==1||!["log","recovery","summary"].includes(sections[0]))return "invalid";
  const env=params.getAll("env"),view=params.getAll("view");
  return env.length===1&&env[0]===envId&&view.length===1&&view[0]==="details"?sections[0] as InspectionIntent:"invalid";
}
export function canInspectRecovery(d:Pick<Deployment,"id"|"projectId"|"environmentId"|"status"|"previousRevisionId"|"revisionId">,env:Pick<Environment,"id"|"projectId"|"deployedRevisionId">|undefined):boolean{
  if(!env || env.id!==d.environmentId || env.projectId!==d.projectId)return false;
  return d.status==="failed"||d.status==="cancelled"||d.status==="succeeded"&&!!d.previousRevisionId&&env.deployedRevisionId===d.revisionId;
}
/** A deliberate transition may land on the destination, but a late read must not pull focus out of another control. */
export function focusInspectionDestination(el:HTMLElement|null):void{
  if(!el)return;const active=document.activeElement;
  if(!active||active===document.body||active===document.documentElement||active===el){el.focus();return;}
  if(active instanceof HTMLAnchorElement && active.hash==="#"+el.id && active.pathname===location.pathname && active.search===location.search)el.focus();
}
