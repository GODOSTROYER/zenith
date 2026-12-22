"use client";

import Link from "next/link";
import { ArrowUpRight, ChevronDown, GitCommitHorizontal, SquareTerminal } from "lucide-react";
import { RecoveryTrack } from "@/components/deploy/run/recovery-signal";
import { useNow } from "@/components/platform/clock";
import type { Deployment } from "@/lib/domain/types";
import { cx } from "@/lib/format";
import type { DeployPhase } from "@/lib/view/deploy-phases";
import { attemptNavigationId } from "@/lib/view/attempt-navigation-id";
import { deploymentAttemptDetail } from "@/lib/view/deployment-attempt-detail";
import { overviewAttemptEvidence } from "@/lib/view/overview-attempt-evidence";
import type { RecordedDeploymentTarget } from "@/lib/view/recorded-deployment-target";
import { manifestScopeLabel } from "@/lib/view/service-config-comparison";

const focus = "rounded-ctl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const stageName = {build:"Build", deploy:"Deploy", verify:"Verify"} as const;
const checkLabel = {readiness:"Readiness check",health:"Health check",verification:"Verification check",liveness:"Liveness check",http:"HTTP check"} as const;
const stageFailure = {build:"Build failed", deploy:"Deploy failed", verify:"Verification failed"} as const;
const dateFormat = new Intl.DateTimeFormat("en-GB", {day:"2-digit",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23",timeZone:"UTC"});
const shortDateFormat = new Intl.DateTimeFormat("en-GB", {day:"2-digit",month:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23",timeZone:"UTC"});
function validRevision(value?:number|null) {
  return typeof value==="number" && Number.isSafeInteger(value) && value>0 ? value : undefined;
}
function formatDuration(ms:number) {
  const seconds=Math.floor(ms/1000);
  if(ms<1000) return "<1s";
  if(seconds<60) return seconds+"s";
  if(seconds<3600) return Math.floor(seconds/60)+"m "+seconds%60+"s";
  return Math.floor(seconds/3600)+"h "+Math.floor(seconds%3600/60)+"m";
}
function AttemptIdentity({details,maskedId,at,timeSource,timeKind}:{
  details:ReturnType<typeof deploymentAttemptDetail>;maskedId?:string;at?:string;timeSource?:string;timeKind:"verification"|"attempt";
}) {
  const id=details.attemptId;
  const shortId=id && id.length>20 ? id.slice(0,6)+"…"+id.slice(-8) : id ?? maskedId;
  const primaryTime=details.startedAt ?? at;
  const timeLabel=details.startedAt?"Started":timeKind==="verification"?"Verification recorded":timeSource==="attempt-created"?"Requested":timeSource==="attempt-ended"?"Ended":"Attempt recorded";
  const secondLabel=timeKind==="verification"?"Verification recorded":timeSource==="attempt-ended"?"Ended":"Last record";
  const duration=details.durationMs===undefined?null:formatDuration(details.durationMs);
  return <details className="group/identity mt-2 min-w-0">
    <summary className={cx(focus,"inline-flex min-h-7 max-w-full cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5 text-ink-mute hover:text-ink [&::-webkit-details-marker]:hidden")}>
      <span>Attempt ID: <span className="break-all font-mono text-ink">{shortId ?? "Unavailable"}</span></span>
      {primaryTime && <span className="inline-flex items-center gap-x-2"><span aria-hidden="true">·</span><time dateTime={primaryTime}>{shortDateFormat.format(Date.parse(primaryTime))} UTC</time></span>}
      {duration && <span className="inline-flex items-center gap-x-2"><span aria-hidden="true">·</span><span>{duration}</span></span>}
      <ChevronDown aria-hidden="true" size={13} className="transition-transform group-open/identity:rotate-180 motion-reduce:transition-none"/>
    </summary>
    <dl className="mt-2 space-y-1.5 border-l border-line pl-3 text-xs leading-relaxed text-ink-mute">
      <div><dt className="inline font-medium">Attempt ID: </dt><dd className="inline break-all font-mono text-ink">{id ?? (maskedId ? "Available in the selected run link" : "Not recorded")}</dd></div>
      <div><dt className="inline font-medium">{timeLabel}: </dt><dd className="inline">{primaryTime?<time dateTime={primaryTime}>{dateFormat.format(Date.parse(primaryTime))} UTC</time>:"Not recorded"}</dd></div>
      {at && at!==primaryTime && <div><dt className="inline font-medium">{secondLabel}: </dt><dd className="inline"><time dateTime={at}>{dateFormat.format(Date.parse(at))} UTC</time></dd></div>}
      {details.change && <div><dt className="inline font-medium">Requested change: </dt><dd className="inline">{details.change}</dd></div>}
      {!duration && <div><dt className="inline font-medium">Duration: </dt><dd className="inline">Not recorded</dd></div>}
    </dl>
  </details>;
}

function TargetCell({title,target,unknown}:{title:string;target:RecordedDeploymentTarget;unknown:string}) {
  return <div className="min-w-0">
    <dt className="text-xs font-medium leading-5 text-ink-mute">{title}</dt>
    <dd className="mt-1 min-w-0">
      {target.state==="recorded"?<>
        <p className="break-words text-[14px] font-semibold leading-5 text-ink">{target.label}</p>
        <p className="mt-0.5 break-words text-xs leading-5 text-ink-mute">{target.provider} · {target.region}</p>
      </>:<p className="text-[13px] leading-5 text-ink-mute">{unknown}</p>}
    </dd>
  </div>;
}
export function AttemptTargetReceipt({requested,current}:{requested:RecordedDeploymentTarget;current:RecordedDeploymentTarget}) {
  return <details className="group/targets border-b border-line">
    <summary className={cx(focus,"flex min-h-11 w-full min-w-0 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-0.5 py-2 text-[13px] font-medium text-ink hover:text-signal-text [&::-webkit-details-marker]:hidden")}>
      <ChevronDown aria-hidden="true" size={14} className="-rotate-90 text-ink-mute transition-transform group-open/targets:rotate-0 motion-reduce:transition-none"/>
      Deployment targets
      <span className="ml-auto min-w-0 break-words text-xs font-normal text-ink-mute group-open/targets:hidden">{requested.state==="recorded"?"Requested: "+requested.label:"Request not recorded"}</span>
    </summary>
    <dl className="mb-4 grid min-w-0 gap-x-6 gap-y-3 pl-5 sm:grid-cols-2">
      <TargetCell title="Requested for this attempt" target={requested} unknown="Target not recorded for this attempt."/>
      <TargetCell title="Configured now" target={current} unknown="Current target unavailable."/>
    </dl>
  </details>;
}

// The summary never links a replacement or a loosely matching retry when the
// receiving route cannot prove which immutable attempt the operator selected.
function attemptHref(raw: string, id: string | undefined, section: "log" | "recovery") {
  if (!id || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return undefined;
  try {
    const url = new URL(raw, "https://zenith.invalid"), parts = url.pathname.split("/");
    if (url.origin !== "https://zenith.invalid" || parts.length !== 5 || parts[1] !== "p" ||
        !parts[2] || parts[3] !== "deploys" || decodeURIComponent(parts[4]) !== id ||
        url.searchParams.get("view") !== "details" || !url.searchParams.get("env") ||
        url.searchParams.get("section") !== section ||
        url.hash !== (section === "recovery" ? "#deployment-recovery" : "#deployment-log")) return undefined;
    return raw;
  } catch { return undefined; }
}

export function SelectedAttemptReceipt({deployment,phases,environment,isProd,revision,recordedRevision,requested,journal,recovery}:{
  deployment:Deployment; phases:readonly DeployPhase[]; environment:string;isProd:boolean;revision?:number;
  recordedRevision?:number|null;requested:RecordedDeploymentTarget;journal:string;recovery:string;
}) {
  const now=useNow(), attempted=validRevision(revision), old=validRevision(recordedRevision);
  const evidence=overviewAttemptEvidence(deployment,old?"known":recordedRevision===null?"none":"unavailable",now);
  const detail=deploymentAttemptDetail(deployment,now);
  const fail=deployment.status==="failed" && evidence.stage && phases.some(p=>p.key===evidence.stage&&p.steps.some(s=>s.status==="failed"))?evidence.stage:undefined;
  const title=deployment.status==="cancelled"?"Deployment cancelled":fail?stageFailure[fail]:"Deployment stopped";
  const code=fail==="verify"?evidence.httpStatus:undefined;
  const navigationId=attemptNavigationId(deployment.id);
  const logHref=attemptHref(journal,navigationId,"log"), recoveryHref=attemptHref(recovery,navigationId,"recovery");
  const rehearsal=requested.state==="recorded" && (requested.provider==="Local sandbox"||requested.provider==="LocalStack");
  return <section aria-label="Selected deployment attempt" className="@container min-w-0 rounded-panel border border-line bg-bg2">
    <header className="px-5 pb-4 pt-5 @min-[640px]:px-6 @min-[640px]:pt-6">
      <p className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-ink-mute">
        <GitCommitHorizontal size={15} strokeWidth={1.7} aria-hidden="true"/>{attempted?"Revision "+attempted:"Revision not recorded"}
        <span aria-hidden="true">·</span>{manifestScopeLabel(environment,"Selected environment")}
        {isProd && <span className="rounded-full border border-warn/35 px-2 py-0.5 text-[11px] text-warn">Production</span>}
        {rehearsal && <span>· Rehearsal target</span>}
      </p>
      <h2 className="text-[26px] font-semibold leading-tight tracking-[-.035em] text-ink">{title}</h2>
      {code!==undefined && <p className="mt-1.5 text-[13px] leading-5 text-ink-mute">{evidence.checkKind?checkLabel[evidence.checkKind]+" returned ":"Recorded check: "}<strong className="font-semibold text-err">HTTP {code}</strong></p>}
      {!fail && <p className="mt-1.5 text-[13px] leading-5 text-ink-mute">{detail.lastStage?"Last recorded stage: "+stageName[detail.lastStage]+". ":""}{detail.interrupted?"No completion was recorded for that stage.":deployment.status==="cancelled"?"No failed stage is attributed to this cancellation.":"No failed stage was recorded."}</p>}
      <AttemptIdentity details={detail} maskedId={!detail.attemptId&&navigationId?"…"+navigationId.slice(-8):undefined} at={evidence.at} timeKind={evidence.timeKind} timeSource={evidence.timeSource}/>
    </header>
    <div className="mx-5 grid min-w-0 gap-4 border-t border-line py-4 @min-[520px]:grid-cols-[minmax(0,1fr)_minmax(150px,.65fr)] @min-[520px]:items-center @min-[520px]:gap-6 @min-[640px]:mx-6">
      <RecoveryTrack phases={phases} recordedOnly/>
      <div className="min-w-0 border-t border-line pt-3 @min-[520px]:border-l @min-[520px]:border-t-0 @min-[520px]:pl-5 @min-[520px]:pt-0">
        <p className="text-xs font-medium text-ink-mute">Environment record now</p>
        <p className="mt-1 text-[16px] font-semibold leading-snug text-ink">{old?"Revision "+old:recordedRevision===null?"No release recorded":"Recorded revision unavailable"}</p>
        <p className="mt-1 text-xs leading-relaxed text-ink-mute">Serving revision not verified.</p>
      </div>
    </div>
    <footer className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line px-5 py-1.5 @min-[640px]:px-6">
      {logHref ? <Link id="deployment-log" href={logHref} className={cx(focus,"inline-flex min-h-10 items-center gap-2 text-[13px] font-semibold text-signal-text underline-offset-4 hover:underline")}><SquareTerminal size={16} aria-hidden="true"/>Open recorded run journal</Link> : <span className="py-2 text-xs text-ink-mute">Recorded run journal unavailable</span>}
      {recoveryHref && <Link href={recoveryHref} className={cx(focus,"inline-flex min-h-10 items-center gap-1.5 text-[13px] font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-current")}>Review recovery<ArrowUpRight size={13} aria-hidden="true"/></Link>}
    </footer>
  </section>;
}
