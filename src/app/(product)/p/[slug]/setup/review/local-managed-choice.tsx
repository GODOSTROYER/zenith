'use client';

import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import {AWS_CONNECTION_REGIONS} from '@/lib/aws-bootstrap-input';

type Scope={workspaceId:string;principalId:string;projectId:string;environmentId:string};
const id=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
const choice=z.object({
  ok:z.literal(true),dispatchEnabled:z.literal(false),state:z.enum(['selected','available']),mode:z.literal('zenith-managed'),
  workspaceId:id,principalId:id,projectId:id,environmentId:id,region:z.enum(AWS_CONNECTION_REGIONS),
  previousDestination:z.enum(['local-sandbox','unconnected-aws']),previousRegion:z.union([z.literal('local'),z.enum(AWS_CONNECTION_REGIONS)]),
  requestEnabled:z.boolean().optional(),bindingVersion:z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  choiceDigest:z.string().regex(/^[a-f0-9]{64}$/),validUntil:z.iso.datetime()
}).refine(v=>v.previousDestination==='local-sandbox'?v.previousRegion==='local':v.previousRegion===v.region);
type Receipt=z.infer<typeof choice>;
const cls='rounded-md border border-line px-3 py-1.5 text-sm font-medium disabled:opacity-60';
const previousLabel={'local-sandbox':'Local Sandbox','unconnected-aws':'Unconnected AWS destination'} as const;

/** Independently reviewed local operator assignment. Opening/reading never sets the environment's desired owner. */
export function LocalManagedChoice({scope,disabled,invalidateReview,onBusy,hosted=false,onSelected}:{scope:Scope;disabled:boolean;invalidateReview:()=>void;onBusy:(pending:boolean)=>void;hosted?:boolean;onSelected?:()=>void}) {
  const path=hosted?'/api/beta/execution-requests':'/api/beta/release-rehearsal';
  const [value,setValue]=useState<Receipt|null>(null),[note,setNote]=useState(''),[pending,setPending]=useState(false),[expired,setExpired]=useState(false);
  const flight=useRef<AbortController|null>(null);
  useEffect(()=>()=>{flight.current?.abort();},[]);
  useEffect(()=>{
    if(!value)return;
    const ms=Date.parse(value.validUntil)-Date.now();setExpired(ms<=0);if(ms<=0)return;
    const timer=setTimeout(()=>setExpired(true),Math.min(ms,2147483647));return()=>clearTimeout(timer);
  },[value]);
  async function run(write:boolean){
    if(flight.current||disabled||write&&(!value||value.state!=='available'||(hosted&&value.requestEnabled!==true)||Date.parse(value.validUntil)<=Date.now()))return;
    if(write)invalidateReview();
    const c=new AbortController();flight.current=c;setPending(true);onBusy(true);setNote('');
    let deadline:ReturnType<typeof setTimeout>|undefined,timedOut=false;
    try{
      const read=async()=>{
        const r=await fetch(write?path:path+'?'+new URLSearchParams({...scope,view:'managed-target'}),{
          method:write?'POST':'GET',credentials:'same-origin',cache:'no-store',signal:c.signal,
          headers:{'x-zenith-workspace':scope.workspaceId,...write?{'content-type':'application/json'}:{}},
          body:write?JSON.stringify({...scope,operation:'select-managed-target',choiceDigest:value!.choiceDigest}):undefined
        });return {r,raw:await r.json() as unknown};
      };
      const {r,raw}=await Promise.race([read(),new Promise<never>((_,reject)=>{deadline=setTimeout(()=>{timedOut=true;c.abort();reject(Error('expired'));},15000);})]);
      if(c.signal.aborted||flight.current!==c)return;
      const parsed=choice.safeParse(raw);
      if(!r.ok||!parsed.success||Object.entries(scope).some(([k,v])=>parsed.data[k as keyof Scope]!==v)){
        setValue(null);const code=raw&&typeof raw==='object'&&'code' in raw?raw.code:undefined;
        setNote(code==='review_changed'?'The assignment changed. Review the current destination again.':code==='mfa_required'?'Verify your authenticator before selecting a destination.':write?'Selection was not confirmed. Check the destination again.':'No eligible managed assignment was verified for this environment.');return;
      }
      const next=parsed.data;
      if(write&&(next.state!=='selected'||!value||next.region!==value.region||next.choiceDigest!==value.choiceDigest||next.previousDestination!==value.previousDestination||next.previousRegion!==value.previousRegion||next.bindingVersion!==value.bindingVersion)){
        setValue(null);setNote('Selection was not confirmed. Check the destination again.');return;
      }
      setExpired(Date.parse(next.validUntil)<=Date.now());setValue(next);setNote('');if(write)onSelected?.();
    }catch{if(flight.current===c&&(!c.signal.aborted||timedOut)){setValue(null);setNote(write?'Selection was not confirmed. Check the destination again.':'The managed destination could not be checked.');}}
    finally{clearTimeout(deadline);if(flight.current===c&&(!c.signal.aborted||timedOut)){flight.current=null;setPending(false);onBusy(false);}}
  }
  return <details className="rounded-lg border border-line p-3">
    <summary className="cursor-pointer font-medium">Zenith-managed AWS destination</summary>
    <div className="mt-2 space-y-2 text-ink-mute">
      <p>Use the workload account your operator assigned to this environment. This does not build or deploy.</p>
      {value&&<dl className="grid gap-1">
        {value.state==='available'&&<div><dt className="inline">Current: </dt><dd className="inline">{previousLabel[value.previousDestination]} · {value.previousRegion}</dd></div>}
        <div><dt className="inline">{value.state==='available'?'Proposed: ':'Selected: '}</dt><dd className="inline font-medium">Zenith-managed AWS · {value.region}</dd></div>
      </dl>}
      {value?.state==='available'&&value.previousDestination==='local-sandbox'&&<p>Only this unused environment changes destination. The shared local Sandbox connection stays available.</p>}
      <p role="status">{pending?'Checking destination…':note||(value?expired?'The assignment expired. Check it again.':value.state==='selected'?'Selected for this environment only. Review the release separately.':'Assignment verified. It has not been selected.':'')}</p>
      {note==='Verify your authenticator before selecting a destination.'&&<a href="/account/mfa/challenge" className="underline">Verify authenticator</a>}
      {hosted&&value?.state==='available'&&value.requestEnabled!==true?<p>Read-only review. Saving this destination is not enabled.</p>:value?.state==='available'&&!expired?<button className={cls} disabled={pending||disabled} onClick={()=>void run(true)}>Use Zenith-managed AWS</button>:
        <button className={cls} disabled={pending||disabled} onClick={()=>void run(false)}>Check managed destination</button>}
    </div>
  </details>;
}
