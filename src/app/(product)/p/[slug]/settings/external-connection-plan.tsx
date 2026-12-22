"use client";
import {useEffect,useId,useRef,useState} from "react";
import {ScopedExternalRequest} from "./external-request-control";
import {requestProfile} from "@/lib/view/external-request-wire";
import {Button} from "@/components/ui/button";
import {manifestScopeLabel} from "@/lib/view/service-config-comparison";
import {planId,planIntent,planProfile,planProfileLabels,planResponse,planReviewFreshness,planStatusLabels,planNextLabels,type PlanProfile,type PlanScope,type PublicExternalPlan} from "@/lib/view/scoped-external-plan";

export interface ExternalPlanEntryProps {
  workspaceId:string;principalId:string;role:string|undefined;environmentId:string;projectId:string;
  services:readonly {id:string;name:string}[]; environmentName:string; projectSlug?:string; signed:boolean;
}
type ServiceChoice={id:string;label:string};
type Screen={phase:"idle"|"loading"|"unavailable"|"expired"}|{phase:"result";plan:PublicExternalPlan};
const scopesMatch=(actual:PlanScope,want:PlanScope)=>Object.entries(want).every(([k,v])=>actual[k as keyof PlanScope]===v);
const classes="min-h-9 rounded-ctl border border-control-line bg-bg px-2 py-1 text-sm text-ink";
export function ExternalConnectionPlanEntry(p:ExternalPlanEntryProps) {
  if(!p.signed||p.role!=="admin"||![p.workspaceId,p.principalId,p.projectId,p.environmentId].every(v=>planId.safeParse(v).success))return null;
  const counts=new Map<string,number>();
  for(const s of p.services)if(s && planId.safeParse(s.id).success)counts.set(s.id,(counts.get(s.id)??0)+1);
  const services=p.services.filter(s=>s && counts.get(s.id)===1).map((s,i)=>({id:s.id,label:manifestScopeLabel(s.name,"Service "+(i+1))}));
  const labels=new Map<string,number>();for(const s of services)labels.set(s.label,(labels.get(s.label)??0)+1);
  const choices=services.map((s,i)=>labels.get(s.label)!>1?{...s,label:s.label+" ("+(i+1)+")"}:s);
  return <ScopedEntry key={JSON.stringify([p.workspaceId,p.principalId,p.role,p.projectId,p.projectSlug,p.environmentId,choices])}
    scope={{workspaceId:p.workspaceId,principalId:p.principalId,projectId:p.projectId,environmentId:p.environmentId}}
    envLabel={manifestScopeLabel(p.environmentName,"this environment")} services={choices} slug={p.projectSlug}/>;
}
function ScopedEntry({scope,envLabel,services,slug}:{scope:Omit<PlanScope,"serviceId">;envLabel:string;services:ServiceChoice[];slug?:string}) {
  const [open,setOpen]=useState(false),id=useId();
  return <section aria-label="External dependency planning" className="rounded-card border border-line p-4">
    <h3 className="text-sm font-semibold text-ink">External dependencies</h3>
    <p className="my-2 text-sm text-ink-mute">Review what an existing service needs in {envLabel}. Nothing is connected or deployed.</p>
    <button type="button" className="ui-button min-h-9 text-sm font-medium" aria-expanded={open} aria-controls={id} onClick={()=>setOpen(!open)}>{open?"Close plan":"Open connection plan"}</button>
    <div id={id}>{open&&(services.length?<Planner scope={scope} services={services} envLabel={envLabel} slug={slug}/>:<p role="status" className="mt-3 text-sm text-ink-mute">Add a service to the project draft first.</p>)}</div>
  </section>;
}
function Planner({scope,services,envLabel,slug}:{scope:Omit<PlanScope,"serviceId">;services:ServiceChoice[];envLabel:string;slug?:string}) {
  const [serviceId,selectService]=useState(services.length===1?services[0].id:""),[profile,selectProfile]=useState<PlanProfile|"">(""),[intent,setIntent]=useState<"attach-existing"|"provision-new">("attach-existing");
  const [screen,setScreen]=useState<Screen>({phase:"idle"}), flight=useRef<AbortController|null>(null);
  const invalidate=()=>{flight.current?.abort();flight.current=null;setScreen({phase:"idle"});};
  useEffect(()=>()=>{flight.current?.abort();flight.current=null;},[]);
  const expiry=screen.phase==="result"&&screen.plan.status==="binding-records-reviewed"?screen.plan.recheckBy:"";
  useEffect(()=>{
    if(!expiry)return;
    const expire=()=>{if(Date.now()>=Date.parse(expiry))setScreen({phase:"expired"});};
    const t=setTimeout(expire,Math.max(0,Date.parse(expiry)-Date.now()));window.addEventListener("focus",expire);document.addEventListener("visibilitychange",expire);
    return ()=>{clearTimeout(t);window.removeEventListener("focus",expire);document.removeEventListener("visibilitychange",expire);};
  },[expiry]);
  const read=async()=>{
    if(flight.current||!profile||!services.some(s=>s.id===serviceId))return;
    const ctrl=new AbortController();flight.current=ctrl;setScreen({phase:"loading"});
    const t=setTimeout(()=>{if(flight.current===ctrl){flight.current=null;ctrl.abort();setScreen({phase:"unavailable"});}},12000);
    try{
      const q=new URLSearchParams({environmentId:scope.environmentId,serviceId,profile,intent});
      const res=await fetch("/api/projects/"+encodeURIComponent(scope.projectId)+"/external-connection-plan?"+q,{method:"GET",credentials:"same-origin",mode:"same-origin",cache:"no-store",redirect:"error",headers:{"x-zenith-workspace":scope.workspaceId},signal:ctrl.signal});
      if(!res.ok)throw Error();
      const r=planResponse.safeParse(await res.json());
      if(!r.success||!scopesMatch(r.data.scope,{...scope,serviceId})||r.data.plan.profile!==profile||r.data.plan.intent!==intent)throw Error();
      if(flight.current===ctrl){
        const result=r.data.plan;
        const freshness=result.status==="binding-records-reviewed"?planReviewFreshness(result.recheckBy):"valid";
        if(freshness==="invalid")setScreen({phase:"unavailable"});
        else if(freshness==="expired")setScreen({phase:"expired"});
        else setScreen({phase:"result",plan:result});
      }
    }catch{if(flight.current===ctrl)setScreen({phase:"unavailable"});}
    finally{clearTimeout(t);if(flight.current===ctrl)flight.current=null;}
  };
  const order=requestProfile.safeParse(profile),service=services.find(s=>s.id===serviceId);
  return <div className="mt-4 space-y-3 border-t border-line pt-3">
    <div className="grid gap-3 sm:grid-cols-3">
      <label className="grid gap-1 text-sm">Service <select className={classes} value={serviceId} onChange={e=>{invalidate();selectService(e.target.value);}}>
        <option value="">Choose a service</option>{services.map(s=><option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
      <label className="grid gap-1 text-sm">Dependency <select className={classes} value={profile} onChange={e=>{invalidate();const p=planProfile.safeParse(e.target.value);selectProfile(p.success?p.data:"");}}>
        <option value="">Choose a profile</option>{planProfile.options.map(p=><option key={p} value={p}>{planProfileLabels[p]}</option>)}</select></label>
      <label className="grid gap-1 text-sm">Intent <select className={classes} value={intent} onChange={e=>{invalidate();const i=planIntent.safeParse(e.target.value);if(i.success)setIntent(i.data);}}>
        <option value="attach-existing">Use an existing resource</option><option value="provision-new">Check creation support</option></select></label>
    </div>
    <Button type="button" size="sm" variant="quiet" disabled={!serviceId||!profile||screen.phase==="loading"} onClick={()=>void read()}>
      {screen.phase==="loading"?"Reviewing records…":"Review saved records"}
    </Button>
    <div role="status" aria-live="polite" className="text-sm text-ink-mute">
      {screen.phase==="result"?<><p className="font-semibold text-ink">{planStatusLabels[screen.plan.status]}</p><p>{planNextLabels[screen.plan.next]}</p>
        {screen.plan.status==="binding-records-reviewed"&&<p>Recheck by <time dateTime={screen.plan.recheckBy}>{screen.plan.recheckBy.slice(11,19)} UTC</time>.</p>}</>:
        screen.phase==="unavailable"?"Plan unavailable for this selection. No provider was contacted.":
        screen.phase==="expired"?"The saved review expired. Review the records again.":null}
    </div>
    {slug&&service&&intent==="attach-existing"&&order.success&&
      <ScopedExternalRequest scope={{...scope,serviceId}} slug={slug} profile={order.data} serviceLabel={service.label} environmentLabel={envLabel}/>}
  </div>;
}
