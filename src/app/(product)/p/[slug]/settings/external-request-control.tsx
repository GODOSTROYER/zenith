"use client";
import {useEffect,useRef,useState} from "react";
import {ExternalConnectionReview} from "@/components/panels/service/external-connection-review";
import {externalConnectionRequestModel,externalConnectionRequestScopeKey} from "@/lib/view/external-connection-review";
import {orderCodes,orderReply,requestUuid,type OrderCode,type OrderProposal,type OrderRecord,type OrderReply,type RequestProfile} from "@/lib/view/external-request-wire";
import type {PlanScope} from "@/lib/view/scoped-external-plan";
import {planReviewFreshness} from "@/lib/view/scoped-external-plan";
type Props={scope:PlanScope;slug:string;profile:RequestProfile;environmentLabel:string;serviceLabel:string};
type Pending={operation:"submit";selectedKeys:string[];proposalToken:string;requestId:string}|{operation:"withdraw";requestId:string;expectedVersion:number};
const label="ui-button min-h-9 text-sm font-medium",READ_MS=120_000;
const messages:Record<OrderCode,string>={
  invalid_input:"This selection is no longer valid.",unavailable:"This record is unavailable here.",verification_required:"Verify your authenticator, then review the request again.",
  source_unconfirmed:"Review the service’s staged source first.",target_unconfirmed:"Review this environment’s AWS target first.",bindings_unconfirmed:"Review the service’s saved bindings first.",
  keys_not_allowed:"The available keys changed. Reload the choices.",stale_proposal:"The proposal changed or expired. Reload and review it again.",
  request_conflict:"A matching request may already exist. Check its saved status.",state_changed:"The saved request changed. Check its current status.",
  review_held:"This request cannot be reviewed yet.",request_paused:"New requests are paused. Existing records can still be reviewed."
};
class Refusal extends Error{constructor(readonly code:OrderCode){super(code);}}
export function ScopedExternalRequest(p:Props){
  const key=externalConnectionRequestScopeKey({workspaceId:p.scope.workspaceId,actorId:p.scope.principalId,projectId:p.scope.projectId,environmentId:p.scope.environmentId,serviceId:p.scope.serviceId,slug:p.slug,profile:p.profile});
  // The nested state and its callbacks never survive a signed actor/role/project/environment/service/profile switch.
  return key?<RequestControl key={key} {...p} scopeKey={key}/>:null;
}
function RequestControl({scope,slug,profile,environmentLabel,serviceLabel,scopeKey}:Props&{scopeKey:string}){
  const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[issue,setIssue]=useState(""),[allowed,setAllowed]=useState(false);
  const [sets,setSets]=useState<string[][]>([]),[selected,setSelected]=useState<string[]>([]),[record,setRecord]=useState<OrderRecord|null|undefined>();
  const [proposal,setProposal]=useState<OrderProposal>(),[readAt,setReadAt]=useState<number>(),[now,setNow]=useState(Date.now);
  const [uncertain,setUncertain]=useState<Pending>(),[retryChecked,setRetryChecked]=useState(false),flight=useRef<AbortController|null>(null),lastKey=useRef<{signature:string;requestId:string}|null>(null);
  useEffect(()=>()=>{flight.current?.abort();flight.current=null;},[]);
  useEffect(()=>{
    if(!open)return;
    const refresh=()=>setNow(Date.now()),deadline=Math.min(readAt===undefined?Infinity:readAt+READ_MS,proposal?Date.parse(proposal.expiresAt):Infinity);
    const delay=deadline-Date.now()+1,t=Number.isFinite(delay)&&delay>0?setTimeout(refresh,delay):undefined;
    window.addEventListener("focus",refresh);document.addEventListener("visibilitychange",refresh);
    return ()=>{if(t!==undefined)clearTimeout(t);window.removeEventListener("focus",refresh);document.removeEventListener("visibilitychange",refresh);};
  },[open,readAt,proposal]);
  const base={environmentId:scope.environmentId,serviceId:scope.serviceId,profile},path="/api/projects/"+encodeURIComponent(scope.projectId)+"/external-connection-requests";
  const common={credentials:"same-origin",mode:"same-origin",cache:"no-store",redirect:"error"} as const;
  async function receive(res:Response):Promise<OrderReply>{
    const v:unknown=await res.json().catch(()=>null);
    if(!res.ok){const code=orderCodes.safeParse(v&&typeof v==="object"&&"code" in v?v.code:null);
      // A 5xx or unknown response after POST cannot prove the database write failed.
      if(res.status>=500||!code.success)throw new Error("unconfirmed");throw new Refusal(code.data);}
    const r=orderReply.safeParse(v);if(!r.success||r.data.profile!==profile||Object.keys(scope).some(k=>r.data.scope[k as keyof PlanScope]!==scope[k as keyof PlanScope]))throw new Error("unconfirmed");return r.data;
  }
  async function get(view:"status"|"keys"|"proposal",ctrl:AbortController,options:{id?:string;keys?:string[]}={}){
    const q=new URLSearchParams({...base,view});if(options.id)q.set("requestId",options.id);for(const k of options.keys??[])q.append("key",k);
    const out=await receive(await fetch(path+"?"+q,{...common,method:"GET",headers:{"x-zenith-workspace":scope.workspaceId},signal:ctrl.signal}));
    if(out.view!==view||(out.view==="status"&&out.request&&options.id&&out.request.requestId!==options.id)||
      (out.view==="proposal"&&out.proposal.selectedKeys.join("/")!==options.keys?.join("/")))throw new Error("unconfirmed");return out;
  }
  async function task(fn:(ctrl:AbortController)=>Promise<void>,write?:Pending){
    if(flight.current)return;
    const c=new AbortController();flight.current=c;setBusy(true);setIssue("");setNow(Date.now());
    const failed=()=>{if(write){setUncertain(write);setRetryChecked(false);setProposal(undefined);setRecord(undefined);setReadAt(undefined);
      setIssue("The response was not confirmed. Check the saved request before taking another action.");}
      else setIssue("The saved record could not be checked. Try again.");};
    const timer=setTimeout(()=>{if(flight.current===c){flight.current=null;c.abort();failed();setBusy(false);}},12_000);
    try{await fn(c);}catch(e){if(flight.current===c){
      if(write&&!(e instanceof Refusal))failed();
      else {setIssue(e instanceof Refusal?messages[e.code]:"The saved record could not be checked. Try again.");setProposal(undefined);setReadAt(undefined);setRecord(undefined);
        if(write){setUncertain(undefined);setRetryChecked(false);lastKey.current=null;}}
    }}finally{clearTimeout(timer);if(flight.current===c){flight.current=null;setBusy(false);}}
  }
  const load=()=>{setOpen(true);return task(async c=>{
    setRecord(undefined);setReadAt(undefined);setProposal(undefined);setAllowed(false);
    // Status does not depend on a still-eligible source. Old requests stay inspectable/withdrawable when a new proposal cannot be made.
    setRetryChecked(false);
    const [initialStatus,keys]=await Promise.allSettled([get("status",c,uncertain?{id:uncertain.requestId}:{}),get("keys",c)]);
    let status=initialStatus,unmatched=false;
    if(uncertain&&status.status==="rejected"&&status.reason instanceof Refusal&&status.reason.code==="unavailable"){
      // A masked 404 is not proof nothing was saved. Revalidate this same scope using its latest visible record.
      [status]=await Promise.allSettled([get("status",c)]);unmatched=true;
    }
    if(flight.current!==c)return;
    const eligible=keys.status==="fulfilled"&&keys.value.view==="keys"?keys.value.eligibleKeySets:[];
    setSets(eligible);
    if(status.status!=="fulfilled"||status.value.view!=="status"){setRecord(undefined);setSelected([]);throw status.status==="rejected"?status.reason:new Error("unconfirmed");}
    const r=status.value.request,t=Date.now();setReadAt(t);setNow(t);setRecord(r);setAllowed(status.value.requestEnabled&&keys.status==="fulfilled"&&keys.value.requestEnabled);
    // An open order keeps its own keys. Terminal history is not a source of present choices.
    const matchingCurrent = r && eligible.find(keys=>keys.join("/")===r.selectedKeys.join("/"));
    setSelected(r?.state==="requested"?r.selectedKeys:matchingCurrent||(eligible.length===1?eligible[0]:[]));
    if(uncertain&&(r===null||r.requestId!==uncertain.requestId)){
      setRetryChecked(true);
      setIssue(unmatched?"The original request ID could not be confirmed. Retry only that same submission.":"This check did not confirm the original submission.");
      return;
    }
    setUncertain(undefined);if(r&&r.state!=="requested")lastKey.current=null;
    if(uncertain)setIssue(r?("Latest saved status: "+({requested:"requested.",withdrawn:"withdrawn.","operator-reviewed":"operator reviewed."} as const)[r.state])
      :"No matching record was returned at this check. A retry must use the same request ID.");
    else if(keys.status==="rejected")setIssue(keys.reason instanceof Refusal?messages[keys.reason.code]:"New choices are unavailable. Any saved request is shown below.");
    else if(!status.value.requestEnabled)setIssue(messages.request_paused);
    else if(!eligible.length&&!r)setIssue("No source-declared key set is eligible for this profile.");
  });};
  const prepare=()=>task(async c=>{
    setProposal(undefined);
    if(!allowed||!sets.some(v=>v.join("/")===selected.join("/")))throw new Refusal("keys_not_allowed");
    const [pr,sr]=await Promise.all([get("proposal",c,{keys:selected}),get("status",c)]);
    if(flight.current!==c)return;
    if(pr.view!=="proposal"||sr.view!=="status"||!pr.requestEnabled||!sr.requestEnabled||planReviewFreshness(pr.proposal.expiresAt)!=="valid")throw new Refusal("stale_proposal");
    const t=Date.now();setNow(t);setReadAt(t);setRecord(sr.request);
    if(sr.request?.state==="requested"){setProposal(undefined);setSelected(sr.request.selectedKeys);setIssue("An open request already exists for this service and profile.");return;}
    setProposal(pr.proposal);setAllowed(true);
  });
  const write=async (operation:Pending["operation"],retry?:Pending)=>{
    if(flight.current||(!retry&&uncertain)||(retry&&(!retryChecked||retry!==uncertain)))return;
    const sig=selected.join("/"),nowMs=Date.now();
    let input:Pending;
    if(retry){input=retry;setRetryChecked(false);}else
    if(operation==="submit"){
      if(!allowed||!proposal||proposal.selectedKeys.join("/")!==sig||planReviewFreshness(proposal.expiresAt,nowMs)!=="valid"||record===undefined||record?.state==="requested"){
        setIssue(messages.stale_proposal);setProposal(undefined);return;}
      // Only this explicit, confirmed click allocates the idempotency key; an uncertain response never automatically allocates a new one.
      if(!lastKey.current||lastKey.current.signature!==sig){let id:string;try{id=crypto.randomUUID();}catch{setIssue("A request ID could not be created in this browser.");return;}
        if(!requestUuid.safeParse(id).success)return;lastKey.current={signature:sig,requestId:id};}
      input={operation,selectedKeys:proposal.selectedKeys,proposalToken:proposal.proposalToken,requestId:lastKey.current.requestId};
    }else{
      if(!record?.canWithdraw||record.state!=="requested"||readAt===undefined||nowMs-readAt>=READ_MS){setIssue("Reload the saved request before withdrawing it.");return;}
      input={operation,requestId:record.requestId,expectedVersion:record.version};
    }
    return task(async c=>{
      const res=await fetch(path,{...common,method:"POST",headers:{"content-type":"application/json","x-zenith-workspace":scope.workspaceId},body:JSON.stringify({...base,...input}),signal:c.signal});
      const r=await receive(res);if(flight.current!==c)return;
      if(r.view!=="status"||!r.request||r.request.requestId!==input.requestId||
        (input.operation==="submit"&&r.request.selectedKeys.join("/")!==input.selectedKeys.join("/"))||
        (input.operation==="withdraw"&&r.request.state!=="withdrawn"))throw new Error("unconfirmed");
      const t=Date.now();setRecord(r.request);setSelected(r.request.selectedKeys);setNow(t);setReadAt(t);setProposal(undefined);setUncertain(undefined);setRetryChecked(false);setAllowed(r.requestEnabled);
      if(input.operation==="withdraw"||r.request.state!=="requested")lastKey.current=null;
    },input);
  };
  const displayed=record?.state==="requested"||(!selected.length&&record)?record.selectedKeys:selected;
  const model=externalConnectionRequestModel(scopeKey,{scopeKey,profile,selectedKeys:displayed,
    ...(proposal?{proposal:{selectedKeys:proposal.selectedKeys,proposalToken:proposal.proposalToken,expiresAt:proposal.expiresAt,effect:proposal.effect,setup:proposal.setup,keyStates:proposal.keyStates}}:{}),
    request:record,readAtMs:readAt,variablesScope:{slug,environmentId:scope.environmentId,serviceId:scope.serviceId},scopeLabels:{environment:environmentLabel,service:serviceLabel}},now);
  const valid=proposal&&planReviewFreshness(proposal.expiresAt,now)==="valid";
  return <section aria-label="External operator review" className="mt-3 space-y-3 border-t border-line pt-3">
    <button type="button" className={label} onClick={()=>void load()} disabled={busy}>{!open?"View request options":uncertain?"Check saved request":"Reload request status"}</button>
    {open&&<>
      {issue&&<p role="status" className="text-sm text-ink-mute">{issue} {issue===messages.verification_required&&<a className="underline" href="/account/mfa/challenge">Verify authenticator</a>}</p>}
      {uncertain&&retryChecked&&<button type="button" className={label} disabled={busy||(!allowed&&uncertain.operation==="submit")}
        onClick={()=>void write(uncertain.operation,uncertain)}>Retry the same {uncertain.operation==="withdraw"?"withdrawal":"submission"}</button>}
      {record!==undefined&&!uncertain&&allowed&&record?.state!=="requested"&&sets.length>0&&<div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm">Source-declared keys<select value={selected.join("/")} disabled={busy}
          onChange={e=>{const row=sets.find(v=>v.join("/")===e.target.value);setSelected(row??[]);setProposal(undefined);setIssue("");}}>
          <option value="">Choose keys</option>{sets.map(v=><option key={v.join("/")} value={v.join("/")}>{v.join(" + ")}</option>)}</select></label>
        <button type="button" className={label} disabled={busy||!sets.some(v=>v.join("/")===selected.join("/"))} onClick={()=>void prepare()}>Prepare review request</button>
      </div>}
      {displayed.length>0&&(record!==undefined||proposal)&&<ExternalConnectionReview expectedScopeKey={scopeKey} model={model} busy={busy||!!uncertain}
        onRequest={allowed&&valid&&!uncertain&&record!==undefined&&record?.state!=="requested"?()=>write("submit"):undefined}
        onWithdraw={record?.state==="requested"&&record.canWithdraw&&!uncertain&&readAt!==undefined&&now-readAt<READ_MS?()=>write("withdraw"):undefined}/>}
      {record===null&&displayed.length===0&&!uncertain&&<p className="text-sm text-ink-mute">No saved review request was found for this profile.</p>}
    </>}
  </section>;
}
