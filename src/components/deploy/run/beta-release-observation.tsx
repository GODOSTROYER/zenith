"use client";
import {useEffect,useState} from "react";
import {useShellOptional} from "@/components/shell/shell-context";
import {api} from "@/lib/client/api";
import {journalId,sameJournalScope,type JournalScope} from "@/lib/view/deployment-log-journal";
import {readObservationSnapshot,type ObservationCode,type ObservationSnapshot,type ReleaseTuple} from "@/lib/beta/release-evidence/contract";
const wording:Record<ObservationCode,string>={
 build_started:"Build started",build_finished:"Build finished",build_failed:"Build failed",
 rollout_started:"Rollout started",rollout_stopped:"Rollout stopped",rollout_finished:"Rollout finished",
 identity_correlated:"Probe and revision matched in rehearsal",reachability_only:"Reachability only; revision not proven",
 identity_mismatch:"Serving identity did not match",observation_stale:"Observation was stale",not_observed:"No independent observation",
 health_reported:"Health signal received",health_failed:"Health check failed",signal_unavailable:"Health signal unavailable",
 prior_capsule_matched:"Previous image, configuration and secret versions matched in rehearsal",
 retained_inputs_unavailable:"Previous release inputs were unavailable",no_predecessor:"No prior release recorded",recovery_not_proven:"Recovery not proven",
 absence_observed:"Owned inventory was empty in rehearsal",retained_assets:"Assets remained in rehearsal",inventory_unconfirmed:"Inventory unconfirmed",
};
/** Render only on an explicitly held release. Opening is a read; it cannot deploy, rotate, or promote. */
export function BetaReleaseObservations({subject}:{subject:Omit<ReleaseTuple,"workspaceId">}){
 const shell=useShellOptional(),boot=shell?.boot,actor=boot?.user?.id,ws=boot?.workspace?.id,role=boot?.role;
 if(shell?.error||!journalId(actor)||!journalId(ws)||!role||!["viewer","editor","admin"].includes(role)||!Object.values(subject).every(journalId))return null;
 const s:JournalScope={...subject,workspaceId:ws,principalId:actor,role};
 return <ScopedEvidence key={JSON.stringify(s)} scope={s}/>;
}
function ScopedEvidence({scope:s}:{scope:JournalScope}){
 const [open,setOpen]=useState(false),[attempt,setAttempt]=useState(0),[result,setResult]=useState<ObservationSnapshot|null|undefined>(undefined);
 const {workspaceId,projectId,environmentId,deploymentId,revisionId,principalId,role}=s;
 useEffect(()=>{
   if(!open)return;
   const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),7000);let active=true;
   const p=new URLSearchParams({workspace:workspaceId,principal:principalId,project:projectId,env:environmentId,revision:revisionId});
   const scope={workspaceId,projectId,environmentId,deploymentId,revisionId,principalId,role};
   void api<{scope?:Partial<JournalScope>;observation?:ObservationSnapshot}>("/api/deployments/"+encodeURIComponent(deploymentId)+"/release-observation?"+p,{headers:{"x-zenith-workspace":workspaceId},signal:controller.signal}).then(b=>{
     if(!sameJournalScope(scope,b?.scope)||!b.observation)throw Error();
     const {publicServing,rollback,cleanup,providerOutput,...wire}=b.observation;
     if(publicServing!=="not-verified"||rollback!=="not-verified"||cleanup!=="not-verified"||providerOutput!=="not-collected")throw Error();
     const state=readObservationSnapshot(wire,scope);if(!state)throw Error();if(active)setResult(state);
   }).catch(()=>{if(active)setResult(null);}).finally(()=>clearTimeout(timer));
   return ()=>{active=false;clearTimeout(timer);controller.abort();};
 },[open,attempt,workspaceId,projectId,environmentId,deploymentId,revisionId,principalId,role]);
 return <details className="mb-6 rounded-ctl border border-line px-4 py-3 text-sm" onToggle={e=>{const next=e.currentTarget.open;if(next!==open){setResult(undefined);setOpen(next);}}}>
   <summary className="cursor-pointer font-medium text-ink">Release rehearsal records</summary>
   {open&&<div className="mt-2 text-ink-mute">
     <p>Internal checks only. They don’t confirm live HTTPS, provider logs, rollback or cleanup.</p>
     {!result?<p role="status">{result===undefined?"Loading records…":"Records couldn’t be confirmed for this release."} {result===null&&<button type="button" className="underline" onClick={()=>{setResult(undefined);setAttempt(x=>x+1);}}>Retry read</button>}</p>:<>
       <p>{result.mode==="customer-owned"?"Customer-owned AWS":"Zenith-managed AWS"} · {result.available===0?"No rehearsal entries for this release.":result.available>32?"Showing the latest 32 of "+result.available+" rehearsal entries.":result.available+" rehearsal "+(result.available===1?"entry.":"entries.")}</p>
       {result.entries.length>0&&<ul className="my-2 space-y-1">{result.entries.map(n=><li key={n.source+":"+n.sequence}>{wording[n.code]} · <time dateTime={n.observedAt}>{new Date(n.observedAt).toISOString().replace("T"," ").slice(0,19)} UTC</time></li>)}</ul>}
       {result.capped&&<p>This release has reached its rehearsal record limit; later events may be missing.</p>}
     </>}
   </div>}
 </details>;
}
