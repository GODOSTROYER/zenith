"use client";

import {useEffect,useId,useState,useSyncExternalStore} from "react";
import {environmentSecretSummary} from "@/lib/view/environment-secret-summary";
import {environmentSecretScopeKey,type EnvironmentSecretReadContext,type EnvironmentSecretStatus} from "@/lib/view/environment-secret-status";

type Props = {current:EnvironmentSecretReadContext|null; status:EnvironmentSecretStatus};
const noSubscribe=()=>()=>{};
const inBrowser=()=>true, onServer=()=>false;
type Observed = Extract<EnvironmentSecretStatus,{kind:"observed"}>;
const shell="min-w-0 rounded-panel border border-line bg-bg2 p-4 text-ink";
const title="text-[15px] font-semibold tracking-tight";
const utc=(iso:string)=>iso.slice(0,10)+" "+iso.slice(11,19)+" UTC";
const mono=()=>typeof performance==="undefined"?Date.now():performance.now();

function Unavailable(){
  const id=useId();
  return <section aria-labelledby={id} className={shell}>
    <h3 id={id} className={title}>Environment secret</h3>
    <p role="status" className="mt-2 text-sm text-ink-mute">Secret details are unavailable for this selection.</p>
  </section>;
}

/** Standalone metadata card. No value input, HTTP, persistence, action callback or release authority.
 * The containing signed pane must independently label its selected service and environment.
 * Never pass plaintext, a project-name lookup, a physical reference, or a whole vault record. */
export function EnvironmentSecretStatusCard({current,status}:Props){
  // Never serialize key metadata into a static/pre-hydration fragment. This is not authorization.
  const hydrated=useSyncExternalStore(noSubscribe,inBrowser,onServer);
  const expected=environmentSecretScopeKey(current);
  if(!hydrated || !expected || !current || !status || status.kind!=="observed" || status.scopeKey!==expected || status.key!==current.scope.key) return <Unavailable/>;
  // Keep a receipt's elapsed-time guard mounted on expiry. Reset the native disclosure
  // for a new observation/identity, but do not resurrect it if the wall clock rolls back.
  const identity=JSON.stringify([expected,status.checkedAt,status.validUntil,status.source?.state,status.source?.state!=="not-enrolled"?status.source?.generation:null,status.legacy]);
  return <Observation key={identity} current={current} status={status}/>;
}
function Observation({current,status}:{current:EnvironmentSecretReadContext;status:Observed}){
  const header=useId();
  const [anchor]=useState(()=>({wall:Date.now(),mono:mono()}));
  const [expired,withdraw]=useState(false);
  const start=Date.parse(status.checkedAt),end=Date.parse(status.validUntil);
  // If wall time is moved backwards while the page sleeps, monotonic elapsed time cannot extend the receipt.
  useEffect(()=>{
    const invalid=()=>Date.now()<start || Math.max(Date.now(),anchor.wall+Math.max(0,mono()-anchor.mono))>=end;
    const onReturn=()=>{if(invalid())withdraw(true);};
    const remaining=end-Math.max(Date.now(),anchor.wall+Math.max(0,mono()-anchor.mono));
    const timer=window.setTimeout(()=>withdraw(true),Math.max(0,remaining));
    window.addEventListener("pageshow",onReturn);window.addEventListener("focus",onReturn);document.addEventListener("visibilitychange",onReturn);
    return ()=>{window.clearTimeout(timer);window.removeEventListener("pageshow",onReturn);window.removeEventListener("focus",onReturn);document.removeEventListener("visibilitychange",onReturn);};
  },[anchor,start,end]);
  const wall=Date.now();
  const view=environmentSecretSummary(current,status,Math.max(wall,anchor.wall+Math.max(0,mono()-anchor.mono)));
  if(expired || wall<start || view.kind!=="observed")return <Unavailable/>;
  return <section aria-labelledby={header} className={shell}>
    <h3 id={header} className={title}>Environment secret <code className="ml-1 break-all font-mono text-[13px] font-medium">{view.key}</code></h3>
    <dl className="mt-3 grid min-w-0 gap-3 border-y border-line py-3 sm:grid-cols-2">
      <div><dt className="text-xs text-ink-mute">Selected environment</dt><dd className="mt-1 text-sm font-medium">{view.sourceLabel}</dd></div>
      <div><dt className="text-xs text-ink-mute">Project draft</dt><dd className="mt-1 text-sm font-medium">{view.projectLabel}</dd></div>
    </dl>
    <p className="mt-2 text-xs text-ink-mute">{view.lead}</p>
    <details className="mt-2">
      <summary className="min-h-10 w-fit cursor-pointer rounded-sm py-2.5 text-sm font-medium underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">Scope and rotation</summary>
      <div className="mt-1 max-w-prose space-y-2 text-sm text-ink-mute">
        <p>{view.guidance}</p><p>A project-shared reference is not a fallback. No project or sibling value is copied into this environment.</p>
        {view.changed&&<p className="text-xs">Record change {view.changed.generation} · <time dateTime={view.changed.at}>{utc(view.changed.at)}</time></p>}
        <p className="text-xs">Metadata checked <time dateTime={view.checkedAt}>{utc(view.checkedAt)}</time></p>
      </div>
    </details>
  </section>;
}
