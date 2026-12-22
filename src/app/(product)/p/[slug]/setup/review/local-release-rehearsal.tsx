'use client';
import { useEffect,useRef,useState } from 'react';
import { z } from 'zod';
import { LocalManagedChoice } from './local-managed-choice';
import { buildProjectHref } from '@/components/shell/use-project-href';
const id=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
const proof=z.object({ok:z.literal(true),dispatchEnabled:z.literal(false),workspaceId:id,principalId:id,projectId:id,environmentId:id,
  mode:z.enum(['customer-owned','zenith-managed']),reviewDigest:z.string().regex(/^[a-f0-9]{64}$/),validUntil:z.iso.datetime(),region:z.string().regex(/^[a-z0-9-]{3,24}$/),
  source:z.object({serviceId:id,commitSha:z.string().regex(/^[a-f0-9]{40}$/)}),reserved:z.object({buildSlots:z.literal(1),runtimeTasks:z.literal(2),upperCostMilliUsd:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)}),
  deploymentId:id.optional(),revisionId:id.optional(),dispatchId:id.optional(),generation:z.number().int().nonnegative().optional(),state:z.enum(['reserved','leased','validated_held','reconciliation_required','rejected','cancelled']).optional()});
type Proof=z.infer<typeof proof>;type Scope={workspaceId:string;principalId:string;projectId:string;environmentId:string};
type Mode='review'|'reserve'|'cancel';
const reason:Record<string,string>={denied:'The local release is not available to this account.',mfa_required:'Verify your authenticator before changing the local hold.',invalid_input:'The local selection is invalid. Reopen Review changes.',source_unavailable:'The GitHub source needs a fresh review. Open Repository and stage the exact commit again.',target_unavailable:'The selected AWS destination has no current, verified assignment.',unsupported_service:'The rehearsal supports one pinned web service.',review_changed:'The source, destination, or policy changed. Review the current selection again.',approval_required:'This release requires a separate approval.',quota_exhausted:'The local quota is exhausted. No additional capacity was reserved.',environment_busy:'This environment already has a recorded writer. Check deployment history.',policy_unavailable:'The local release limits are not configured.',needs_reconciliation:'The prior reservation needs reconciliation. Capacity has not been released.'};
const link='/api/beta/release-rehearsal';
const button='rounded-md border border-line px-3 py-1.5 text-sm font-medium disabled:opacity-60';
/** Parent keys on verified identity, role, scope and exact currently rendered draft. No request on opening the screen. */
export function LocalReleaseRehearsal({scope,historyHref,projectSlug,canSelectManaged=false}:{scope:Scope;historyHref:string;projectSlug?:string;canSelectManaged?:boolean}){
 const [managedBusy,setManagedBusy]=useState(false);
 const [needsMfa,setNeedsMfa]=useState(false);
 const [view,setView]=useState<Proof|null>(null),[note,setNote]=useState(''),[busy,setBusy]=useState<Mode|null>(null),[confirmCancel,setConfirmCancel]=useState(false),[expired,setExpired]=useState(false);
 const pending=useRef(false),active=useRef<AbortController|null>(null);
 useEffect(()=>()=>{active.current?.abort();},[]);
 useEffect(()=>{if(!view||view.state)return;const remaining=Date.parse(view.validUntil)-Date.now();setExpired(remaining<=0);if(remaining<=0)return;const t=setTimeout(()=>setExpired(true),Math.min(remaining,2147483647));return()=>clearTimeout(t);},[view]);
 async function send(mode:Mode){
  if(managedBusy || pending.current || (mode==='reserve'&&(!view||view.state||Date.parse(view.validUntil)<=Date.now())) || (mode==='cancel'&&(!view?.deploymentId||!confirmCancel)))return;
  pending.current=true;setBusy(mode);setNote('');setNeedsMfa(false);const c=new AbortController();active.current=c;let timedOut=false;
  let cancelDeadline:ReturnType<typeof setTimeout>|undefined;
  try{
   const body=mode==='reserve'?{...scope,operation:mode,reviewDigest:view!.reviewDigest,expectedMode:view!.mode}:mode==='cancel'?{...scope,operation:mode,deploymentId:view!.deploymentId}:undefined;
   // Bound both the HTTP request and reading its body. A late/ignored AbortSignal cannot re-enable a hold.
   const exchange=async()=>{const r=await fetch(mode==='review'?link+'?'+new URLSearchParams(scope):link,{method:mode==='review'?'GET':'POST',headers:{'x-zenith-workspace':scope.workspaceId,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,cache:'no-store',credentials:'same-origin',signal:c.signal});
    return {r,raw:await r.json() as unknown};};
   const {r,raw}=await Promise.race([exchange(),new Promise<never>((_,reject)=>{cancelDeadline=setTimeout(()=>{timedOut=true;c.abort();reject(Error('unconfirmed'));},15000);})]);
   if(c.signal.aborted||active.current!==c)return;
   if(!r.ok||!raw||typeof raw!=='object'||!('ok'in raw)||raw.ok!==true){
    const code=raw&&typeof raw==='object'&&'code'in raw&&typeof raw.code==='string'?raw.code:'';
    // An explicit cancellation refusal or ambiguous write is never evidence of release.
    if(mode!=='cancel'||r.status===401||r.status===403||r.status===404||code==='denied')setView(null);setNeedsMfa(code==='mfa_required'&&r.status===403);setNote(reason[code]??(mode==='review'?'The local rehearsal could not be verified.': 'The outcome is unconfirmed. Check deployment history before trying again.'));return;
   }
   const parsed=proof.safeParse(raw);if(!parsed.success||Object.entries(scope).some(([k,v])=>parsed.data[k as keyof Scope]!==v)){setView(null);throw Error('unconfirmed');}
   const p=parsed.data;if((mode==='review'&&(p.state||p.deploymentId))||(mode!=='review'&&(!p.state||!p.deploymentId||!p.revisionId||!p.dispatchId||p.generation===undefined)) || (mode!=='review'&&(!view||p.reviewDigest!==view.reviewDigest||p.mode!==view.mode||p.region!==view.region||p.source.serviceId!==view.source.serviceId||p.source.commitSha!==view.source.commitSha||p.reserved.upperCostMilliUsd!==view.reserved.upperCostMilliUsd)) || (mode==='cancel'&&(!view||p.deploymentId!==view.deploymentId||p.revisionId!==view.revisionId||p.dispatchId!==view.dispatchId)))throw Error('unconfirmed');
   setView(p);setConfirmCancel(false);setExpired(!p.state&&Date.parse(p.validUntil)<=Date.now());
  }catch{if(active.current===c&&(!c.signal.aborted||timedOut)){if(mode!=='cancel')setView(null);setNote(mode==='review'?'The local rehearsal could not be verified.':'The outcome is unconfirmed. Check deployment history before trying again.');}}
  finally{clearTimeout(cancelDeadline);if(active.current===c&&(!c.signal.aborted||timedOut)){pending.current=false;setBusy(null);}}
 }
 const activeHold=view?.state&&['reserved','validated_held','leased'].includes(view.state);
 return <details className="mt-4 rounded-xl border border-line p-4"><summary className="cursor-pointer text-sm font-medium">Local release rehearsal</summary>
  <div className="mt-3 space-y-3 text-sm"><p className="text-ink-mute">Reserve local test capacity for a reviewed release. This does not build, deploy, or charge AWS.</p>
   {view&&<div className="space-y-1"><p><strong>{view.mode==='customer-owned'?'Your AWS account':'Zenith-managed AWS'}</strong> · {view.region}</p><p className="text-ink-mute">Commit <code title={view.source.commitSha}>{view.source.commitSha.slice(0,12)}</code> · 1 build slot · 2 task slots</p><p className="text-ink-mute">Reservation ceiling: {(view.reserved.upperCostMilliUsd/1000).toLocaleString('en-US',{style:'currency',currency:'USD',maximumFractionDigits:3})} · no spend authorized</p></div>}
   {canSelectManaged&&(!view||!view.state)&&<LocalManagedChoice scope={scope} disabled={!!busy} onBusy={setManagedBusy} invalidateReview={()=>{setView(null);setNote('');setConfirmCancel(false);}}/>}
   <div role="status" className="text-ink-mute">{busy?(busy==='review'?'Checking the local release…':'Checking the recorded hold…'):note||(!view?'':view.state==='cancelled'?'Local hold released. No deployment started.':view.state==='reconciliation_required'?'Reconciliation needed. Capacity has not been released.':view.state==='rejected'?'Local validation was rejected. No deployment started.':view.state?'Recorded locally. No deployment started.':expired?'This review expired. Check again before reserving.':'Review this source, destination and limit before reserving.')}</div>
   {!view||(!view.state&&expired)?<button className={button} disabled={!!busy||managedBusy} onClick={()=>void send('review')}>Check local release</button>:!view.state?<button className={button} disabled={!!busy||managedBusy||expired} onClick={()=>void send('reserve')}>Reserve locally</button>:activeHold?<><button className={button} disabled={!!busy||managedBusy} onClick={()=>confirmCancel?void send('cancel'):setConfirmCancel(true)}>{confirmCancel?'Confirm release of hold':'Release local hold'}</button>{confirmCancel&&<button className="ml-3 underline" disabled={!!busy||managedBusy} onClick={()=>setConfirmCancel(false)}>Keep hold</button>}</>:null}
   {needsMfa&&<a className="ml-3 underline" href="/account/mfa/challenge">Verify authenticator</a>}
   {view?.deploymentId&&projectSlug?<a className="ml-3 underline" href={buildProjectHref(projectSlug,'deploys/'+encodeURIComponent(view.deploymentId),{env:scope.environmentId,view:'details'})}>Open held release record</a>:<a className="ml-3 underline" href={historyHref}>Deployment history</a>}</div></details>;
}
