'use client';
import {useEffect,useRef,useState} from 'react';
import {z} from 'zod';
import {Button} from '@/components/ui/button';
type Scope={workspaceId:string;principalId:string;projectId:string;environmentId:string;deploymentId:string;revisionId:string;operationId:string};
const id=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/),token=z.string().regex(/^[0-9a-f]{64}$/);
const lineage=z.object({currentDeploymentId:id,currentRevisionId:id,priorRevisionId:id}).refine(v=>v.currentRevisionId!==v.priorRevisionId);
const sameLineage=(a:z.infer<typeof lineage>|undefined,b:z.infer<typeof lineage>|undefined)=>a?.currentDeploymentId===b?.currentDeploymentId&&a?.currentRevisionId===b?.currentRevisionId&&a?.priorRevisionId===b?.priorRevisionId;
const dto=z.object({ok:z.literal(true),rollback:lineage.optional(),previousRevisionId:id.nullable(),workspaceId:id,principalId:id,projectId:id,environmentId:id,operationId:id,deploymentId:id,revisionId:id,requestId:z.string().uuid(),
 mode:z.enum(['customer-owned','zenith-managed']),region:z.string().regex(/^[a-z]{2}-[a-z]+-\d$/),source:z.object({serviceId:id,commitSha:z.string().regex(/^[a-f0-9]{40}$/)}),upperCostMilliUsd:z.number().int().nonnegative(),validUntil:z.string().datetime()});
const preview=dto.extend({requestEnabled:z.boolean(),executionReviewToken:token,approval:z.object({requiredCount:z.number().int().positive(),minRole:z.enum(['editor','admin']),separateReviewer:z.literal(true)})});
const receipt=dto.extend({state:z.enum(['approval_pending','queued'])});
type Preview=z.infer<typeof preview>;
const endpoint='/api/beta/execution-requests';
/** The real record only offers a check, not a vote. A distinct human's role,
 * enrollment, AAL and the unchanged operation/policy are verified by the native boundary. */
export function ReviewedExecutionApproval({scope}:{scope:Scope}){
 return <Approval key={JSON.stringify(scope)} scope={scope}/>;
}
function Approval({scope:s}:{scope:Scope}){
 const [review,setReview]=useState<Preview>(),[busy,setBusy]=useState(false),[note,setNote]=useState(''),[submitted,setSubmitted]=useState(false);
 const session=useRef(0),flight=useRef<AbortController|null>(null);
 useEffect(()=>{const generation=++session.current;return()=>{session.current=generation+1;flight.current?.abort();};},[]);
 useEffect(()=>{if(!review)return;const t=setTimeout(()=>{setReview(undefined);setNote('The review expired. Check the current approval again.');},Math.max(0,Math.min(2147483647,Date.parse(review.validUntil)-Date.now())));return()=>clearTimeout(t);},[review]);
 const apply=async(confirm:boolean)=>{
  if(flight.current||submitted)return;
  if(confirm&&(!review||!review.requestEnabled||Date.parse(review.validUntil)<=Date.now())){setReview(undefined);setNote('A current, enabled review is required.');return;}
  const generation=session.current,ctl=new AbortController();flight.current=ctl;setBusy(true);setNote('');
  const timer=setTimeout(()=>ctl.abort(),18000);
  const {workspaceId,principalId,projectId,environmentId,operationId}=s,q={workspaceId,principalId,projectId,environmentId,operationId};
  try{
   const res=await fetch(confirm?endpoint:endpoint+'?'+new URLSearchParams({...q,view:'approval'}),{method:confirm?'POST':'GET',cache:'no-store',credentials:'same-origin',signal:ctl.signal,
    headers:{'x-zenith-workspace':workspaceId,...(confirm?{'content-type':'application/json'}:{})},...(confirm?{body:JSON.stringify({...q,operation:'approve',executionReviewToken:review!.executionReviewToken})}:{})});
   const raw:unknown=await res.json();if(generation!==session.current)return;if(ctl.signal.aborted)throw Error('deadline');
   if(!res.ok||!raw||typeof raw!=='object'||!('ok' in raw)||raw.ok!==true){
    setReview(undefined);const code=raw&&typeof raw==='object'&&'code' in raw?raw.code:null;
    setNote(code==='mfa_required'?'Verify your sign-in before approving.':code==='denied'||code==='approval_required'?'This request needs a different eligible workspace reviewer.':confirm?'Approval was not confirmed. Refresh the release record before taking another action.':'The approval review is unavailable. No approval was recorded.');return;
   }
   const match=(x:z.infer<typeof dto>)=>Object.entries(s).every(([k,v])=>x[k as keyof typeof s]===v)&&
    (!x.rollback||x.rollback.currentDeploymentId!==s.deploymentId&&x.rollback.currentRevisionId===x.previousRevisionId);
   if(!confirm){const r=preview.safeParse(raw);if(!r.success||!match(r.data)||Date.parse(r.data.validUntil)<=Date.now())throw Error('scope');setReview(r.data);return;}
   const r=receipt.safeParse(raw);if(!r.success||!review||!match(r.data)||r.data.requestId!==review.requestId||r.data.previousRevisionId!==review.previousRevisionId||!sameLineage(r.data.rollback,review.rollback)||r.data.mode!==review.mode||r.data.region!==review.region||r.data.source.serviceId!==review.source.serviceId||r.data.source.commitSha!==review.source.commitSha||r.data.upperCostMilliUsd!==review.upperCostMilliUsd)throw Error('scope');
   setSubmitted(true);setReview(undefined);setNote(r.data.state==='approval_pending'?'Your approval was recorded. More independent approvals are required.':'Your approval was recorded. The request is queued, not serving.');
  }catch{if(generation===session.current){setReview(undefined);if(confirm)setSubmitted(true);setNote(confirm?'Approval outcome unconfirmed. Refresh the release record; do not submit again.':'No verified approval review is available.');}}
  finally{clearTimeout(timer);if(generation===session.current){flight.current=null;setBusy(false);}}
 };
 return <section aria-label="Independent deployment approval" className="my-4 space-y-2 rounded-card border border-line p-4"><h2 className="font-semibold">Independent approval</h2>
 {review?<>{review.rollback&&<p>Approval is for a rollback from <code>{review.rollback.currentRevisionId}</code> to retained release <code>{review.rollback.priorRevisionId}</code>. This does not restore database contents.</p>}<p>{review.mode==='customer-owned'?'Customer AWS':'Zenith-managed AWS'} · {review.region} · Commit <code>{review.source.commitSha.slice(0,12)}</code>.</p>
 <p>Maximum reviewed exposure: USD {(review.upperCostMilliUsd/1000).toFixed(3)}. This review expires {new Date(review.validUntil).toISOString()}.</p>
 <p>{review.approval.requiredCount} independent {review.approval.requiredCount===1?'approval is':'approvals are'} required from eligible workspace {review.approval.minRole==='admin'?'admins':'editors or admins'}.</p>
 {review.requestEnabled?<Button disabled={busy} onClick={()=>void apply(true)}>Confirm my approval</Button>:<p>Read-only review. Approval changes are not enabled.</p>}</>:!submitted&&<Button variant="quiet" disabled={busy} onClick={()=>void apply(false)}>Review approval request</Button>}
 {note&&<p role="status">{note}</p>}</section>;
}
