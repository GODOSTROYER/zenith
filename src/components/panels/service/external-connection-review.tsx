"use client";

import Link from "next/link";
import {useEffect,useId,useReducer,useRef,useState} from "react";
import {Button} from "@/components/ui/button";
import {buildProjectHref} from "@/components/shell/use-project-href";
import type {ExternalReviewModel} from "@/lib/view/external-connection-review";

type Props={
  model:ExternalReviewModel; expectedScopeKey?:string|null; busy?:boolean;
  /** The signed controller MUST recheck scope, native proposal/request version and idempotency. */
  onRequest?:()=>void|Promise<void>; onWithdraw?:()=>void|Promise<void>;
};
type Scoped=Extract<ExternalReviewModel,{kind:"scoped"}>;
type Intent="request"|"withdraw";
const utc=(s:string)=>s.slice(0,10)+" "+s.slice(11,19)+" UTC";
const current=(m:Scoped,now:number)=>m.readUntil===undefined||m.readUntil>now;
const enabled=(m:Scoped,i:Intent,now:number)=>current(m,now)&&(i==="request"
  ?["none","withdrawn","operator-reviewed"].includes(m.state)&&(m.proposalUntil??0)>now
  :m.state==="requested"&&(m.withdrawalUntil??0)>now);
function Unavailable(){
  return <section aria-label="External connection review" className="rounded-card border border-line bg-bg2 p-5">
    <h3 className="font-semibold text-ink">External connection review</h3>
    <p role="status" className="mt-2 text-sm text-ink-dim">Review details are unavailable. Check the current service and environment again.</p>
  </section>;
}
export function ExternalConnectionReview({model,expectedScopeKey,...ops}:Props){
  if(model.kind!=="scoped"||model.scopeKey!==expectedScopeKey)return <Unavailable/>;
  const identity=JSON.stringify([expectedScopeKey,model.state,model.updatedAt,model.keys,model.priorSelection,model.readUntil,model.proposalUntil,model.withdrawalUntil]);
  return <ScopedReview key={identity} model={model} {...ops}/>;
}
function ScopedReview({model:m,onRequest,onWithdraw,busy=false}:Omit<Props,"model"|"expectedScopeKey">&{model:Scoped}){
  const heading=useId(),explanation=useId(),trigger=useRef<HTMLButtonElement>(null),cancelButton=useRef<HTMLButtonElement>(null);
  const [choice,setIntent]=useState<{intent:Intent;model:Scoped;callback:()=>void|Promise<void>}|null>(null),[dispatched,setDispatched]=useState(false),lock=useRef(false);
  const [,tick]=useReducer(n=>n+1,0);
  const now=Date.now(),next=Math.min(...[m.readUntil,m.proposalUntil,m.withdrawalUntil].filter((x):x is number=>x!==undefined&&x>now));
  useEffect(()=>{
    const refresh=()=>tick();window.addEventListener("pageshow",refresh);document.addEventListener("visibilitychange",refresh);
    const timer=Number.isFinite(next)?window.setTimeout(refresh,Math.max(0,next-Date.now())):undefined;
    return()=>{window.clearTimeout(timer);window.removeEventListener("pageshow",refresh);document.removeEventListener("visibilitychange",refresh);};
  },[next]);
  useEffect(()=>{if(choice)cancelButton.current?.focus();},[choice]);
  if(!current(m,now))return <Unavailable/>;
  const action:Intent=m.state==="requested"?"withdraw":"request";
  const callback=action==="request"?onRequest:onWithdraw,eligible=!!callback&&enabled(m,action,now);
  // Two same-minute proposals may have identical public copy but different native fences.
  // Replacing the model OR its vetted callback invalidates even an already-open confirmation.
  const intent=choice?.model===m&&choice.callback===callback?choice.intent:null;
  const submit=()=>{
    if(intent!==action||!callback||busy||lock.current||!enabled(m,action,Date.now()))return;
    lock.current=true;setDispatched(true);setIntent(null);
    // Neither an ACK nor a lost ACK establishes the durable result; the parent reconciles the same request ID.
    try{void Promise.resolve(callback()).catch(()=>{});}catch{/* Remain unconfirmed pending a fresh status. */}
  };
  const vars=m.variables,href=vars?buildProjectHref(vars.slug,"",{panel:"service",service:vars.serviceId,tab:"variables"},vars.environmentId):undefined;
  return <section aria-labelledby={heading} className="space-y-4 rounded-card border border-line bg-bg2 p-5">
    <header><p className="text-xs font-medium text-ink-mute">{m.profileLabel}</p><h3 id={heading} className="mt-1 text-base font-semibold text-ink">External connection review</h3></header>
    {(m.project||m.environment||m.service)&&<dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
      {([["Project",m.project],["Environment",m.environment],["Service",m.service]] as const).map(([k,v])=>v&&<div key={k}><dt className="text-xs text-ink-mute">{k}</dt><dd className="break-words font-medium text-ink">{v}</dd></div>)}
    </dl>}
    <div className="space-y-1"><h4 className="text-xs text-ink-mute">{m.state==="withdrawn"||m.state==="operator-reviewed"?"Previous request":"Request status"}</h4>
      <p role="status" aria-atomic="true" className="text-sm font-medium text-ink">{dispatched?"Outcome not confirmed":m.statusLabel}
        {!dispatched&&m.updatedAt&&<> · <time dateTime={m.updatedAt} className="font-normal text-ink-mute">{utc(m.updatedAt)}</time></>}</p>
      {m.priorSelection&&<p className="text-xs text-ink-mute">Keys on {m.state==="requested"?"the open":"the previous"} request: {m.priorSelection.map(k=>k.key).join(", ")}.</p>}
      <p className="text-xs text-ink-mute">Policy qualification is checked separately. No provider connection is tested here.</p></div>
    <details className="border-t border-line pt-1"><summary className="cursor-pointer rounded-sm py-2 text-sm font-medium text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">{m.keySource==="record"?"Keys on this request":"Selected draft keys"} · {m.keys.length}</summary>
      <dl className="space-y-1 pb-2">{m.keys.map(k=><div key={k.key} className="flex flex-wrap gap-2 text-sm"><dt className="break-all font-mono text-ink">{k.key}</dt><dd className="text-ink-mute">{k.label}</dd></div>)}</dl>
      {m.metadata==="unverified"&&<p className="pb-2 text-xs text-ink-mute">Saved metadata does not verify the secret value or network route.</p>}
    </details>
    {m.metadata==="missing"&&<div className="space-y-1"><p className="text-sm text-ink-mute">{m.keySource==="record"?"At submission, required configuration was not fully confirmed.":m.keys.every(k=>k.label==="Metadata on file")?"Key metadata is on file; runtime configuration has not been confirmed.":"Some draft information is missing. You can request help without sharing a value."}</p>
      {href&&<Link href={href} prefetch={false} className="inline-flex min-h-9 items-center rounded-sm text-sm font-medium text-ink underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">Open service variables</Link>}</div>}
    {dispatched?<p role="status" className="text-sm text-ink-mute">Check the saved request before trying again.</p>
      :intent&&eligible?<div role="group" aria-label={intent==="request"?"Confirm review request":"Confirm withdrawal"} aria-describedby={explanation} className="space-y-2">
        <p id={explanation} className="text-sm text-ink">{intent==="request"?"Save a request for an operator to review these keys. This does not connect a provider or deploy anything.":"Withdraw this request? Existing policy records and running services are unchanged."}</p>
        <div className="flex flex-wrap gap-2"><Button ref={cancelButton} type="button" disabled={busy} onClick={()=>{setIntent(null);window.requestAnimationFrame(()=>trigger.current?.focus());}}>Cancel</Button>
          <Button type="button" variant="primary" disabled={busy} onClick={submit}>{intent==="request"?"Save review request":"Confirm withdrawal"}</Button></div></div>
      :eligible?<Button ref={trigger} type="button" variant={action==="request"?"primary":"quiet"} disabled={busy}
        onClick={()=>{if(!busy&&!lock.current&&enabled(m,action,Date.now()))setIntent({intent:action,model:m,callback});}}>{action==="request"?(m.state==="withdrawn"||m.state==="operator-reviewed"?"Request another review":"Request operator review"):"Withdraw review request"}</Button>
      :<p className="text-xs text-ink-mute">{callback&&m.state!=="operator-reviewed"&&m.state!=="unknown"
        ?action==="request"?"A fresh proposal is needed before another request can be saved.":"Withdrawal is unavailable for this request."
        :"Read-only view. Nothing is submitted here."}</p>}
  </section>;
}
