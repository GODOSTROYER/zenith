"use client";
import Link from 'next/link';
import {useCallback,useEffect,useRef,useState} from 'react';
import {z} from 'zod';
import {Button} from '@/components/ui/button';
import {safeImportHealthLabel} from '@/lib/view/import-health-label';
type Scope={workspaceId:string;principalId:string;projectId:string;environmentId:string};
const id=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/),h=z.string().regex(/^[0-9a-f]{64}$/),uuid=z.string().uuid();
const state=z.enum(['approval_pending','queued','starting','running','reconciliation_required','verified','cancelled']);
const rollback=z.object({currentDeploymentId:id,currentRevisionId:id,priorRevisionId:id}).refine(v=>v.priorRevisionId!==v.currentRevisionId);
const base=z.object({rollback:rollback.optional(),workspaceId:id,principalId:id,projectId:id,environmentId:id,ok:z.literal(true),mode:z.enum(['customer-owned','zenith-managed']),region:z.string().regex(/^[a-z]{2}-[a-z]+-\d$/),
 source:z.object({serviceId:id,commitSha:z.string().regex(/^[0-9a-f]{40}$/)}),previousRevisionId:id.nullable(),validUntil:z.string().datetime(),upperCostMilliUsd:z.number().int().positive()});
const review=base.extend({approval:z.object({requiredCount:z.number().int().positive(),minRole:z.enum(['admin','editor']),separateReviewer:z.literal(true)}).optional(),requestEnabled:z.boolean(),executionReviewToken:h,configuration:z.object({port:z.number().int().min(1).max(65535),healthPath:z.string().max(150),plainCount:z.number().int().nonnegative(),secretCount:z.number().int().nonnegative(),externalCount:z.number().int().nonnegative()})});
const receipt=base.extend({operationId:id,requestId:uuid,deploymentId:id,revisionId:id,state});
type Review=z.infer<typeof review>;type Receipt=z.infer<typeof receipt>;
const why:Record<string,string>={
 rollback_unavailable:'The prior release, exact credential versions or recovery approval could not be verified. Traffic has not changed.',
 not_enrolled:'AWS deployment has not been enabled for this environment.',source_unavailable:'Reconnect or review the exact GitHub source.',
 source_requirements_unavailable:'Inspect and stage this app again to record its deployment requirements.',
 unsupported_requirements:'This app needs a process, dependency, migration or configuration outside the supported web-service profile.',
 configuration_unavailable:'Check this environment’s web port, health path and configuration before reviewing again.',
 secret_binding_unavailable:'A required secret is missing, rotated or not approved for this environment.',
 egress_unavailable:'An external connection isn’t approved for this environment.',
 approval_required:'This environment requires an independent approval. The current request cannot skip it.',
 denied:'You no longer have access to this deployment action.',quota_exhausted:'No approved capacity is available. Nothing was started.',
 policy_unavailable:'The workspace has no current execution policy or expiring spend allowance.',target_unavailable:'Confirm the AWS account, ownership and region for this environment.',
 environment_busy:'This environment already has an active request.',review_changed:'The source, config, destination or policy changed. Review the latest version.',
 mfa_required:'Verify your sign-in, then review the request again.',unavailable:'The approved execution path could not be checked.',needs_reconciliation:'The request needs reconciliation. Do not submit another one.',
};
const endpoint='/api/beta/execution-requests';
const scopeMatches=(scope:Scope,obj:Scope)=>Object.entries(scope).every(([k,v])=>obj[k as keyof Scope]===v);
const label=(s:Review['mode'])=>s==='zenith-managed'?'Zenith-managed AWS':'your AWS account';
const outcome=(s:Receipt['state'])=>({approval_pending:'Awaiting independent approval',queued:'Deployment request queued',starting:'Workflow start requested',running:'Workflow in progress',reconciliation_required:'Request needs reconciliation',verified:'Verification recorded',cancelled:'Request cancelled'})[s];
function load(key:string){try{const v=sessionStorage.getItem(key);return v&&uuid.safeParse(v).success?v:null;}catch{return null;}}
function remember(key:string,value:string|null){try{if(value)sessionStorage.setItem(key,value);else sessionStorage.removeItem(key);}catch{/* Memory still preserves the request across retries in this tab. */}}
type Options={scope:Scope;envName:string;slug:string;gateOpen:boolean;rollbackFrom?:{currentDeploymentId:string;currentRevisionId:string}};
export function ExecutionRequest(props:Options){
 // Changing identity, privilege-gate or record unmounts previous interactive data before paint, including A→B→A.
 return <ScopedRequest key={JSON.stringify([props.scope,props.gateOpen,props.rollbackFrom])} {...props}/>;
}
function ScopedRequest({scope,envName,slug,gateOpen,rollbackFrom}:Options){
 const identity=JSON.stringify(scope),cache='zenith:execution:v1:'+identity+(rollbackFrom?':rollback:'+JSON.stringify(rollbackFrom):'');
 const rollbackDeploymentId=rollbackFrom?.currentDeploymentId,rollbackRevisionId=rollbackFrom?.currentRevisionId;
 const knownPrior=useRef<string|null>(null);
 const [cancelConfirm,setCancelConfirm]=useState(false);
 const [rev,setRev]=useState<Review>(),[rc,setRc]=useState<Receipt>(),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[pending,setPending]=useState<string|null>(null);
 const latestScope=useRef(identity);latestScope.current=identity;
 const epoch=useRef(0),flight=useRef<AbortController|null>(null),pressed=useRef(false);
 const reset=()=>{flight.current?.abort();flight.current=null;pressed.current=false;};
 useEffect(()=>{const session=++epoch.current;reset();setRev(undefined);setRc(undefined);setCancelConfirm(false);setNotice('');setPending(load(cache));try{const x=sessionStorage.getItem(cache+':prior');knownPrior.current=x&&id.safeParse(x).success?x:null;}catch{knownPrior.current=null;}setBusy(false);return()=>{epoch.current=session+1;reset();};},[cache]);
 useEffect(()=>{if(!rev)return;const t=setTimeout(()=>{setRev(undefined);setNotice('This review expired. Check the current plan again.');},Math.max(0,Math.min(2147483647,Date.parse(rev.validUntil)-Date.now())));return()=>clearTimeout(t);},[rev]);
 const run=useCallback(async (kind:'review'|'deploy'|'status'|'cancel')=>{
  if(pressed.current||!gateOpen)return;
  const e=epoch.current,controller=new AbortController();const source=rev;
  const requestId=kind==='deploy'?(pending??crypto.randomUUID()):kind==='status'||kind==='cancel'?(pending??rc?.requestId):undefined;
  if(kind==='deploy'&&(!source||!source.requestEnabled||Date.parse(source.validUntil)<=Date.now())){setRev(undefined);setNotice('This deployment needs a fresh review.');return;}
  if((kind==='status'||kind==='cancel')&&!requestId)return;
  pressed.current=true;flight.current=controller;setBusy(true);setNotice('');
  const t=setTimeout(()=>controller.abort(),18000);
  if(kind==='deploy'&&requestId){
   if(rollbackDeploymentId){const prior=source?.rollback?.priorRevisionId;if(!prior||knownPrior.current&&knownPrior.current!==prior){setBusy(false);pressed.current=false;clearTimeout(t);setRev(undefined);setNotice('The prior release changed. Check the existing request instead.');return;}knownPrior.current=prior;remember(cache+':prior',prior);}
   remember(cache,requestId);setPending(requestId);
  }
  const s=JSON.parse(identity) as Scope;
  try{
   const get=kind==='review'||kind==='status',q=new URLSearchParams(s);
   if(kind==='status'&&requestId)q.set('requestId',requestId);
   if(kind==='review'&&rollbackDeploymentId){q.set('intent','rollback');q.set('currentDeploymentId',rollbackDeploymentId);}
   const r=await fetch(get?endpoint+'?'+q:endpoint,{method:get?'GET':'POST',cache:'no-store',credentials:'same-origin',headers:{'x-zenith-workspace':s.workspaceId,...(get?{}:{'content-type':'application/json'})},signal:controller.signal,
    ...(get?{}:{body:JSON.stringify(kind==='cancel'?{...s,operation:'cancel',requestId}:{...s,operation:rollbackDeploymentId?'rollback':'deploy',requestId,executionReviewToken:source!.executionReviewToken,expectedMode:source!.mode,...(rollbackDeploymentId?{currentDeploymentId:rollbackDeploymentId,priorRevisionId:source!.rollback!.priorRevisionId}:{})})})});
   const body:unknown=await r.json();if(epoch.current!==e||latestScope.current!==identity)return;if(controller.signal.aborted)throw Error('deadline');
   if(!r.ok||!body||typeof body!=='object'||!('ok' in body)||body.ok!==true){
    const code=body&&typeof body==='object'&&'code' in body&&typeof body.code==='string'?body.code:'unavailable';
    setRev(undefined);setRc(undefined);
    // Only a definite rejection of the new intent leaves no record to retrieve. A lost response or unconfirmed transaction retains the same ID.
    if(kind==='deploy'&&r.ok&&body&&typeof body==='object'&&Object.entries(s).every(([k,v])=>(body as Record<string,unknown>)[k]===v)&&Object.hasOwn(why,code)&&!['needs_reconciliation','unavailable'].includes(code)){remember(cache,null);remember(cache+':prior',null);knownPrior.current=null;setPending(null);}
    setNotice(why[code]??'The request outcome is unconfirmed. Check the existing request before trying again.');return;
   }
   if(kind==='review'){
    const x=review.safeParse(body);if(!x.success||!scopeMatches(s,x.data)||Date.parse(x.data.validUntil)<=Date.now()||
     (rollbackDeploymentId?(!x.data.rollback||x.data.rollback.currentDeploymentId!==rollbackDeploymentId||x.data.rollback.currentRevisionId!==rollbackRevisionId||knownPrior.current&&x.data.rollback.priorRevisionId!==knownPrior.current):!!x.data.rollback))throw Error('scope');
    setRc(undefined);setRev(x.data);
   }else{
    const x=receipt.safeParse(body);if(!x.success||!scopeMatches(s,x.data)||x.data.requestId!==requestId||kind==='deploy'&&(!source||source.mode!==x.data.mode||source.region!==x.data.region||source.source.commitSha!==x.data.source.commitSha||source.source.serviceId!==x.data.source.serviceId||source.previousRevisionId!==x.data.previousRevisionId||source.upperCostMilliUsd!==x.data.upperCostMilliUsd))throw Error('scope');
    if(rollbackDeploymentId?(!x.data.rollback||x.data.rollback.currentDeploymentId!==rollbackDeploymentId||x.data.rollback.currentRevisionId!==rollbackRevisionId||x.data.rollback.priorRevisionId!==knownPrior.current||x.data.deploymentId===rollbackDeploymentId):!!x.data.rollback)throw Error('scope');
    if(kind==='cancel'&&(!rc||x.data.operationId!==rc.operationId||x.data.deploymentId!==rc.deploymentId||x.data.revisionId!==rc.revisionId||x.data.mode!==rc.mode||x.data.source.serviceId!==rc.source.serviceId||x.data.source.commitSha!==rc.source.commitSha||!['cancelled','reconciliation_required'].includes(x.data.state)))throw Error('scope');
    setCancelConfirm(false);setRc(x.data);setRev(undefined);remember(cache,x.data.requestId);setPending(x.data.requestId);
   }
  }catch{if(epoch.current===e&&latestScope.current===identity){setRev(undefined);setRc(undefined);setNotice(kind==='review'?'Review is unavailable. No deployment was requested.':'Outcome unconfirmed. Check this request; do not submit another.');}}
  finally{clearTimeout(t);if(epoch.current===e){flight.current=null;pressed.current=false;setBusy(false);}}
 },[cache,identity,gateOpen,rev,pending,rc,rollbackDeploymentId,rollbackRevisionId]);
 const repair=rev?'/p/'+encodeURIComponent(slug)+'?'+new URLSearchParams({env:scope.environmentId,panel:'service',service:rev.source.serviceId,tab:'configuration'}):'/p/'+encodeURIComponent(slug)+'/settings?'+new URLSearchParams({env:scope.environmentId});
 const copy=rc?(rollbackFrom&&rc.state==='queued'?'Rollback request queued':outcome(rc.state)):rollbackFrom?'Review rollback':rev?'Review AWS deployment':'AWS deployment';
 return <section aria-label={rollbackFrom?'Rollback release':'AWS deployment'} className="rounded-card border border-line bg-bg2 p-5 space-y-3">
  <h2 className="font-semibold text-ink">{copy}</h2>
  {!gateOpen?<p>AWS execution is not enabled. You can still review the project draft.</p>:rc?<><p>{rc.state==='approval_pending'?'A different authorized workspace reviewer must approve this request. No build or traffic change has started.':rc.state==='reconciliation_required'?'The last action is uncertain. Capacity stays reserved until reconciled.':'This is the state of the request, not proof that your website is serving.'}</p>
   {slug&&<Link href={'/p/'+encodeURIComponent(slug)+'/deploys/'+encodeURIComponent(rc.deploymentId)+'?'+new URLSearchParams({env:scope.environmentId,view:'details'})}>Open this deployment record</Link>}
   <Button variant="quiet" disabled={busy} onClick={()=>void run('status')}>Refresh request</Button>
   {(rc.state==='queued'||rc.state==='approval_pending')&&!cancelConfirm&&<Button variant="quiet" disabled={busy} onClick={()=>setCancelConfirm(true)}>{rc.state==='approval_pending'?'Withdraw pending request':'Cancel queued request'}</Button>}
   {cancelConfirm&&(rc.state==='queued'||rc.state==='approval_pending')&&<div role="group" aria-label="Confirm cancellation"><p>If execution has already started, Zenith will keep the reservation for reconciliation.</p><Button variant="quiet" disabled={busy} onClick={()=>setCancelConfirm(false)}>Keep request</Button><Button disabled={busy} onClick={()=>void run('cancel')}>Confirm cancellation</Button></div>}
   {!rollbackFrom&&(rc.state==='verified'||rc.state==='cancelled')&&<Button variant="quiet" disabled={busy} onClick={()=>{remember(cache,null);setPending(null);setRc(undefined);setCancelConfirm(false);setNotice('');}}>Review another revision</Button>}
  </>:pending&&!rev?<><p>An earlier request has an ID. Check it rather than starting another.</p><Button disabled={busy} onClick={()=>void run('status')}>Check existing request</Button><Button variant="quiet" disabled={busy} onClick={()=>void run('review')}>Review again using this request ID</Button></>:rev?<>{rev.rollback&&<p>Current release <code>{rev.rollback.currentRevisionId}</code> → retained release <code>{rev.rollback.priorRevisionId}</code>. Database contents will not be restored.</p>}<p>{envName} · {label(rev.mode)} · {rev.region}</p><p>Commit <code>{rev.source.commitSha.slice(0,12)}</code> · Port {rev.configuration.port} · {rev.configuration.plainCount} configuration {rev.configuration.plainCount===1?'key':'keys'} · {rev.configuration.secretCount} secret {rev.configuration.secretCount===1?'reference':'references'} · {rev.configuration.externalCount} external {rev.configuration.externalCount===1?'connection':'connections'}.</p>
   <details><summary>Runtime and previous release</summary><p>Health check: {safeImportHealthLabel(rev.configuration.healthPath)??'custom path configured'}. {rev.previousRevisionId?'Previously recorded release: '+rev.previousRevisionId+'.':'No earlier serving release is recorded.'}</p></details>
   <p>Approved exposure up to USD {(rev.upperCostMilliUsd/1000).toFixed(3)} for this request. Review expires {new Date(rev.validUntil).toISOString()}.</p>
   {rev.approval&&<p>{rev.approval.requiredCount} independent workspace {rev.approval.requiredCount===1?'approval is':'approvals are'} required before execution.</p>}
   {pending&&<p>Confirmation reuses the earlier request ID. It cannot create a second request.</p>}
   {rev.requestEnabled?<Button disabled={busy} onClick={()=>void run('deploy')}>{rollbackFrom?'Request rollback on '+label(rev.mode):rev.approval?'Request deployment approval on '+label(rev.mode):'Deploy to '+envName+' on '+label(rev.mode)}</Button>:<p>Read-only review. Submitting a deployment is not enabled.</p>}
  </>:<><p>{rollbackFrom?'Check the previously retained release and its exact image, configuration and secret versions. Reviewing does not change traffic.':'Check the pinned GitHub commit, this environment’s settings and its AWS destination. Reviewing does not start a build.'}</p><Button disabled={busy} onClick={()=>void run('review')}>{rollbackFrom?'Check rollback eligibility':'Review AWS deployment'}</Button></>}
  {notice&&<div role="status"><p>{notice}</p>{slug&&<Link href={repair}>Review environment configuration</Link>}</div>}
 </section>;
}
