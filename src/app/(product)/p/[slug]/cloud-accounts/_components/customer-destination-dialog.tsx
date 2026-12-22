"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import {Dialog} from '@/components/ui/dialog';
type Scope={workspaceId:string;principalId:string;projectId:string;environmentId:string;productConnectionId:string};
type Preview={state:'available'|'selected';accountLabel:string;accountSuffix:string;region:string;choiceDigest:string;validUntil:string;requestEnabled:boolean};
function parse(x:unknown,s:Scope):Preview|null{
 if(!x||typeof x!=='object')return null;const o=x as Record<string,unknown>;
 if(!Object.entries(s).every(([k,v])=>o[k]===v)||o.ok!==true||o.mode!=='customer-owned'||o.dispatchEnabled!==false||o.previousRegion!=='local'||o.previousDestination!=='local-sandbox'||
 !['available','selected'].includes(String(o.state))||typeof o.accountLabel!=='string'||!o.accountLabel||o.accountLabel.length>100||/[\u0000-\u001f]|https?:|arn:|vault:|@|\d{12}/i.test(o.accountLabel)||
 typeof o.accountSuffix!=='string'||!/^\d{4}$/.test(o.accountSuffix)||typeof o.region!=='string'||! /^[a-z]{2}(?:-[a-z0-9]+)+-\d{1,2}$/.test(o.region)||typeof o.choiceDigest!=='string'||! /^[a-f0-9]{64}$/.test(o.choiceDigest)||
 typeof o.validUntil!=='string'||!Number.isFinite(Date.parse(o.validUntil))||typeof o.requestEnabled!=='boolean')return null;
 return o as unknown as Preview;
}
const closed='This account isn’t available for this environment. Nothing was deployed.';
export function CustomerDestinationDialog({scope:s,label,onClose,onSaved}:{scope:Scope;label:string;onClose:()=>void;onSaved:()=>void}){
 const [preview,set]=useState<Preview|null>(null),[status,setStatus]=useState<'checking'|'ready'|'saving'|'expired'|'blocked'|'uncertain'|'saved'>('checking');
 const controller=useRef<AbortController|null>(null),live=useRef(false),busy=useRef(false);
 const {workspaceId,principalId,projectId,environmentId,productConnectionId}=s;
 const run=useCallback(async(token?:string)=>{
  if(busy.current)return;busy.current=true;const a=new AbortController();controller.current?.abort();controller.current=a;
  const scope={workspaceId,principalId,projectId,environmentId,productConnectionId};
  set(null);setStatus(token?'saving':'checking');const current=()=>live.current&&controller.current===a;
  const timer=setTimeout(()=>{if(current()){a.abort();controller.current=null;busy.current=false;setStatus(token?'uncertain':'blocked');}},15_000);
  try{const path='/api/beta/execution-requests',body=token?{...scope,operation:'select-customer-target',choiceDigest:token}:undefined;
   const r=await fetch(token?path:path+'?'+new URLSearchParams({...scope,view:'customer-target'}),{method:token?'POST':'GET',credentials:'same-origin',cache:'no-store',
    headers:{'x-zenith-workspace':workspaceId,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:a.signal});
   const p=parse(r.ok?await r.json():null,scope);if(!current())return;
   if(!p||p.accountLabel!==label||token&&p.state!=='selected'){setStatus(token?'uncertain':'blocked');return;}
   set(p);setStatus(p.state==='selected'?'saved':Date.parse(p.validUntil)<=Date.now()?'expired':'ready');
  }catch{if(current())setStatus(token?'uncertain':'blocked');}
  finally{clearTimeout(timer);if(current())busy.current=false;}
 },[workspaceId,principalId,projectId,environmentId,productConnectionId,label]);
 useEffect(()=>{live.current=true;void run();return()=>{live.current=false;busy.current=false;controller.current?.abort();controller.current=null;};},[run]);
 useEffect(()=>{if(status!=='ready'||!preview)return;const t=setTimeout(()=>setStatus('expired'),Math.max(0,Date.parse(preview.validUntil)-Date.now()));return()=>clearTimeout(t);},[status,preview]);
 return <Dialog open onClose={status==='saved'?onSaved:onClose} title="Choose customer AWS" description="This only saves the target for the next deployment.">
  <div className="space-y-4"><div className="rounded-xl border border-line bg-bg2 p-4">
   <div className="text-xs text-ink-mute">From</div><p>Local Sandbox · local</p>
   <div className="mt-3 text-xs text-ink-mute">To</div><p>{preview?preview.accountLabel+' · •••• '+preview.accountSuffix+' · '+preview.region:label}</p></div>
   <p role="status" aria-live="polite" className="text-sm text-ink-mute">{status==='checking'?'Checking this account and the empty Sandbox…':status==='blocked'?closed:status==='expired'?'This review expired. Check the target again.':status==='uncertain'?'The save was not confirmed. Check the saved target before trying again.':status==='saving'?'Saving the target…':status==='saved'?'Customer AWS target saved. Nothing was deployed.':preview&&!preview.requestEnabled?'Review only. Saving destinations is not enabled.':'No workloads move and no AWS resources are created.'}</p>
   <div className="flex justify-end gap-2">{status==='expired'||status==='blocked'||status==='uncertain'?<button type="button" className="rounded-lg border border-line px-3 py-2" onClick={()=>void run()}>Check again</button>:null}
    {status==='ready'&&preview?.requestEnabled?<button type="button" className="rounded-lg bg-signal px-3 py-2 font-medium text-on-signal" onClick={()=>Date.parse(preview.validUntil)>Date.now()?void run(preview.choiceDigest):setStatus('expired')}>Save customer AWS target</button>:null}
    {status==='saved'?<button type="button" className="rounded-lg border border-line px-3 py-2" onClick={onSaved}>Done</button>:null}</div>
  </div></Dialog>;
}
