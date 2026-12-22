import type {Deployment, Environment, Revision} from "@/lib/domain/types";

/** Scope these receipts to the selected project/environment, never a similarly named service or the current draft. */
export function reviewRecordId(v:unknown):v is string {
  return typeof v==="string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(v);
}
export function isOverviewEnvironment(env:Environment|undefined,projectId:string):env is Environment {
  return !!env && reviewRecordId(projectId) && reviewRecordId(env.id) && env.projectId===projectId;
}
export function isOverviewAttempt(row:Deployment|undefined,projectId:string,environmentId:string):row is Deployment {
  return !!row && reviewRecordId(row.id) && reviewRecordId(row.revisionId) && row.projectId===projectId && row.environmentId===environmentId;
}
export function latestOverviewAttempt(rows:readonly Deployment[],projectId:string,environmentId?:string):Deployment|undefined {
  if(!environmentId || !reviewRecordId(projectId) || !reviewRecordId(environmentId))return;
  const matched=rows.filter(row=>isOverviewAttempt(row,projectId,environmentId));
  if(matched.length===1)return matched[0];
  const times=matched.map(r=>Date.parse(r.createdAt));
  if(!times.length || !times.every(Number.isFinite))return;
  const latest=times.reduce((max,t)=>Math.max(max,t),-Infinity), winners=matched.filter((_,i)=>times[i]===latest);
  return winners.length===1?winners[0]:undefined;
}
export function overviewRevisionSnapshot(row:Revision|undefined,projectId:string,expected?:string):Revision|undefined {
  if(!reviewRecordId(expected)||!row||row.id!==expected||row.projectId!==projectId||
    !Number.isSafeInteger(row.number)||row.number<0||!row.manifest)return;
  const m=row.manifest;
  if((m.version!==1 && m.version!==2) || !Array.isArray(m.services)||!Array.isArray(m.resources)||!Array.isArray(m.bindings)||!Array.isArray(m.routes))return;
  if(!m.services.every(s=>s && reviewRecordId(s.id) && typeof s.name==="string" && typeof s.kind==="string" && s.source &&
    ((s.source.type==="git" && typeof s.source.repo==="string" && (s.source.contextDir===undefined || typeof s.source.contextDir==="string")) ||
     (s.source.type==="image" && typeof s.source.image==="string") ||
     (s.source.type==="blueprint" && typeof s.source.blueprint==="string"))) ||
     !m.resources.every(r=>r && reviewRecordId(r.id) && typeof r.name==="string" && typeof r.kind==="string" && r.config && typeof r.config==="object") ||
     !m.routes.every(r=>r && reviewRecordId(r.id) && typeof r.host==="string" && (r.pathPrefix===undefined || typeof r.pathPrefix==="string")) ||
     !m.bindings.every(b=>b && reviewRecordId(b.from) && reviewRecordId(b.to) && typeof b.capability==="string")) return;
  return row;
}
/** Only a host is useful at the incident-summary level; never surface embedded URLs, credentials, query or fragment values. */
export function overviewDisplayHost(value:unknown):string|undefined {
  if(typeof value!=="string" || !value || value.length>2048 || /[\s\\]/.test(value))return;
  const head=value.split(/[/?#]/,1)[0];
  if(!head || head.endsWith(":") || value.includes("://") || !/^[A-Za-z0-9.\[\]:-]+$/.test(head))return;
  try { const url=new URL("https://"+head); return url.host||undefined; } catch { return; }
}
const phases=new Set(["prepare","provision","release","verify"]),statuses=new Set(["pending","running","done","failed","skipped"]);
/** Don't make a partly corrupt list look like a fully completed phase. The attempt and journal can still be shown. */
export function overviewAttemptSteps(row:Deployment):Deployment {
  return Array.isArray(row.steps) && row.steps.every(s=>s && typeof s==="object" && Number.isSafeInteger(s.seq) && s.seq>=0 && phases.has(s.phase) && statuses.has(s.status))
    ? row : {...row,steps:[]};
}
