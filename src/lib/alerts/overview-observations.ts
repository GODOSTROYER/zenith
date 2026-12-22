/** Read-only overview reports. Receipt bookkeeping occurs only on an *existing* evaluator pass. */
import type {AlertEvent,AlertRule,Environment,Project} from "@/lib/domain/types";
import type {OverviewAlertWire} from "@/lib/view/overview-alert-records";
import {alertRecordTime,safeAlertRecordId} from "@/lib/view/overview-alert-records";
type Source={projects:ReadonlyArray<Pick<Project,"id"|"workspaceId">>;environments:ReadonlyArray<Pick<Environment,"id"|"projectId">>;alertRules:readonly AlertRule[];alertEvents:readonly AlertEvent[]};
type Stamp={at:number;signature:string;inputKind:NonNullable<OverviewAlertWire["inputKind"]>};
type Group={workspaceId:string;projectId:string;environmentId:string;rules:AlertRule[];open:AlertEvent[]};
const cache=()=>((globalThis as {__zenithOverviewAlertReceipts?:Map<string,Stamp>}).__zenithOverviewAlertReceipts??=new Map<string,Stamp>());
const location=(p:string,e:string)=>JSON.stringify([p,e]);const receiptKey=(w:string,p:string,e:string)=>JSON.stringify([w,p,e]);
const supported=new Set(["budget_exceeded","deploy_failed","health_degraded","replicas_below"]);
function evidence(rules:readonly AlertRule[],open:readonly AlertEvent[]){
  if(!rules.length||rules.length>256||open.length>512||!rules.every(r=>supported.has(r.kind)&&safeAlertRecordId(r.id))||
    !open.every(e=>safeAlertRecordId(e.id)&&safeAlertRecordId(e.ruleId)&&typeof e.simulated==="boolean"))return;
  // Exact, not probabilistic; bounded by explicit scope/member limits. No condition, URL, secret or rule label.
  const ruleIds=new Set(rules.map(r=>r.id));
  if(ruleIds.size!==rules.length||!open.every(e=>ruleIds.has(e.ruleId))||new Set(open.map(e=>e.ruleId)).size!==open.length)return;
  const rulesKey=rules.map(r=>JSON.stringify([r.id,r.kind,r.threshold??null,r.createdAt])).sort();
  const openKey=open.map(e=>JSON.stringify([e.id,e.ruleId,e.firedAt,e.simulated])).sort();
  if(new Set(open.map(e=>e.id)).size!==open.length)return;
  return JSON.stringify([rulesKey,openKey]);
}
export function observeCompletedAlertPass(data:Source,completed:readonly AlertRule[],at:number,observed:ReadonlyMap<AlertRule,boolean>){
  if(!Number.isFinite(at)||at<0||at>8.64e15||!completed.length)return;
  if(!Array.isArray(data.projects)||!Array.isArray(data.environments)||!Array.isArray(data.alertRules)||!Array.isArray(data.alertEvents))return;
  const covered=new Set(completed.filter(r=>r.enabled)), groups=new Map<string,Group>();
  const projects=new Map<string,string|null>();for(const p of data.projects)projects.set(p.id,projects.has(p.id)?null:p.workspaceId);
  const envs=new Map<string,string|null>();for(const e of data.environments)envs.set(e.id,envs.has(e.id)?null:e.projectId);
  for(const r of completed){const w=projects.get(r.projectId);if(!r.enabled||!w||envs.get(r.environmentId)!==r.projectId)continue;
    const key=location(r.projectId,r.environmentId);if(!groups.has(key))groups.set(key,{workspaceId:w,projectId:r.projectId,environmentId:r.environmentId,rules:[],open:[]});
  }
  if(!groups.size)return;
  for(const r of data.alertRules)if(r.enabled)groups.get(location(r.projectId,r.environmentId))?.rules.push(r);
  for(const e of data.alertEvents)if(!e.resolvedAt)groups.get(location(e.projectId,e.environmentId))?.open.push(e);
  const receipts=cache();
  for(const g of groups.values()){
    if(!g.rules.every(r=>covered.has(r)&&typeof observed.get(r)==="boolean"))continue;
    const signature=evidence(g.rules,g.open),key=receiptKey(g.workspaceId,g.projectId,g.environmentId);
    if(!signature||at<(receipts.get(key)?.at??0))continue;
    const simulated=g.rules.filter(r=>observed.get(r)===true).length;
    receipts.delete(key);receipts.set(key,{at,signature,inputKind:simulated===g.rules.length?"simulated":simulated===0?"recorded":"mixed"});
    while(receipts.size>256){const oldest=receipts.keys().next().value;if(!oldest)break;receipts.delete(oldest);}
  }
}
export function storedAlertOverview(data:Source,scope:Pick<OverviewAlertWire,"workspaceId"|"projectId"|"environmentId"|"principalId">,now=Date.now()):OverviewAlertWire|undefined{
  const {projectId,workspaceId,environmentId}=scope;const projects=data.projects.filter(p=>p.id===projectId),envs=data.environments.filter(e=>e.id===environmentId);
  if(projects.length!==1||projects[0].workspaceId!==workspaceId||envs.length!==1||envs[0].projectId!==projectId)return;
  const belongs=(e:{projectId:string;environmentId:string})=>e.projectId===projectId&&e.environmentId===environmentId;
  const rules=data.alertRules.filter(r=>r.enabled&&belongs(r)), events=data.alertEvents.filter(belongs),open=events.filter(e=>!e.resolvedAt);
  const signature=evidence(rules,open),s=cache().get(receiptKey(workspaceId,projectId,environmentId));
  const positive=signature&&s&&s.signature===signature&&s.at<=now?s:undefined;
  const ids=new Map<string,number>();for(const e of events)ids.set(e.id,(ids.get(e.id)??0)+1);
  let recent:AlertEvent|undefined,at=now-86400_000;
  for(const e of events){const t=alertRecordTime(e.resolvedAt);if(ids.get(e.id)===1&&safeAlertRecordId(e.id)&&typeof e.simulated==="boolean"&&t>=at&&t<=now){at=t;recent=e;}}
  return {...scope,observedAt:new Date(now).toISOString(),evaluatedAt:positive?new Date(positive.at).toISOString():null,
    inputKind:positive?.inputKind??null,openCount:positive?open.length:null,simulatedCount:positive?open.filter(e=>e.simulated).length:null,
    ...(recent?{notice:{id:recent.id,simulated:recent.simulated,resolvedAt:recent.resolvedAt!}}:{})};
}
