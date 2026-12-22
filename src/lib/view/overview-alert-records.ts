/** An observation of stored alert rules/events, not an uptime or service-health certificate. */
export interface OverviewAlertWire {
  principalId:string;workspaceId:string;projectId:string;environmentId:string;
  observedAt:string;evaluatedAt:string|null;openCount:number|null;simulatedCount:number|null;
  inputKind:"simulated"|"recorded"|"mixed"|null;notice?:{id:string;simulated:boolean;resolvedAt:string};
}
export const ALERT_EVIDENCE_AGE=60_000;
export const safeAlertRecordId=(v:unknown):v is string=>typeof v==="string" && /^[A-Za-z0-9_-]{1,100}$/.test(v)
  && (/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v)||!/\d{12}|^(?:AKIA|ASIA|gh[pousr]_|github_pat_|sk[-_]|rk[-_]|arn[.:-])/i.test(v));
export function alertRecordTime(val:unknown){
  if(typeof val!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(val))return NaN;
  const t=Date.parse(val);return Number.isFinite(t)&&new Date(t).toISOString()===val?t:NaN;
}
export function classifyAlertRecords(value:OverviewAlertWire|undefined,scope:Pick<OverviewAlertWire,"principalId"|"workspaceId"|"projectId"|"environmentId">,now:number){
  if(!value||Object.entries(scope).some(([k,v])=>!v||value[k as keyof typeof scope]!==v))return {state:"unavailable" as const};
  const read=alertRecordTime(value.observedAt);
  if(!Number.isFinite(read)||!Number.isFinite(now)||read>now+5000)return {state:"unavailable" as const};
  const resolvedAt=alertRecordTime(value.notice?.resolvedAt);
  const notice=value.notice&&safeAlertRecordId(value.notice.id)&&typeof value.notice.simulated==="boolean"&&resolvedAt<=read&&now-resolvedAt<86_400_000
    ?{id:value.notice.id,title:"Alert closed",body:"An alert was recorded as closed in this environment.",simulated:value.notice.simulated}:undefined;
  if(value.evaluatedAt===null&&value.openCount===null&&value.simulatedCount===null&&value.inputKind===null)return {state:"not-evaluated" as const,notice};
  const at=alertRecordTime(value.evaluatedAt),n=value.openCount,m=value.simulatedCount;
  if(!Number.isFinite(at)||at>read||n===null||m===null||!Number.isSafeInteger(n)||!Number.isSafeInteger(m)||n<0||m<0||m>n||!["simulated","recorded","mixed"].includes(value.inputKind??""))return {state:"unavailable" as const};
  const evaluatedAt=value.evaluatedAt!;
  return now-at>=ALERT_EVIDENCE_AGE ? {state:"stale" as const,evaluatedAt,inputKind:value.inputKind!}
    :{state:"evaluated" as const,evaluatedAt,openCount:n,simulatedCount:m,inputKind:value.inputKind!,notice};
}
