"use client";
import {useCallback,useEffect,useMemo,useState} from "react";
import {api,ApiError} from "@/lib/client/api";
import {useShellOptional} from "@/components/shell/shell-context";
import {DEPLOYMENT_LOG_LIMIT,JOURNAL_LOADED_LIMIT,journalCursor,journalId,sameJournalScope,type JournalScope,type JournalWindow,type DeploymentJournalLine,type DeploymentLogView} from "@/lib/view/deployment-log-journal";

type Subject=Pick<JournalScope,"projectId"|"environmentId"|"deploymentId"|"revisionId">;
type Older="idle"|"loading"|"unavailable"|"limit";
export interface JournalWindowRead {
 state:"checking"|"ready"|"unavailable"|"denied";snapshot?:JournalWindow;olderState:Older;hasOlder:boolean;loadOlder:()=>void;refresh:()=>void;
}
const statuses=["planning","awaiting_approval","applying","verifying","succeeded","failed","rolling_back","rolled_back","cancelled"];
const stages=["pending","running","done","failed","skipped"];
class Unscoped extends Error{}
function isTime(x:unknown):x is string{
 if(typeof x!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(x))return false;
 const t=Date.parse(x);return Number.isFinite(t)&&new Date(t).toISOString().slice(0,19)===x.slice(0,19);
}
function decode(data:unknown,scope:JournalScope,view:DeploymentLogView,cursor?:string):JournalWindow{
 if(!data||typeof data!=="object")throw Error();
 const p=data as JournalWindow;
 if(!sameJournalScope(scope,p.scope)||p.deploymentId!==scope.deploymentId||p.view!==view||p.cursor!==cursor)throw new Unscoped();
 if(p.origin!=="workflow-journal"&&p.origin!=="engine-journal"||p.providerOutput!=="not-collected"||!statuses.includes(p.runStatus)||
   p.buildStep!==null&&!stages.includes(p.buildStep)||!isTime(p.checkedAt)||typeof p.limited!=="boolean"||typeof p.partial!=="boolean"||
   p.nextCursor!==undefined&&(!journalCursor(p.nextCursor)||p.nextCursor===cursor)||((p.nextCursor!==undefined||p.partial)&&!p.limited)||
   !Array.isArray(p.lines)||p.lines.length>DEPLOYMENT_LOG_LIMIT)throw Error();
 let prev=-1;
 const lines:DeploymentJournalLine[]=p.lines.map(r=>{if(!r||!Number.isSafeInteger(r.seq)||r.seq<=prev||!isTime(r.ts)||typeof r.stepId!=="string"||
   !/^[A-Za-z0-9_.:-]{0,128}$/.test(r.stepId)||!["info","provider"].includes(r.stream)||typeof r.line!=="string"||!r.line.trim()||r.line.length>2048||
   (r.fromFailedStep!==undefined&&r.fromFailedStep!==true))throw Error();prev=r.seq;
   return {seq:r.seq,ts:r.ts,stepId:r.stepId,stream:r.stream,line:r.line,...(r.fromFailedStep?{fromFailedStep:true as const}:{})};});
 return {scope,view,deploymentId:scope.deploymentId,checkedAt:p.checkedAt,origin:p.origin,providerOutput:"not-collected",runStatus:p.runStatus,buildStep:p.buildStep,
  limited:p.limited,partial:p.partial,lines,...(cursor?{cursor}:{}),...(p.nextCursor?{nextCursor:p.nextCursor}:{})};
}
type Session={scope:JournalScope;view:DeploymentLogView;url:string;alive:boolean;pending:boolean;controllers:Set<AbortController>};
type Read={session:Session;state:"ready"|"unavailable"|"denied";snapshot?:JournalWindow;older:Older;visited:string[]};
const accessLoss=(e:unknown)=>e instanceof Unscoped||e instanceof ApiError&&[401,403,404].includes(e.status);
async function getPage(s:Session,cursor?:string):Promise<JournalWindow>{
 const controller=new AbortController();s.controllers.add(controller);
 let timer:ReturnType<typeof setTimeout>|undefined;
 try {
  const expiry=new Promise<never>((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error("Read timed out."));},8000);});
  const url=s.url+(cursor?"&cursor="+encodeURIComponent(cursor):"");
  const result=await Promise.race([api<unknown>(url,{headers:{"x-zenith-workspace":s.scope.workspaceId},signal:controller.signal}),expiry]);
  return decode(result,s.scope,s.view,cursor);
 }finally{if(timer)clearTimeout(timer);s.controllers.delete(controller);}
}
export function useJournalWindow(subject:Partial<Subject>,view:DeploymentLogView):JournalWindowRead{
 const shell=useShellOptional(),boot=shell?.boot,workspaceId=boot?.workspace?.id,principalId=boot?.user?.id??(boot?.auth?.configured===false?"local":undefined),
   role=boot?.role??(principalId==="local"&&boot?.auth?.configured===false?"admin":undefined);
 const {deploymentId,projectId,environmentId,revisionId}=subject,blocked=!!shell?.error;
 const [generation,setGeneration]=useState(0),[record,setRecord]=useState<Read|null>(null);
 const s=useMemo<Session|null>(()=>{
   if(blocked||![workspaceId,principalId,deploymentId,projectId,environmentId,revisionId].every(journalId)||!role||!["admin","editor","viewer"].includes(role))return null;
   const scope:JournalScope={workspaceId:workspaceId!,principalId:principalId!,role,deploymentId:deploymentId!,projectId:projectId!,environmentId:environmentId!,revisionId:revisionId!};
   const q=new URLSearchParams({view,workspace:scope.workspaceId,principal:scope.principalId,project:scope.projectId,env:scope.environmentId,revision:scope.revisionId});
   // Generation is an explicit read intent even when all identifiers remain identical.
   void generation;return {scope,view,url:"/api/deployments/"+encodeURIComponent(scope.deploymentId)+"/logs?"+q,alive:false,pending:false,controllers:new Set()};
 },[workspaceId,principalId,role,deploymentId,projectId,environmentId,revisionId,view,generation,blocked]);
 useEffect(()=>{
   if(!s)return;s.alive=true;let live=true;
   void getPage(s).then(snapshot=>{if(live&&s.alive)setRecord({session:s,state:"ready",snapshot,older:"idle",visited:[]});},
   err=>{if(live&&s.alive)setRecord({session:s,state:accessLoss(err)?"denied":"unavailable",older:"idle",visited:[]});});
   return ()=>{live=false;s.alive=false;for(const c of s.controllers)c.abort();};
 },[s]);
 const r=record?.session===s?record:null;
 const refresh=useCallback(()=>setGeneration(v=>v+1),[]);
 const loadOlder=()=>{
  if(!s?.alive||s.pending||r?.state!=="ready"||r.older==="limit"||!r.snapshot?.nextCursor)return;
  const existing=r.snapshot,token=existing.nextCursor!;s.pending=true;
  setRecord({...r,older:"loading"});
  void getPage(s,token).then(page=>{
   if(!s.alive)return;
   if(page.origin!==existing.origin||page.runStatus!==existing.runStatus||page.buildStep!==existing.buildStep||
      r.visited.includes(token)||page.nextCursor&&r.visited.includes(page.nextCursor)||
      page.lines.length&&existing.lines.length&&page.lines[page.lines.length-1].seq>=existing.lines[0].seq)throw new JournalSnapshotChanged();
   const room=JOURNAL_LOADED_LIMIT-existing.lines.length;
   const incoming=room===0?[]:page.lines.slice(-room),visited=[...r.visited,token];
   const lines=[...incoming,...existing.lines],boundary=!!page.nextCursor&&(lines.length>=JOURNAL_LOADED_LIMIT||visited.length>=12)||incoming.length!==page.lines.length;
   const snapshot:JournalWindow={...existing,lines,nextCursor:boundary?undefined:page.nextCursor,limited:existing.partial||page.limited||boundary,
     partial:existing.partial||page.partial||incoming.length<page.lines.length};
   setRecord({session:s,state:"ready",snapshot,visited,older:boundary?"limit":"idle"});
  }).catch(err=>{
   if(!s.alive)return;
   if(accessLoss(err)){setRecord({session:s,state:"denied",older:"idle",visited:[]});return;}
   const expired=err instanceof JournalSnapshotChanged||err instanceof ApiError&&err.status===409;
   setRecord({...r,older:"unavailable",snapshot:expired?{...existing,nextCursor:undefined,limited:true}:existing});
  }).finally(()=>{s.pending=false;});
 };
 return {state:!s?"denied":r?.state??"checking",snapshot:r?.snapshot,olderState:r?.older??"idle",hasOlder:!!r?.snapshot?.nextCursor,loadOlder,refresh};
}
class JournalSnapshotChanged extends Error{}
