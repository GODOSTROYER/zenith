import Link from "next/link";
import { useId } from "react";
import { ChevronRight, CircleHelp, LockKeyhole, Plus } from "lucide-react";
import { Chip } from "@/components/ui/chip";
import type { AwsOwnershipModel } from "@/lib/view/aws-ownership";
import { Mark } from "./parts";

const utcDate = new Intl.DateTimeFormat("en", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
const focus = "rounded-ctl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const smallLink = `inline-flex min-h-8 items-center gap-1 text-xs font-medium text-ink underline underline-offset-4 ${focus}`;
const useButton = `inline-flex min-h-8 items-center justify-center border border-line-strong bg-bg1 px-2.5 text-xs font-medium text-ink hover:bg-inset ${focus}`;

function NamedAccounts({model,healthHref,onSelect}:{model:AwsOwnershipModel;healthHref:(id:string)=>string;onSelect:(id:string)=>void}) {
  const labelCounts = new Map<string, number>();
  for (const account of model.accounts) labelCounts.set(account.label, (labelCounts.get(account.label) ?? 0) + 1);
  return <ul aria-label="Saved AWS connections" className="divide-y divide-line border-t border-line">
    {model.accounts.map((account,i)=>{
      const sameName=(labelCounts.get(account.label) ?? 0)>1;
      const distinguish=sameName ? ` (connection ${i+1}${account.maskedId?", "+account.maskedId:""})` : "";
      const context=[sameName ? "Connection "+(i+1) : undefined,account.maskedId,account.region,account.status].filter(Boolean).join(" · ");
      const verified = account.verifiedAt ? new Date(account.verifiedAt) : undefined;
      return <li key={account.id} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-5 py-3 sm:px-6">
        <div className="min-w-0">
          <p className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-sm font-semibold leading-snug text-ink"><span className="[overflow-wrap:anywhere]">{account.label}</span>{account.assigned && <span className="text-xs font-medium text-ink-mute">Assigned target</span>}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-mute [overflow-wrap:anywhere]">{context || "Status not checked"}{verified && Number.isFinite(verified.getTime()) && <> · <time className="whitespace-nowrap" dateTime={verified.toISOString()} title="Verification date (UTC)">{utcDate.format(verified)}<span className="sr-only"> UTC</span></time></>}</p>
          {account.reason && account.reason!==account.status && <p className="mt-0.5 text-xs leading-snug text-ink-mute [overflow-wrap:anywhere]">{account.reason}</p>}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-x-2">
          <Link href={healthHref(account.id)} aria-label={"View "+account.label+" details"+distinguish} className={smallLink}>Details</Link>
          {model.scope==="project" && account.canSelect && !account.assigned && <button type="button" className={useButton} aria-label={"Use account: "+account.label+distinguish} onClick={()=>onSelect(account.id)}>Use account</button>}
        </div>
      </li>;
    })}
  </ul>;
}

/** Present only authorized actions. Merely viewing an account never selects or deploys it. */
export function AwsOwnershipPanel({model,connectHref,healthHref,onSelect,managedReviewHref}:{
  managedReviewHref?:string;
  model:AwsOwnershipModel;connectHref:string;healthHref:(id:string)=>string;onSelect:(id:string)=>void;
}) {
  const groupId = useId();
  const empty = model.accounts.length===0;
  return <section aria-label="AWS hosting options" className="min-w-0 space-y-4">
    {model.legacy && <section aria-label="Existing target" className="rounded-card border border-line px-5 py-3">
      <p className="text-xs font-medium text-ink-mute">Existing target · no new deployments</p>
      <p className="mt-0.5 text-sm font-semibold text-ink [overflow-wrap:anywhere]">{model.legacy.label}</p>
      <p className="text-xs text-ink-mute">{[model.legacy.provider,model.legacy.region].filter(Boolean).join(" · ")}</p>
      {model.legacy.id && <Link className={smallLink} href={healthHref(model.legacy.id)}>View existing target details</Link>}
    </section>}
    <div className="overflow-hidden rounded-panel border border-line-strong bg-bg1">
      <section aria-label="AWS account ownership">
      <section aria-label="Your AWS account">
        <div className="flex min-w-0 items-start gap-3 px-5 pt-5 sm:px-6">
          <span aria-hidden="true" className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center"><Mark kind="aws" size={25}/></span>
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold leading-tight tracking-tight text-ink">Your AWS account</h2>
            <p className="mt-1 text-[13px] leading-snug text-ink-mute">Connecting an account doesn’t deploy or assign it to an environment.</p>
          </div>
        </div>
        <div className="px-5 pb-4 pt-3 sm:px-6">
          {model.canConnect ? <Link href={connectHref} className={`inline-flex min-h-10 items-center gap-2 px-3.5 text-sm font-semibold ${empty?"bg-signal text-on-signal hover:bg-signal-strong":"border border-line-strong bg-bg1 text-ink hover:bg-inset"} ${focus}`}>
            {empty?"Connect your AWS account":"Add another AWS account"}{empty?<ChevronRight size={15} aria-hidden="true"/>:<Plus size={14} aria-hidden="true"/>}
          </Link> : <p className="text-xs leading-relaxed text-ink-mute">{model.connectReason || "Account registration is unavailable."}</p>}
        </div>
        {!empty && <NamedAccounts model={model} healthHref={healthHref} onSelect={onSelect}/>}
      </section>
      {managedReviewHref?<Link href={managedReviewHref} className="flex items-center gap-3 border-t border-line px-5 py-3 text-ink focus-visible:outline-2 sm:px-6"><Mark kind="zenith" size={20}/><span className="flex-1 text-sm font-medium">Zenith-managed AWS</span><span className="text-xs">Review a managed destination</span></Link>:<button type="button" disabled className="flex w-full cursor-not-allowed items-center gap-3 border-t border-line px-5 py-3 text-left text-ink-mute sm:px-6">
        <span aria-hidden="true" className="inline-flex h-6 w-6 shrink-0 items-center justify-center opacity-65 saturate-0"><Mark kind="zenith" size={20}/></span>
        <span className="min-w-0 flex-1 text-sm font-medium">Zenith-managed AWS</span><span className="text-xs">Unavailable in beta</span>
      </button>}
      </section>
      {model.upcoming.length>0 && <section aria-labelledby={groupId+"-title"} className="border-t border-line bg-bg2 px-5 py-3.5 sm:px-6">
        <div className="flex items-center justify-between gap-3"><h3 id={groupId+"-title"} className="text-xs font-medium text-ink-mute">Other providers</h3><span id={groupId+"-availability"}><Chip tone="neutral">Coming soon</Chip></span></div>
        <ul aria-labelledby={groupId+"-title "+groupId+"-availability"} className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-0.5">
          {model.upcoming.map(p=><li key={p.id}><button type="button" disabled className="flex min-h-8 w-full cursor-not-allowed items-center gap-2.5 py-1 text-left text-[13px] text-ink-mute">
            <span aria-hidden="true" className="inline-flex h-5 w-5 shrink-0 items-center justify-center opacity-60 saturate-0"><Mark kind={p.mark} size={17}/></span>{p.title}
          </button></li>)}
        </ul>
      </section>}
      {!!model.infrastructure?.length && <div aria-label="Other hosting options, unavailable in this beta" role="group" className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-bg2 px-5 py-2.5 sm:px-6">
        <h3 className="text-xs font-medium text-ink-mute">Other hosting options</h3>
        <div className="flex flex-wrap items-center gap-x-3">{model.infrastructure.map(runtime=><button key={runtime.id} type="button" disabled className="inline-flex min-h-8 cursor-not-allowed items-center gap-2 text-[13px] text-ink-mute">
          {runtime.id==="kubernetes" && <span aria-hidden="true" className="inline-flex h-4 w-4 shrink-0 items-center justify-center opacity-60 saturate-0"><Mark kind="kubernetes" size={16}/></span>}
          {runtime.title}<span className="sr-only"> · Unavailable in this beta</span>
        </button>)}</div>
      </div>}
    </div>
    {model.local.length>0 && <details className="text-xs text-ink-mute">
      <summary className={`w-fit cursor-pointer py-1 font-medium ${focus}`}>Local rehearsal connections</summary>
      <ul aria-label="Local rehearsals" className="mt-1 grid gap-1">{model.local.map(c=><li key={c.id} className="flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]"><CircleHelp size={12} aria-hidden="true"/>{c.label}</li>)}</ul>
      <p className="mt-1 flex items-center gap-1.5"><LockKeyhole size={12} aria-hidden="true"/>Not AWS accounts or deployment targets.</p>
    </details>}
  </section>;
}
