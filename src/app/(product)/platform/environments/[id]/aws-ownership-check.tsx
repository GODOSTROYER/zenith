"use client";

import {useEffect,useRef,useState} from "react";
import type {OwnershipSelection} from "@/lib/view/platform-ownership-scope";
import {AwsOwnershipStatus,type AwsOwnershipStatusProps} from "./aws-ownership-status";

type Props={workspaceId:string;environmentId:string;principalId?:string;selection?:OwnershipSelection};
type Report=NonNullable<AwsOwnershipStatusProps["report"]>;
type Snapshot={state:AwsOwnershipStatusProps["state"];report?:Report;clock?:{checked:number;expiry:number;start:number;age:number}};
// A stored observation is not permission to call AWS, even while its display is fresh.
const LOCAL_MAX_AGE=5*60*1000;
const withinId=(v:unknown):v is string=>typeof v==="string" && /^[A-Za-z0-9_-]{1,100}$/.test(v) && !/^\d{12}$/.test(v);
const time=(v:unknown)=>{if(typeof v!=="string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v))return NaN;
  const n=Date.parse(v);return Number.isFinite(n)&&new Date(n).toISOString()===v?n:NaN;};
function viewAge(clock:NonNullable<Snapshot["clock"]>){return Math.max(0,Date.now()-clock.checked,clock.age+Math.max(0,performance.now()-clock.start));}
function ageState(s:Snapshot):Snapshot {
  if(s.state!=="result"||!s.clock)return s;
  const age=viewAge(s.clock);
  if(age>=s.clock.expiry-s.clock.checked)return {state:"expired"};
  if(age>=LOCAL_MAX_AGE)return {state:"stale"};
  return s;
}
function BoundCheck({workspaceId,environmentId,principalId,selection}:Props){
  const valid=withinId(workspaceId)&&withinId(environmentId)&&withinId(principalId)&&!!selection&&withinId(selection.projectId)
    && (!selection.connectionId||withinId(selection.connectionId)) && Number.isSafeInteger(selection.generation)&&selection.generation>=0
    &&(selection.owner===null||selection.owner==="customer-owned"||selection.owner==="zenith-managed");
  const [snapshot,setSnapshot]=useState<Snapshot>({state:valid?"idle":"denied"});
  const active=useRef<AbortController|null>(null), alive=useRef(true), accessLost=useRef(false);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;active.current?.abort();active.current=null;};},[]);
  useEffect(()=>{
    if(snapshot.state!=="result"||!snapshot.clock)return;
    const clock=snapshot.clock;
    let timer:ReturnType<typeof setTimeout>;
    const tick=()=>{
      clearTimeout(timer);
      const next=ageState(snapshot);
      if(next!==snapshot){setSnapshot(current=>current===snapshot?next:current);return;}
      const delay=Math.min(clock.expiry-clock.checked,LOCAL_MAX_AGE)-viewAge(clock);
      timer=setTimeout(tick,Math.max(1,Math.ceil(delay)));
    };
    const show=(event:PageTransitionEvent)=>{
      if(event.persisted){setSnapshot(curr=>curr===snapshot?{state:"stale"}:curr);return;}tick();
    };
    const visible=()=>{if(document.visibilityState!=="hidden")tick();};
    tick();window.addEventListener("focus",tick);window.addEventListener("pageshow",show);document.addEventListener("visibilitychange",visible);
    return()=>{clearTimeout(timer);window.removeEventListener("focus",tick);window.removeEventListener("pageshow",show);document.removeEventListener("visibilitychange",visible);};
  },[snapshot]);
  async function read(){
    if(!valid||!selection||active.current||accessLost.current)return;
    const controller=new AbortController();active.current=controller;const sent=performance.now();
    const current=()=>alive.current&&!controller.signal.aborted&&active.current===controller;
    const deadline=setTimeout(()=>{
      if(!current())return;
      active.current=null;controller.abort();setSnapshot({state:"failed"});
    },20_000);
    controller.signal.addEventListener("abort",()=>clearTimeout(deadline),{once:true});
    const close=()=>{accessLost.current=true;setSnapshot({state:"denied"});};
    setSnapshot({state:"checking"});
    try{
      const reply=await fetch("/api/platform/v1/environments/"+encodeURIComponent(environmentId)+"/aws-target-preflight",{
        credentials:"same-origin",cache:"no-store",headers:{"x-zenith-workspace":workspaceId},signal:controller.signal,
      });
      if(!current())return;
      if(!reply.ok){if([401,403,404,409].includes(reply.status))close();else setSnapshot({state:"failed"});return;}
      const body=await reply.json();if(!current())return;
      if(!body||typeof body!=="object"||!body.scope||typeof body.scope!=="object"){setSnapshot({state:"failed"});return;}
      if(body.principalId!==principalId||body.scope.workspaceId!==workspaceId||body.scope.environmentId!==environmentId||
        body.scope.projectId!==selection.projectId||body.scope.connectionId!==selection.connectionId||
        body.scope.generation!==selection.generation||body.scope.observationKey!==selection.observationKey||body.ownership!==selection.owner){close();return;}
      const checked=time(body.checkedAt);
      if(body.dispatchEnabled!==false||!Number.isFinite(checked)||checked>Date.now()+5000||typeof body.reason!=="string"||
        (body.identity!=="matched_records"&&body.identity!=="unconfirmed")){setSnapshot({state:"failed"});return;}
      if(body.identity==="unconfirmed"){
        if(body.reason==="identity_only_not_deployable"||body.validUntil!==undefined){setSnapshot({state:"failed"});return;}
        // Unrecognized reason strings remain private: the presenter maps only fixed vocabulary.
        const reason=/^[a-z][a-z0-9_]{0,80}$/.test(body.reason)?body.reason:"unknown_ownership_reason";
        if(["idle","checking","failed","denied","stale","expired"].includes(reason)){setSnapshot({state:"failed"});return;}
        setSnapshot({state:"result",report:{owner:selection.owner,reason,checkedAt:body.checkedAt}});return;
      }
      const expiry=time(body.validUntil);
      if(body.reason!=="identity_only_not_deployable"||!selection.owner||!selection.connectionId||!Number.isFinite(expiry)||expiry<=checked){
        setSnapshot({state:"failed"});return;}
      const mono=performance.now(), age=Math.max(0,Date.now()-checked,mono-sent);
      setSnapshot(ageState({state:"result",report:{owner:selection.owner,reason:body.reason,checkedAt:body.checkedAt,validUntil:body.validUntil},
        clock:{checked,expiry,age,start:mono}}));
    }catch{if(current())setSnapshot({state:"failed"});}
    finally{clearTimeout(deadline);if(active.current===controller)active.current=null;}
  }
  const allowed=valid&&snapshot.state!=="denied";
  return <AwsOwnershipStatus state={allowed?snapshot.state:"denied"} report={allowed?snapshot.report:undefined}
    savedOwner={allowed?selection?.owner:undefined} handoff={allowed&&selection?{workspaceId,projectId:selection.projectId,environmentId,connectionId:selection.connectionId}:undefined}
    onCheck={()=>{void read();}}/>;
}
export function AwsOwnershipCheck(props:Props){
  const s=props.selection;
  return <BoundCheck key={JSON.stringify([props.principalId,props.workspaceId,props.environmentId,s?.projectId,s?.connectionId,s?.generation,s?.observationKey,s?.owner])} {...props}/>;
}
