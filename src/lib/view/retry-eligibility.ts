/** Public read-only retry receipt. No manifest, diff, account handle or provider diagnostic travels on this wire. */
export const RETRY_EVIDENCE_MS=30_000;
export const RETRY_CODES=["eligible","scope-mismatch","editor-required","unsupported-target","target-unrecorded","target-changed","not-stopped","newer-attempt","active-attempt","baseline-changed","production-approval","revision-unavailable","revision-unsupported","revision-invalid","baseline-unavailable","stateful-deletion","review-changed"] as const;
export type RetryEligibilityCode=typeof RETRY_CODES[number];
export type RetrySubject={deploymentId:string;projectId:string;environmentId:string;revisionId:string};
export type RetryScope=RetrySubject&{workspaceId:string;principalId:string;role:"admin"|"editor"|"viewer"};
export type RetryEligibilityWire={scope:RetryScope;code:RetryEligibilityCode;checkedAt:string;validUntil:string;approvalRequired?:boolean};
export const retryRecordId=(x:unknown):x is string=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(x);
export function sameRetryScope(a?:Partial<RetryScope>|null,b?:Partial<RetryScope>|null):boolean{
  return !!a&&!!b&&(["deploymentId","projectId","environmentId","revisionId","workspaceId","principalId"] as const)
    .every(k=>retryRecordId(a[k])&&a[k]===b[k])&&["admin","editor","viewer"].includes(a.role??"")&&a.role===b.role;
}
function timestamp(x:unknown):number{
  if(typeof x!=="string"||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(x))return NaN;
  const t=Date.parse(x);return Number.isFinite(t)&&new Date(t).toISOString()===x?t:NaN;
}
export function decodeRetryReceipt(value:unknown,scope:RetryScope,now:number):RetryEligibilityWire|"stale"|undefined{
  if(!value||typeof value!=="object")return;
  const v=value as Partial<RetryEligibilityWire>;
  if(!sameRetryScope(scope,v.scope)||!RETRY_CODES.includes(v.code as RetryEligibilityCode)||
      !Number.isFinite(now)||Object.keys(value).some(k=>!["scope","code","checkedAt","validUntil","approvalRequired"].includes(k))||
      Object.keys(v.scope!).some(k=>!Object.hasOwn(scope,k)))return;
  if(v.code==="eligible"?(scope.role==="viewer"||typeof v.approvalRequired!=="boolean"):v.approvalRequired!==undefined)return;
  const checked=timestamp(v.checkedAt),until=timestamp(v.validUntil);
  if(!Number.isFinite(checked)||!Number.isFinite(until)||until-checked!==RETRY_EVIDENCE_MS||checked>now+1_000)return;
  if(now>=until)return "stale";
  return {scope,code:v.code!,checkedAt:v.checkedAt!,validUntil:v.validUntil!,...(v.code==="eligible"?{approvalRequired:v.approvalRequired}:{})};
}
