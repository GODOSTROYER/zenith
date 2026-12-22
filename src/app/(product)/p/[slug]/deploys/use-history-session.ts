"use client";
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from "react";
import type {Deployment,DeploymentEvent,StepStatus} from "@/lib/domain/types";
import {followsStatus} from "@/lib/domain/deployment-status";
import {reconcileDeployment,type DeploymentPatch} from "@/components/deploy/deployment-state";
import {useEventStream} from "@/lib/client/api";
import {redactText} from "@/lib/observability/redact";
import type {LogLine} from "@/components/ui/log-viewer";
import {isLive,STATUS_LABEL,STREAM_EVENTS} from "./status";

const FINISHED=new Set<StepStatus>(["done","failed","skipped"]);
const STEP=new Set<StepStatus>(["done","failed","skipped","running","pending"]);
const OUTPUT=new Set(["url","hostname","connection","text"]);
const EMPTY:DeploymentPatch={steps:{},outputs:[]};
const MAX=2000;
/** Mounted once per authorized attempt identity. A closed historical card never starts a raw event replay. */
export function useHistorySession(snapshot:Deployment,onChanged:()=>void) {
  const [patch,setPatch]=useState<DeploymentPatch>(EMPTY),[lines,setLines]=useState<LogLine[]>([]);
  const dep=useMemo(()=>reconcileDeployment(snapshot,patch),[snapshot,patch]);
  const session=snapshot.executionProtocol===undefined && snapshot.guidedReviewHeld!==true && isLive(snapshot.status) && isLive(dep.status);
  const allowed=useRef(false), highSeq=useRef(-1),changed=useRef(onChanged);
  useLayoutEffect(()=>{changed.current=onChanged;allowed.current=session;return()=>{allowed.current=false;};},[session,onChanged]);
  const onEvent=useCallback((type:string,raw:unknown)=>{
    const e=raw as DeploymentEvent;
    if(!allowed.current || !e || e.type!==type || e.deploymentId!==snapshot.id || !Number.isSafeInteger(e.seq)||e.seq<0||e.seq<=highSeq.current)return;
    if(e.type==="log"){
      if(typeof e.line!=="string" || !["info","provider"].includes(e.stream) || typeof e.ts!=="string" || !Number.isFinite(Date.parse(e.ts)))return;
      highSeq.current=e.seq;
      const line={seq:e.seq,ts:e.ts,stream:e.stream,line:redactText(e.line.slice(0,4096)).text};
      setLines(prev=>[...prev,line].slice(-MAX));
    }else if(e.type==="status"){
      if(!Object.hasOwn(STATUS_LABEL,e.status))return;
      highSeq.current=e.seq;setPatch(p=>followsStatus(p.status??snapshot.status,e.status)?{...p,status:e.status}:p);
    }else if(e.type==="step"){
      if(!STEP.has(e.status)||typeof e.stepId!=="string"||!snapshot.steps.some(s=>s.id===e.stepId))return;
      highSeq.current=e.seq;setPatch(p=>{
        const prev=p.steps[e.stepId]?.status??snapshot.steps.find(s=>s.id===e.stepId)?.status;
        if(prev && (FINISHED.has(prev)||prev==="running"&&e.status==="pending"))return p;
        return {...p,steps:{...p.steps,[e.stepId]:{status:e.status,...(typeof e.error==="string"?{error:redactText(e.error.slice(0,2048)).text}:{})}}};
      });
    }else if(e.type==="output"){
      if(!e.output||typeof e.output.key!=="string"||typeof e.output.label!=="string"||typeof e.output.value!=="string"||!OUTPUT.has(e.output.kind))return;
      highSeq.current=e.seq;setPatch(p=>p.outputs.some(o=>o.key===e.output.key)?p:{...p,outputs:[...p.outputs,e.output]});
    }
  },[snapshot]);
  const {connected}=useEventStream(session?`/api/deployments/${encodeURIComponent(snapshot.id)}/events`:null,STREAM_EVENTS,onEvent,()=>{if(allowed.current)changed.current();});
  // Closing an in-flight stream on its terminal status omits the generic "done"; read the final snapshot once.
  const refreshed=useRef(false);
  useEffect(()=>{if(isLive(snapshot.status)&&patch.status&&!isLive(patch.status)&&!refreshed.current){refreshed.current=true;changed.current();}},[snapshot.status,patch.status]);
  return {dep,lines,connected:session&&connected};
}
