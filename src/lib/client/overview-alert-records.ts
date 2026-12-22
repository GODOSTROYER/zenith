"use client";
import {useEffect,useState} from "react";
import {useShellOptional} from "@/components/shell/shell-context";
import {useJson} from "@/lib/client/api";
import {ALERT_EVIDENCE_AGE,alertRecordTime,classifyAlertRecords,type OverviewAlertWire,safeAlertRecordId} from "@/lib/view/overview-alert-records";
export interface OverviewAlertStatus{
  state:"checking"|"unavailable"|"not-evaluated"|"stale"|"evaluated";evaluatedAt?:string;openCount?:number;simulatedCount?:number;
  inputKind?:"simulated"|"recorded"|"mixed";notice?:{id:string;title:string;body:string;simulated:boolean};retry:()=>void;
}
export function useOverviewAlertRecords(projectId?:string|null,environmentId?:string):OverviewAlertStatus {
  const boot=useShellOptional()?.boot, ws=boot?.workspace?.id, actor=boot?.user?.id??(boot?.auth?.configured===false?"local":undefined);
  const valid=safeAlertRecordId(projectId)&&safeAlertRecordId(environmentId)&&safeAlertRecordId(ws)&&safeAlertRecordId(actor)
    && (!!boot?.role||actor==="local"&&boot?.auth?.configured===false);
  const url=valid?"/api/projects/"+encodeURIComponent(projectId)+"/overview-alert-records?"+new URLSearchParams({env:environmentId,workspace:ws,principal:actor}):null;
  const feed=useJson<OverviewAlertWire>(url,20_000,{maxIdleSteps:1});
  const [,refreshClock]=useState(0);
  useEffect(()=>{
    const at=alertRecordTime(feed.data?.evaluatedAt),resolved=alertRecordTime(feed.data?.notice?.resolvedAt);
    if(!valid||!Number.isFinite(at)&&!Number.isFinite(resolved))return;
    const update=()=>refreshClock(k=>k+1),now=Date.now();
    const timers=[at+ALERT_EVIDENCE_AGE-now,resolved+86_400_000-now].filter(ms=>Number.isFinite(ms)&&ms>=0&&ms<=86_400_000+5000).map(ms=>setTimeout(update,ms+1));
    window.addEventListener("focus",update);document.addEventListener("visibilitychange",update);
    return()=>{timers.forEach(clearTimeout);window.removeEventListener("focus",update);document.removeEventListener("visibilitychange",update);};
  },[valid,feed.data?.evaluatedAt,feed.data?.notice?.resolvedAt]);
  const retry=()=>{if(valid)void feed.reload?.();};
  if(!valid||feed.error)return {state:"unavailable",retry};
  if(!feed.data)return {state:feed.loading?"checking":"unavailable",retry};
  return {...classifyAlertRecords(feed.data,{workspaceId:ws,principalId:actor,projectId,environmentId},Date.now()),retry};
}
