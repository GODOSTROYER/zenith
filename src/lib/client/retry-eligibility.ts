"use client";
import {useCallback,useEffect,useState} from "react";
import {useShellOptional} from "@/components/shell/shell-context";
import {api} from "@/lib/client/api";
import {decodeRetryReceipt,retryRecordId,type RetryEligibilityCode,type RetryEligibilityWire,type RetryScope,type RetrySubject} from "@/lib/view/retry-eligibility";
export type {RetryScope,RetryEligibilityCode};
export interface RetryEligibilityRead {
  state:"checking"|"unavailable"|"stale"|"blocked"|"eligible";reason?:RetryEligibilityCode;scopeKey:string;scope?:RetryScope;
  checkedAt?:string;validUntil?:string;approvalRequired?:boolean;recheck:()=>void;
}
const MAX_READ_MS=8_000;
type Observation={key:string;value?:RetryEligibilityWire|"stale";pending?:boolean};
export function useRetryEligibility(subject:Partial<RetrySubject>|null|undefined,enabled=true):RetryEligibilityRead {
  const shell=useShellOptional(),b=shell?.boot,principal=b?.user?.id??(b?.auth?.configured===false?"local":undefined);
  const ws=b?.workspace?.id,role=b?.role??(b?.auth?.configured===false&&principal==="local"?"admin":undefined);
  const {projectId,environmentId,deploymentId,revisionId}=subject??{};
  const valid=enabled&&!shell?.error&&retryRecordId(ws)&&retryRecordId(principal)&&!!role&&["viewer","admin","editor"].includes(role)&&
    retryRecordId(projectId)&&retryRecordId(environmentId)&&retryRecordId(deploymentId)&&retryRecordId(revisionId);
  const e=b?.environments?.find(x=>x.id===environmentId&&x.projectId===projectId),c=b?.connections?.find(x=>x.workspaceId===ws&&x.id===e?.connectionId);
  const newest=b?.deployments?.find(d=>d.environmentId===environmentId&&d.projectId===projectId);
  const scopeKey=valid?JSON.stringify([ws,principal,role,projectId,environmentId,deploymentId,revisionId,
    e?.deployedRevisionId,e?.activeDeploymentId,e?.connectionId,e?.connectionGeneration,e?.region,e?.target?.provider,e?.target?.region,e?.class,e?.policies?.approvalRequired,e?.policies?.allowStatefulDeletion,
    c?.provider,c?.status,c?.revokedAt,c?.platformConnectionId,newest?.id,newest?.status,newest?.revisionId]):"";
  const [cycle,setCycle]=useState(0),[seen,setSeen]=useState<Observation>(),[,tick]=useState(0);
  const key=scopeKey+"#"+cycle;
  const recheck=useCallback(()=>{if(scopeKey)setCycle(n=>n+1);},[scopeKey]);
  useEffect(()=>{
    if(!valid)return;
    const scope:RetryScope={projectId,environmentId,deploymentId,revisionId,principalId:principal,workspaceId:ws,role};
    const query=new URLSearchParams({workspace:ws,principal,project:projectId,env:environmentId,revision:revisionId});
    let active=true;const controller=new AbortController();
    const timeout=setTimeout(()=>{if(!active)return;active=false;controller.abort();setSeen({key});},MAX_READ_MS);
    const settle=(value?:RetryEligibilityWire|"stale")=>{if(active)setSeen({key,value});clearTimeout(timeout);};
    void api<unknown>(`/api/deployments/${encodeURIComponent(deploymentId)}/retry-eligibility?${query}`,{signal:controller.signal,headers:{"x-zenith-workspace":ws}})
      .then(data=>settle(decodeRetryReceipt(data,scope,Date.now()))).catch(()=>settle());
    return ()=>{active=false;controller.abort();clearTimeout(timeout);};
  },[valid,key,ws,principal,role,projectId,environmentId,deploymentId,revisionId]);
  const receipt=key===seen?.key?seen.value:undefined;
  const expiry=typeof receipt==="object"?Date.parse(receipt.validUntil):NaN;
  useEffect(()=>{
    if(!valid||!Number.isFinite(expiry))return;
    const update=()=>tick(n=>n+1),timer=setTimeout(update,Math.max(0,expiry-Date.now())+1);
    window.addEventListener("focus",update);document.addEventListener("visibilitychange",update);
    return()=>{clearTimeout(timer);window.removeEventListener("focus",update);document.removeEventListener("visibilitychange",update);};
  },[valid,key,expiry]);
  const base={scopeKey,recheck};
  if(!valid)return {...base,state:"unavailable"};
  if(seen?.key!==key)return {...base,state:"checking"};
  if(receipt==="stale"||expiry<=Date.now())return {...base,state:"stale"};
  if(!receipt)return {...base,state:"unavailable"};
  return {...base,state:receipt.code==="eligible"?"eligible":"blocked",reason:receipt.code,scope:receipt.scope,checkedAt:receipt.checkedAt,validUntil:receipt.validUntil,approvalRequired:receipt.approvalRequired};
}
