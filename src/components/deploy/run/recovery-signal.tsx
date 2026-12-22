"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, Check, ChevronDown, Circle, GitCommitHorizontal, Minus, Radio, SquareTerminal, X } from "lucide-react";
import type { DeployPhase } from "@/lib/view/deploy-phases";
import { cx } from "@/lib/format";
import { useNow } from "@/components/platform/clock";
import { manifestScopeLabel } from "@/lib/view/service-config-comparison";

const phaseStyle = {
  done: { Icon: Check, circle: "border-ok/30 bg-ok-dim text-ok", line: "bg-ok/35", text: "Complete" },
  failed: { Icon: X, circle: "border-err/40 bg-err-dim text-err", line: "bg-line", text: "Failed" },
  active: { Icon: Radio, circle: "border-signal/40 bg-signal-dim text-signal-text", line: "bg-line", text: "In progress" },
  skipped: { Icon: Minus, circle: "border-line bg-bg2 text-ink-faint", line: "bg-line", text: "Skipped" },
  pending: { Icon: Circle, circle: "border-line bg-bg2 text-ink-faint", line: "bg-line", text: "Waiting" },
  unknown: { Icon: Minus, circle: "border-dashed border-line-strong bg-bg2 text-ink-faint", line: "bg-line", text: "No record" },
} as const;

/** Report actual recorded phases. A missing step is not a successful check. */
// A terminal run can still have pending/in-flight records. They are not successful or failed checks.
function recordedPhase(p: DeployPhase) {
  const states=p.steps.map(s=>s.status);
  if(!states.length) return phaseStyle.unknown;
  if(states.some(s=>s==="failed")) return phaseStyle.failed;
  if(states.every(s=>s==="skipped")) return phaseStyle.skipped;
  if(states.every(s=>s==="done"||s==="skipped")&&states.some(s=>s==="done")) return phaseStyle.done;
  if(states.every(s=>s==="pending")) return {...phaseStyle.pending,text:"Not started"};
  return {...phaseStyle.unknown,text:"No completion recorded"};
}
export function RecoveryTrack({ phases, recordedOnly=false }: { phases: readonly DeployPhase[]; recordedOnly?:boolean }) {
  return <ol aria-label="Deployment stages" className="flex w-full min-w-0">
    {phases.map((p, i) => {
      const style = recordedOnly ? recordedPhase(p) : p.steps.length ? phaseStyle[p.state] : phaseStyle.unknown;
      return <li key={p.key} className="min-w-0 flex-1 last:flex-none">
        <div aria-hidden="true" className="flex items-center">
          <span className={cx("grid size-8 shrink-0 place-items-center rounded-full border", style.circle)}><style.Icon size={15} strokeWidth={2} /></span>
          {i < phases.length - 1 && <span className={cx("mx-1.5 h-px flex-1",style.line)} />}
        </div>
        <span className="mt-2 block text-[13px] font-semibold leading-4 text-ink">{p.label}</span>
        <span className="mt-1 block text-[12px] leading-4 text-ink-mute">{style.text}</span>
      </li>;
    })}
  </ol>;
}

const focus = "rounded-ctl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
export function RecoveryDisclosure({ children, label }: { children: ReactNode; label: string }) {
  return <details className="group min-w-0">
    <summary className={cx(focus, "flex w-fit cursor-pointer list-none items-center gap-1.5 px-1 py-1 text-[13px] font-medium text-ink-mute hover:text-ink [&::-webkit-details-marker]:hidden")}>
      <ChevronDown aria-hidden="true" size={13} className="transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" /> {label}
    </summary>
    <div className="mt-2.5 min-w-0 break-words text-[13px] leading-5 text-ink-mute">{children}</div>
  </details>;
}
export interface RecoveryAttemptEvidence {
  at?: string;
  timeKind: "attempt" | "verification";
  timeSource?: "step-ended" | "attempt-ended" | "attempt-started" | "attempt-created";
  stage?: "build" | "deploy" | "verify";
  httpStatus?: number;
  checkKind?: "readiness"|"health"|"verification"|"liveness"|"http";
  recordedState: "none" | "loading" | "unavailable" | "known";
}
export interface RecoverySignalProps {
  attemptEvidence?: RecoveryAttemptEvidence;
  /** The stopped view presents the exact journal once in its adjacent evidence navigation. */
  separateEvidenceNav?: boolean;
  recordedAddress?: {host:string;state:"configured"|"reported"|"rehearsal"};
  phases: readonly DeployPhase[];
  status: "failed" | "cancelled" | "rolled_back";
  revision?: number;
  recorded?: number | null; // undefined: unable to resolve, null: no recorded revision
  environment: string;
  journal: string;
  message?: string;
  recordedHref?: string;
  secondary?: ReactNode;
  error?: string;
  compact?: boolean;
  rehearsal?: boolean;
  production?: boolean;
}
export function RecoverySignal(props:RecoverySignalProps) {
  if (props.attemptEvidence) return <RecordedAttempt {...props} evidence={props.attemptEvidence}/>;
  return <LegacyRecoverySignal {...props}/>;
}
function LegacyRecoverySignal({phases,status,revision,recorded,environment,journal,message,recordedHref,secondary,error,compact=false,rehearsal=false,production=false}: RecoverySignalProps) {
  const failed = phases.find(p => p.steps.length > 0 && p.state === "failed");
  const title = status === "cancelled" ? "Deploy cancelled" : status === "rolled_back" ? "Rollback recorded" :
    failed ? ({ build: "Build failed", deploy: "Deploy failed", verify: "Verification failed" } as const)[failed.key] : "Deploy stopped";
  const http = error?.match(/\bHTTP(?:\/\d(?:\.\d)?)?\s+([45]\d{2})\b/i)?.[1];
  const recordedLabel = recorded == null ? (recorded === null ? "None recorded" : "Unknown") : "Revision " + recorded;
  return <section aria-label="Release status" className="overflow-hidden rounded-panel border border-line bg-bg2">
    <div className={cx("grid gap-6 p-5 sm:p-6", !compact && "lg:grid-cols-[minmax(0,1fr)_minmax(230px,0.9fr)_minmax(180px,0.66fr)] lg:items-center lg:gap-10 lg:px-8 lg:py-7")}>
      <div className="min-w-0">
        <p className="mb-2 flex min-w-0 flex-wrap items-center gap-2 text-[12px] font-medium text-ink-mute">
          <GitCommitHorizontal size={15} strokeWidth={1.7} aria-hidden="true" />
          {revision === undefined ? "Revision unknown" : "Revision " + revision}
          <span className="size-0.5 rounded-full bg-ink-faint" aria-hidden="true" />
          <span className="break-words">{environment}</span>
          {production && <span className="rounded-full border border-warn/35 px-2 py-0.5 text-[11px] text-warn">Production</span>}
        </p>
        <h2 className="text-[25px] font-semibold leading-tight tracking-[-0.035em] text-ink">{title}</h2>
        {message && <p className="mt-2 line-clamp-2 break-words text-[13px] leading-5 text-ink-mute">{message}</p>}
      </div>
      <RecoveryTrack phases={phases} />
      <div className={cx("min-w-0", compact ? "border-t border-line pt-4" : "lg:border-l lg:border-line lg:pl-6")}>
        <p className="mb-1 text-[12px] font-medium text-ink-mute">Environment record</p>
        {recordedHref && recorded != null ? <Link href={recordedHref} aria-label={`View recorded Revision ${recorded}`} className={cx(focus,"inline-flex items-center gap-1.5 text-[17px] font-semibold tracking-tight text-ink hover:underline")}>{recordedLabel}<ArrowUpRight size={14} aria-hidden="true" /></Link>
          : <p className="text-[17px] font-semibold tracking-tight text-ink">{recordedLabel}</p>}
        <p className="mt-1 flex items-center gap-1.5 text-[12px] text-ink-mute"><span className="size-1.5 rounded-full border border-ink-faint" aria-hidden="true" />{rehearsal ? "Simulated · not published" : "HTTPS unverified"}</p>
      </div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-line px-5 py-3 sm:px-6">
      <Link href={journal} className={cx(focus,"inline-flex min-h-8 items-center gap-2 text-[13px] font-semibold text-signal-text hover:underline")}>
        <SquareTerminal size={15} aria-hidden="true" /> View run log
      </Link>
      {secondary}
    </div>
    {error && <div className="border-t border-line px-5 py-2 sm:px-6"><RecoveryDisclosure label={http ? `Error details · HTTP ${http}` : "Error details"}><pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words pb-1 font-mono text-[12px]">{error}</pre></RecoveryDisclosure></div>}
  </section>;
}


const utcClock=new Intl.DateTimeFormat("en-GB",{year:"numeric",month:"short",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23",timeZone:"UTC"});
function AttemptTime({evidence}:{evidence:RecoveryAttemptEvidence}) {
  const now=useNow();
  const iso=evidence.at, t=iso && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(iso) ? Date.parse(iso) : NaN;
  const label=evidence.timeKind==="verification" ? "Verification" : "Attempt";
  if(!Number.isFinite(t) || !iso || t>now) return <span className="text-xs text-ink-mute">{label} time not recorded</span>;
  const seconds=Math.floor((now-t)/1000);
  const relative=seconds<60 ? "just now" : seconds<3600 ? `${Math.floor(seconds/60)}m ago` : seconds<86400 ? `${Math.floor(seconds/3600)}h ago` : `${Math.floor(seconds/86400)}d ago`;
  const kind=evidence.timeKind==="verification" ? "Verification recorded" : evidence.timeSource==="attempt-started" ? "Attempt started" : evidence.timeSource==="attempt-created" ? "Attempt requested" : evidence.timeSource==="attempt-ended" ? "Attempt ended" : "Attempt recorded";
  return <details className="group min-w-0">
    <summary className={cx(focus,"flex min-h-7 w-fit cursor-pointer list-none items-center gap-1 text-xs text-ink-mute hover:text-ink [&::-webkit-details-marker]:hidden")}>
      {label} <span suppressHydrationWarning>{relative}</span><ChevronDown size={12} aria-hidden="true" className="transition-transform group-open:rotate-180 motion-reduce:transition-none"/>
    </summary>
    <p className="mt-0.5 text-xs leading-relaxed text-ink-mute">{kind}: <time dateTime={iso}>{utcClock.format(t)} UTC</time></p>
  </details>;
}
function rev(n?:number|null) {return typeof n==="number" && Number.isSafeInteger(n) && n>0 ? n : null;}
function localHref(href?:string) {
  return href?.startsWith("/") && !href.startsWith("//") && !href.includes("\\") && ![...href].some(c=>c.charCodeAt(0)<32) ? href : undefined;
}
function hostLabel(raw?:string) {
  if(!raw || raw.length>255 || /[\s\\/@?#%]/.test(raw))return undefined;
  try {const host=new URL("https://"+raw).host;return host===raw.toLowerCase() ? host : undefined;}catch{return undefined;}
}
function RecordedAttempt({phases,status,revision,recorded,environment,journal,recordedHref,recordedAddress,secondary,compact,rehearsal,production,evidence,separateEvidenceNav}:RecoverySignalProps&{evidence:RecoveryAttemptEvidence}) {
  const attempted=rev(revision), historic=evidence.recordedState==="known" ? rev(recorded) : null;
  const failed=status==="failed" ? phases.find(p=>p.key===evidence.stage && p.steps.some(s=>s.status==="failed")) : undefined;
  const title=status==="cancelled" ? "Deploy cancelled" : status==="rolled_back" ? "Rollback recorded" :
    failed ? ({build:"Build failed",deploy:"Deploy failed",verify:"Verification failed"} as const)[failed.key] : "Deployment failed";
  const code=failed?.key==="verify" && typeof evidence.httpStatus==="number" && Number.isInteger(evidence.httpStatus) && evidence.httpStatus>=400 && evidence.httpStatus<=599 ? evidence.httpStatus : null;
  const checkLabels={readiness:"Readiness check returned",health:"Health check returned",verification:"Verification check returned",liveness:"Liveness check returned",http:"HTTP check returned"};
  const checkLabel=separateEvidenceNav && evidence.checkKind && Object.hasOwn(checkLabels,evidence.checkKind) ? checkLabels[evidence.checkKind] : "Recorded check:";
  const recordLabel=historic ? "Revision "+historic : evidence.recordedState==="none" ? "No release recorded" :
    evidence.recordedState==="loading" ? "Reading recorded release…" : "Recorded release unavailable";
  const log=localHref(journal), target=historic ? localHref(recordedHref) : undefined;
  const host=historic && recordedAddress && ["configured","reported","rehearsal"].includes(recordedAddress.state) ? hostLabel(recordedAddress.host):undefined;
  const serving=host && recordedAddress?.state==="rehearsal" ? "Simulated address · not published" :
    historic ? `${host ? (recordedAddress?.state==="reported" ? "Reported address · " : "Configured route · ") : ""}HTTPS serving for Revision ${historic} is not verified here.` :
    attempted && !rehearsal ? `HTTPS serving for attempted Revision ${attempted} is not verified here.` : "HTTPS serving identity not verified here.";
  return <section aria-label="Release status" className="rounded-panel border border-line bg-bg2">
    <div className={cx("grid min-w-0 gap-6 p-5 sm:p-6",!compact && "lg:grid-cols-[minmax(0,1fr)_minmax(230px,0.95fr)_minmax(180px,0.66fr)] lg:items-center lg:gap-10 lg:px-8 lg:py-7")}>
      <div className="min-w-0">
        <p className="mb-1 flex flex-wrap items-center gap-2 text-xs font-medium text-ink-mute">
          <GitCommitHorizontal size={15} strokeWidth={1.7} aria-hidden="true"/>{attempted ? "Revision "+attempted : "Attempt revision unknown"}
          <span aria-hidden="true" className="size-0.5 rounded-full bg-ink-faint"/>{manifestScopeLabel(environment,"Selected environment")}
          {production && <span className="rounded-full border border-warn/35 px-2 py-0.5 text-[11px] text-warn">Production</span>}
          {rehearsal && <span className="text-xs text-ink-mute">Rehearsal · not published</span>}
        </p>
        <h2 className="text-[25px] font-semibold leading-tight tracking-[-.035em] text-ink">{title}</h2>
        {code && <p className="mt-1.5 text-[13px] leading-snug text-ink-mute">{checkLabel} <strong className="font-semibold text-err">HTTP {code}</strong></p>}
        <div className="mt-1"><AttemptTime evidence={evidence}/></div>
      </div>
      <RecoveryTrack phases={phases} recordedOnly/>
      <div className={cx("min-w-0",compact?"border-t border-line pt-4":"lg:border-l lg:border-line lg:pl-6")}>
        <p className="mb-1 text-xs text-ink-mute">Environment record</p>
        {target ? <Link href={target} aria-label={`View recorded Revision ${historic}`} className={cx(focus,"inline-flex min-h-7 items-center gap-1.5 text-[17px] font-semibold leading-snug text-ink underline-offset-4 hover:underline")}>{recordLabel}<ArrowUpRight size={14} aria-hidden="true"/></Link> :
          <p className="text-[17px] font-semibold leading-snug tracking-tight text-ink">{recordLabel}</p>}
        {host && <p className="mt-1 break-all font-mono text-[12px] text-ink">{host}</p>}
        <p className="mt-1 max-w-[34ch] text-xs leading-relaxed text-ink-mute">{serving}</p>
      </div>
    </div>
    {!separateEvidenceNav && <footer className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line px-5 py-2 sm:px-6">
      {log ? <Link href={log} aria-label={`View run log for ${status==="cancelled" ? "cancelled" : status==="failed" ? "failed" : "recorded"} attempt${attempted ? ", Revision "+attempted:""}`} className={cx(focus,"inline-flex min-h-10 items-center gap-2 text-[13px] font-semibold text-signal-text underline-offset-4 hover:underline")}>
        <SquareTerminal size={15} aria-hidden="true"/> View run log
      </Link> : <p className="text-[13px] text-ink-mute">Run log link unavailable</p>}
      {secondary}
    </footer>}
  </section>;
}
