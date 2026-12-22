"use client";

import { useLayoutEffect, useRef } from "react";
import { ChevronDown, CircleCheck, Clock3, FileQuestion, Files, LockKeyhole, RotateCw, ShieldQuestion } from "lucide-react";
import { awsOwnershipCopy, savedAwsHostLabel } from "./aws-ownership-copy";

type Owner = "customer-owned" | "zenith-managed";
type ReadState = "idle" | "checking" | "result" | "stale" | "expired" | "failed" | "denied";
type Report = { owner: Owner | null; reason: string; checkedAt: string; validUntil?: string };
type Handoff = { workspaceId: string; projectId: string; environmentId: string; connectionId?: string };
export interface AwsOwnershipStatusProps {
  state: ReadState;
  report?: Report;
  savedOwner?: Owner | null;
  handoff?: Handoff;
  onCheck: () => void;
}

const dateFormat = new Intl.DateTimeFormat("en-GB", {year:"numeric", month:"short", day:"2-digit", hour:"2-digit", minute:"2-digit", second:"2-digit", hourCycle:"h23", timeZone:"UTC"});
function timeLabel(value?: string) {
  if (!value || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return undefined;
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? {iso:d.toISOString(), label:dateFormat.format(d) + " UTC"} : undefined;
}
// Internal handles only. Never print an ARN, cloud account number, credential, URL, email or raw diagnostic.
function scopeId(value?: string) {
  if (!value || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(value)) return undefined;
  return /\d{12}|^(?:AKIA|ASIA|gh[pousr]_|github_pat_|sk[-_]|rk[-_]|arn[.:-])|(?:password|secret|credential|token)/i.test(value) ? undefined : value;
}

const disclosureClass = "group flex min-h-9 w-fit cursor-pointer list-none items-center gap-1.5 rounded-sm text-[13px] font-medium text-ink-mute hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden";
function Arrow() { return <ChevronDown size={14} aria-hidden="true" className="shrink-0 transition-transform group-open/ownership:rotate-180 motion-reduce:transition-none"/>; }

function HandoffDetails({ids, text}: {ids: Handoff; text: string}) {
  const labels = [
    ["Workspace", scopeId(ids.workspaceId)], ["Project", scopeId(ids.projectId)],
    ["Environment", scopeId(ids.environmentId)], ["Connection", scopeId(ids.connectionId)],
  ].filter((item): item is [string, string] => !!item[1]);
  return <details className="group/ownership min-w-0">
    <summary className={disclosureClass + " !text-ink"}><FileQuestion size={14} aria-hidden="true"/>How to request an ownership review <Arrow/></summary>
    <div className="max-w-2xl border-l-2 border-line-strong pl-3 pb-1">
      <p className="text-[13px] leading-relaxed text-ink-mute">{text}</p>
      {labels.length > 0 && <dl aria-label="Operator handoff references" className="mt-2 grid gap-x-5 gap-y-1.5 sm:grid-cols-2">
        {labels.map(([label,id])=><div className="min-w-0" key={label}>
          <dt className="text-xs text-ink-mute">{label}</dt><dd className="break-all font-mono text-xs text-ink">{id}</dd>
        </div>)}
      </dl>}
    </div>
  </details>;
}

function HostBoundary({owner}: {owner:Owner | null}) {
  if (!owner) return <Files size={23} strokeWidth={1.5} aria-hidden="true"/>;
  return <svg viewBox="0 0 56 56" fill="none" aria-hidden="true" className="size-10">
    <g stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
      {owner==="zenith-managed" ? <>
        <path d="m8 33 20 10 20-10" className="text-ink-faint"/>
        <path d="m8 27 20 10 20-10" className="text-ink-mute"/>
        <path d="m8 21 20-10 20 10-20 10z" fill="var(--inset)"/><path d="m23 21 5-2.6 5 2.6-5 2.6z" fill="var(--signal-text)" stroke="none"/>
      </> : <>
        <path d="m11 20 17-9 17 9v18l-17 9-17-9z" fill="var(--inset)"/>
        <path d="m11 20 17 9 17-9M28 29v18" className="text-ink-mute"/><path d="m19 16 17 9v6" className="text-signal-text"/>
      </>}
    </g>
  </svg>;
}

/** One saved setting, one time-bound review. Neither is a selector or a deployment capability. */
export function AwsOwnershipStatus({state,report,savedOwner,handoff,onCheck}: AwsOwnershipStatusProps) {
  const denied=state==="denied", pending=state==="checking";
  const result=state==="result" ? report : undefined;
  const checked=result ? timeLabel(result.checkedAt) : undefined;
  const until=result ? timeLabel(result.validUntil) : undefined;
  const shapeOk=!!checked && !!until && Date.parse(until.iso)>Date.parse(checked.iso);
  const matches = result?.reason==="identity_only_not_deployable" && !!result.owner && shapeOk;
  const reason = state==="result" ? (result?.reason==="identity_only_not_deployable" && !matches ? "failed" : result?.reason ?? "failed")
    : denied ? "access-unavailable" : state;
  const owner=denied ? null : result?.owner ?? savedOwner ?? null;
  const text=awsOwnershipCopy(reason,owner);
  const EvidenceIcon=pending ? RotateCw : matches ? CircleCheck : denied ? LockKeyhole : state==="stale" || state==="expired" ? Clock3 : result ? FileQuestion : ShieldQuestion;
  const focusIfRemoved=useRef(false), heading=useRef<HTMLHeadingElement>(null);
  useLayoutEffect(()=>{
    if (denied && focusIfRemoved.current && document.activeElement===document.body) heading.current?.focus();
    if (state!=="checking") focusIfRemoved.current=false;
  },[denied,state]);

  return <section aria-label="AWS hosting ownership" className="app-panel p-5 sm:p-6">
    <header>
      <p className="flex items-center gap-2 text-xs font-medium text-ink-mute"><span className="tracking-[.1em]">AWS</span><span aria-hidden="true" className="h-3 w-px bg-line-strong"/>Read only</p>
      <h2 tabIndex={-1} ref={heading} className="mt-1 text-[24px] font-semibold leading-tight tracking-[-.035em] text-ink">Hosting ownership</h2>
    </header>
    <div role="status" aria-live="polite" aria-atomic="true" className="mt-5 divide-y divide-line rounded-xl border border-line bg-bg2 sm:grid sm:grid-cols-[minmax(14rem,0.78fr)_minmax(0,1.22fr)] sm:divide-x sm:divide-y-0">
      {!denied && <div className="flex min-w-0 items-start gap-3.5 p-4 sm:p-5">
        <span aria-hidden="true" className="mt-0.5 grid size-10 shrink-0 place-items-center rounded-lg border border-line bg-inset text-ink">
          <HostBoundary owner={owner}/>
        </span>
        <div className="min-w-0">
          <p className="text-xs text-ink-mute">Saved hosting mode</p>
          <p className="mt-0.5 text-[17px] font-semibold leading-snug tracking-tight text-ink">{savedAwsHostLabel(owner)}</p>
        </div>
      </div>}
      <div className={`flex min-w-0 items-start gap-3 p-4 sm:p-5 ${denied ? "sm:col-span-2":""}`}>
        <EvidenceIcon size={18} strokeWidth={1.8} aria-hidden="true" className={`mt-0.5 shrink-0 ${pending ? "motion-safe:animate-spin" : ""} ${matches ? "text-ok" : result && !matches || state==="expired" ? "text-warn" : "text-ink-mute"}`}/>
        <div className="min-w-0">
          <p className="text-[15px] font-semibold leading-snug tracking-tight text-ink">{text.heading}</p>
          <p className="mt-1 max-w-[65ch] text-[13px] leading-relaxed text-ink-mute">{text.detail}</p>
          {checked && <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs leading-relaxed text-ink-mute">
            <div><dt className="inline">Records checked: </dt><dd className="inline"><time dateTime={checked.iso}>{checked.label}</time></dd></div>
            {matches && until && <div><dt className="inline">Valid until: </dt><dd className="inline"><time dateTime={until.iso}>{until.label}</time></dd></div>}
          </dl>}
        </div>
      </div>
    </div>

    {!denied && <footer className="mt-3 flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
      <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-5 gap-y-1">
        {text.handoff && handoff && <HandoffDetails ids={handoff} text={text.handoff}/>}
        <details className="group/ownership min-w-0">
          <summary className={disclosureClass}>Hosting models <Arrow/></summary>
          <dl className="mb-1 max-w-2xl space-y-2 border-l-2 border-line-strong pl-3 text-[13px] leading-relaxed">
            <div><dt className="inline font-medium text-ink">Your AWS account. </dt><dd className="inline text-ink-mute">You control account access.</dd></div>
            <div><dt className="inline font-medium text-ink">Zenith-managed AWS. </dt><dd className="inline text-ink-mute">When enabled, Zenith operates the workload account. Neither model can be changed here.</dd></div>
          </dl>
        </details>
      </div>
      <button type="button" aria-busy={pending||undefined} aria-disabled={pending||undefined} className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-ctl border px-3 text-[13px] font-medium hover:bg-inset focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${text.handoff && handoff ? "border-transparent text-ink-mute hover:text-ink": "border-control-line bg-bg2 text-ink"}`}
        onClick={e=>{if(pending) return; focusIfRemoved.current=e.currentTarget===document.activeElement; onCheck();}}>
        <RotateCw size={14} aria-hidden="true"/>{state==="idle" ? "Load ownership review" : pending ? "Refreshing…" : "Refresh ownership review"}
      </button>
    </footer>}
  </section>;
}
