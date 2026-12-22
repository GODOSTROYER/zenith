"use client";

import Link from "next/link";
import type {ReactNode} from "react";
import {useId} from "react";
import {ArrowRight,ArrowUpRight,FileText,Layers3,ListChecks,RotateCcw,SquareTerminal} from "lucide-react";
import {attemptNavigationId} from "@/lib/view/attempt-navigation-id";
import {manifestScopeLabel} from "@/lib/view/service-config-comparison";

export type StoppedRecoveryAssessment = {
  state:"eligible"|"blocked"|"checking"|"unavailable"|"stale";
  /** Fixed user-facing copy from the server reason mapper, never an arbitrary error. */
  reason:string;
  /** Actual role- and evidence-gated retry *review*, never a direct execute button. */
  control?:ReactNode;
  /** Repeat only the safe eligibility read. */
  reload?:()=>void;
};
export interface StoppedRecoveryOptionsProps {
  revision?:number;
  environment:string;
  attemptId?:string;
  draftHref?:string;
  journalHref:string;
  inspectHref?:string;
  resourcesHref?:string;
  serviceHref?:string;
  retry?:StoppedRecoveryAssessment;
}

const focus="rounded-ctl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const primary=focus+" inline-flex min-h-10 w-fit max-w-full items-center justify-center gap-2 bg-signal px-4 py-2.5 text-[13px] font-semibold text-on-signal transition-colors hover:bg-signal-strong";
const minor=focus+" inline-flex min-h-8 w-fit min-w-0 max-w-full items-center gap-1.5 py-1 text-[13px] font-medium text-ink-mute underline decoration-line-strong underline-offset-4 hover:text-ink";
function localDestination(raw?:string) {
  if(!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\") || [...raw].some(c=>c.charCodeAt(0)<32))return;
  try {const u=new URL(raw,"https://zenith.invalid");if(u.origin==="https://zenith.invalid" && (u.pathname.startsWith("/p/") || u.pathname.startsWith("/platform/environments/")))return raw;}catch{}
}
function recordedDestination(raw:string|undefined,id:string|undefined,journal:boolean) {
  const href=localDestination(raw);
  if(!href || !id)return;
  try {
    const url=new URL(href,"https://zenith.invalid"),parts=url.pathname.split("/");
    if(parts.length!==5 || parts[1]!=="p" || !parts[2] || parts[3]!=="deploys" || decodeURIComponent(parts[4])!==id ||
       url.searchParams.getAll("env").length!==1 || !url.searchParams.get("env") || url.searchParams.getAll("view").length!==1 || url.searchParams.get("view")!=="details")return;
    if(journal ? (url.searchParams.getAll("section").length!==1 || url.searchParams.get("section")!=="log" || url.hash!=="#deployment-log") : url.searchParams.has("section"))return;
    return href;
  } catch {}
}

/** A legitimate same-origin URL can still lead to a different company's
 * project or environment. Derive the allowed local targets from the exact
 * canonical attempt link the caller built for this route. */
function contextDestination(raw:string|undefined,journal:string|undefined,kind:"draft"|"service"|"resource"|"attempt") {
  const candidate=localDestination(raw); if(!candidate || !journal)return;
  try {
    const url=new URL(candidate,"https://zenith.invalid"), source=new URL(journal,"https://zenith.invalid");
    const env=source.searchParams.get("env"), project=source.pathname.split("/").slice(0,3).join("/");
    if(!env)return;
    if(kind==="resource")return url.pathname==="/platform/environments/"+encodeURIComponent(env) && url.hash==="#resource-records" && !url.search ? candidate : undefined;
    if(url.searchParams.getAll("env").length!==1 || url.searchParams.get("env")!==env)return;
    if(kind==="attempt")return url.pathname===source.pathname ? candidate : undefined;
    if(url.pathname.replace(/\/$/,"")!==project || url.searchParams.getAll("panel").length!==1)return;
    if(kind==="draft")return url.searchParams.get("panel")==="review" ? candidate : undefined;
    return url.searchParams.get("panel")==="service" && !!url.searchParams.get("service") ? candidate : undefined;
  }catch{return;}
}

export function StoppedRecoveryOptions({revision,environment,attemptId,draftHref,journalHref,inspectHref,resourcesHref,serviceHref,retry}:StoppedRecoveryOptionsProps){
  const title=useId(), caption=useId();
  const scope=manifestScopeLabel(environment,"this environment");
  const runId=attemptNavigationId(attemptId);
  const displayed=runId && manifestScopeLabel(runId,"");
  const shortId=runId ? (displayed && displayed.length<=24 ? displayed : "…"+runId.slice(-8)) : undefined;
  const number=typeof revision==="number" && Number.isSafeInteger(revision) && revision>0 ? revision : undefined;
  const journal=recordedDestination(journalHref,runId,true);
  const draft=contextDestination(draftHref,journal,"draft"), inventory=contextDestination(resourcesHref,journal,"resource");
  const service=draft ? contextDestination(serviceHref,journal,"service") : undefined;
  const inspect=contextDestination(recordedDestination(inspectHref,runId,false),journal,"attempt");
  const eligible=retry?.state==="eligible" && !!retry.control && !!runId && !!journal;
  const primaryHref=eligible?undefined:service ?? draft ?? journal;
  const primaryIsService=!!service && primaryHref===service;
  const primaryIsDraft=!!draft && primaryHref===draft;
  const reason=retry?.state==="eligible"&&!eligible ? "A new eligibility check is required before reviewing this retry." : retry?.reason;
  const frame=retry?" @min-[620px]:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] @min-[620px]:gap-x-7":"";
  const showJournal=!!journal && primaryHref!==journal;
  return <section className="@container min-w-0 rounded-panel border border-line bg-bg2" aria-labelledby={title}>
    <header className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 pb-3 pt-5 @min-[620px]:px-6">
      <h2 id={title} className="text-[19px] font-semibold leading-6 tracking-[-.025em] text-ink">Recovery options</h2>
      <span className="break-words text-xs text-ink-mute">{shortId?<span>Attempt ID: <code className="font-mono text-ink">{shortId}</code></span>:<>{scope}{number!==undefined?" · Revision "+number:""}</>}</span>
    </header>
    <div className={"mx-5 grid min-w-0 items-start gap-y-4 border-t border-line py-4 @min-[620px]:mx-6"+frame}>
      <div className="min-w-0">
        {eligible?retry.control:primaryHref?<Link className={primary} href={primaryHref}>
          {primaryIsService?<ListChecks size={15} aria-hidden="true"/>:primaryIsDraft?<FileText size={15} aria-hidden="true"/>:<SquareTerminal size={15} aria-hidden="true"/>}
          {primaryIsService?"Review current service settings":primaryIsDraft?"Review current draft":"Open recorded run journal"}<ArrowRight size={14} aria-hidden="true"/>
        </Link>:<p className="text-sm font-medium text-ink">No review action available</p>}
        <p className="mt-2 max-w-[46ch] text-xs leading-relaxed text-ink-mute">
          {eligible?"Reviews a new local Sandbox run of the saved revision.":primaryIsService?"Opens this service in today’s draft. Nothing deploys.":primaryIsDraft?"Opens today’s project draft. Nothing deploys.":journal?"Read the events saved for this attempt.":"The available records do not establish a safe next action."}
        </p>
      </div>
      {eligible?<div className="min-w-0 border-t border-line pt-3 @min-[620px]:border-l @min-[620px]:border-t-0 @min-[620px]:pl-6 @min-[620px]:pt-0">
        {draft && <Link className={minor} href={draft}><FileText size={15} aria-hidden="true"/>Review current draft<ArrowUpRight size={12} aria-hidden="true"/></Link>}
        {draft && <p className="text-xs leading-relaxed text-ink-mute">Use the current draft instead of the saved revision.</p>}
      </div>:retry?<div className="min-w-0 border-t border-line pt-3 @min-[620px]:border-l @min-[620px]:border-t-0 @min-[620px]:pl-6 @min-[620px]:pt-0">
        <p className="inline-flex items-center gap-1.5 text-[13px] font-semibold leading-5 text-ink"><RotateCcw size={14} aria-hidden="true" className="text-ink-mute"/>Exact retry</p>
        <p id={caption} role="status" aria-live="polite" aria-atomic="true" className="mt-1 max-w-[58ch] text-[13px] leading-5 text-ink-mute">{reason || (retry.state==="checking"?"Checking this attempt’s eligibility.":"Not available for this attempt.")}</p>
        {(retry.state==="unavailable"||retry.state==="stale")&&retry.reload&&<button type="button" className={minor} onClick={retry.reload} aria-describedby={caption}>Recheck retry eligibility</button>}
      </div>:null}
    </div>
    {(showJournal||inspect||inventory||service)&&<nav aria-label="Recovery evidence" className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-0.5 border-t border-line px-5 py-1.5 @min-[620px]:px-6">
      {showJournal&&<Link className={minor} href={journal}><SquareTerminal size={14} aria-hidden="true"/>Open recorded run journal</Link>}
      {inspect&&<Link className={minor} href={inspect}>Inspect this attempt<ArrowUpRight size={12} aria-hidden="true"/></Link>}
      {inventory&&<Link className={minor} href={inventory}><Layers3 size={14} aria-hidden="true"/>View environment resource records</Link>}
      {primaryIsService && draft && <Link className={minor} href={draft}><FileText size={14} aria-hidden="true"/>Review current draft</Link>}
      {service && primaryHref!==service && <Link className={minor} href={service}><ListChecks size={14} aria-hidden="true"/>Open service settings</Link>}
    </nav>}
  </section>;
}
