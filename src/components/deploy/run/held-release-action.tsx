"use client";
import {useEffect,useRef,useState} from "react";
import {z} from "zod";

type BrowserScope={workspaceId:string;principalId:string;projectId:string;environmentId:string};
const where=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
const schema=z.object({ok:z.literal(true),dispatchEnabled:z.literal(false),workspaceId:where,principalId:where,projectId:where,environmentId:where,
 deploymentId:where,revisionId:where,dispatchId:z.uuid(),generation:z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),reviewDigest:z.string().regex(/^[a-f0-9]{64}$/),
 mode:z.enum(["customer-owned","zenith-managed"]),region:z.string().regex(/^[a-z]{2}(?:-[a-z0-9]+)+-[0-9]+$/),state:z.enum(["reserved","leased","validated_held","reconciliation_required","rejected","cancelled"]),
 source:z.object({serviceId:where,commitSha:z.string().regex(/^[a-f0-9]{40}$/)}),canCancel:z.boolean().optional()});
type Receipt=z.infer<typeof schema>;
const statuses:Record<Receipt["state"],string>={reserved:"Capacity reserved locally.",leased:"Local validation is in progress.",validated_held:"Local validation finished. Dispatch is still off.",reconciliation_required:"Capacity has not been released. An operator must reconcile this hold.",rejected:"Local validation was rejected.",cancelled:"Local hold released. No deployment started."};
const releasable=(r:Receipt)=>r.canCancel===true&&["reserved","leased","validated_held"].includes(r.state);
const endpoint="/api/beta/release-rehearsal";
const button="rounded-ctl border border-line px-3 py-2 text-sm font-medium disabled:opacity-60";
/** Explicit scoped read, then deliberate two-step *local* cancellation. Never calls deploy.cancel.
 * The operator/owner, MFA and current durable state are checked by the canonical POST, not inferred from this UI. */
export function HeldReleaseAction({scope:s,deploymentId,revisionId,onReleased,onChanged}:{scope:BrowserScope;deploymentId:string;revisionId:string;onReleased:()=>void;onChanged:()=>void}){
 const [receipt,setReceipt]=useState<Receipt|null>(null),[confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[mfa,setMfa]=useState(false);
 const active=useRef<AbortController|null>(null);
 useEffect(()=>()=>{const c=active.current;active.current=null;c?.abort();},[]);
 async function request(kind:"read"|"cancel"){
   if(active.current||busy||kind==="cancel"&&(!receipt||!releasable(receipt)||!confirm))return;
   const c=new AbortController();active.current=c;setBusy(true);setConfirm(false);setNotice("");setMfa(false);
   let timer:ReturnType<typeof setTimeout>|undefined;
   try{
     const q=new URLSearchParams({...s,view:"attempt",deploymentId});
     const exchange=async()=>{const r=await fetch(kind==="read"?endpoint+"?"+q:endpoint,{method:kind==="read"?"GET":"POST",cache:"no-store",credentials:"same-origin",signal:c.signal,
         headers:{"x-zenith-workspace":s.workspaceId,...(kind==="cancel"?{"content-type":"application/json"}:{})},
         ...(kind==="cancel"?{body:JSON.stringify({...s,operation:"cancel",deploymentId})}:{})});return {http:r,data:await r.json()};};
     const {http,data}=await Promise.race([exchange(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>{c.abort();reject(Error());},12000);})]);
     if(active.current!==c||c.signal.aborted)return;
     if(!http.ok||!data||data.ok!==true){
       setReceipt(null);
       if(http.status===403&&data?.code==="mfa_required"&&kind==="cancel"){setMfa(true);setNotice("Verify your authenticator, then check this hold again.");}
       else setNotice(kind==="read"?"Hold details are not available to this account right now.":"Release was not confirmed. Check the hold again before retrying.");
       return;
     }
     const parsed=schema.safeParse(data);if(!parsed.success)throw Error();
     const r=parsed.data;
     if(Object.entries(s).some(([k,v])=>r[k as keyof BrowserScope]!==v)||r.deploymentId!==deploymentId||r.revisionId!==revisionId)throw Error();
     if(kind==="read"){if(typeof r.canCancel!=="boolean"||r.canCancel&&!releasable(r))throw Error();}
     else if(!receipt||r.dispatchId!==receipt.dispatchId||r.reviewDigest!==receipt.reviewDigest||r.mode!==receipt.mode||r.region!==receipt.region||r.source.commitSha!==receipt.source.commitSha||r.source.serviceId!==receipt.source.serviceId||r.generation<receipt.generation||!["cancelled","reconciliation_required"].includes(r.state))throw Error();
     setReceipt(r);if(r.state==="cancelled")onReleased();if(kind==="cancel")onChanged();
   }catch{if(active.current===c){setReceipt(null);setNotice(kind==="read"?"The hold could not be confirmed.":"Release was not confirmed. Check the hold again before retrying.");}}
   finally{clearTimeout(timer);if(active.current===c){active.current=null;setBusy(false);}}
 }
 return <section aria-label="Local hold" className="mb-5 space-y-3 rounded-ctl border border-line p-4 text-sm">
   {receipt&&<p><strong>{receipt.mode==="customer-owned"?"Customer-owned AWS":"Zenith-managed AWS"}</strong> · {receipt.region} · Commit <code title={receipt.source.commitSha}>{receipt.source.commitSha.slice(0,12)}</code></p>}
   <p role="status" className="text-ink-mute">{busy?"Checking the local hold…":notice||(!receipt?"Look up the saved reservation before changing it.":statuses[receipt.state])}</p>
   {confirm&&<p>Release this local reservation? An in-progress validation may need reconciliation first.</p>}
   {!confirm&&(!receipt||!releasable(receipt))&&receipt?.state!=="cancelled"&&<button type="button" className={button} disabled={busy} onClick={()=>void request("read")}>{receipt?"Refresh hold details":"Check hold details"}</button>}
   {receipt&&releasable(receipt)&&<div className="flex gap-4"><button type="button" className={button} disabled={busy} onClick={()=>{if(confirm)void request("cancel");else setConfirm(true);}}>{confirm?"Confirm release of hold":"Release local hold"}</button>
     {confirm&&<button type="button" className="underline" disabled={busy} onClick={()=>setConfirm(false)}>Keep hold</button>}</div>}
   {mfa&&<a href="/account/mfa/challenge" className="underline">Verify authenticator</a>}
 </section>;
}
