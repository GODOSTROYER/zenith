import Link from "next/link";
import type { Ref } from "react";
import { CircleAlert, RotateCw, Shield } from "lucide-react";
import type { AccountReadFailure } from "@/lib/view/account-read-failure";
import { authPageUrl } from "@/lib/auth/oauth";

export interface WorkspaceAccountRecoveryProps {
  kind: AccountReadFailure; pending: boolean; failedAgain: boolean;
  onReload?: () => void; loginHref?: string; lastSeen?: {at:string;savedAws:number};
  reloadRef?: Ref<HTMLButtonElement>; headingRef?: Ref<HTMLHeadingElement>;
}
const dates = new Intl.DateTimeFormat("en", {year:"numeric",month:"short",day:"numeric",hour:"2-digit",minute:"2-digit",hourCycle:"h23",timeZone:"UTC"});
const control = "inline-flex min-h-10 w-fit shrink-0 items-center gap-1.5 rounded-ctl border border-line-strong bg-bg1 px-3 text-[13px] font-medium text-ink hover:bg-inset focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

function safeLogin(loginHref?:string) {
  if (!loginHref?.startsWith("/login?")) return "/login";
  return authPageUrl("/login",new URLSearchParams(loginHref.slice(7)).get("next"));
}

/** Rendering this recovery state neither verifies nor reconnects a provider. */
export function WorkspaceAccountRecovery({kind,pending,failedAgain,onReload,loginHref,lastSeen,reloadRef,headingRef}:WorkspaceAccountRecoveryProps) {
  const canReload = kind==="transient" && typeof onReload==="function";
  const time = kind==="transient" && lastSeen ? new Date(lastSeen.at) : undefined;
  const canShowLast = time && Number.isFinite(time.getTime()) && lastSeen && Number.isSafeInteger(lastSeen.savedAws) && lastSeen.savedAws>=0;
  const message = kind==="forbidden" ? "Workspace accounts aren’t available here." : kind==="sign-in" ? "Sign in again to view workspace accounts."
    : pending ? "Reading the saved account list." : failedAgain ? "Still couldn’t load workspace cloud accounts." : "Couldn’t load workspace cloud accounts.";
  const note = kind==="forbidden" ? "Ask a workspace admin for access." : kind==="transient" ? "Reloading reads the list without changing your connections." : undefined;
  const Icon = kind==="forbidden" || kind==="sign-in" ? Shield : CircleAlert;
  return <section aria-label="Workspace cloud accounts" className="rounded-panel border border-line bg-bg2 px-5 py-4 sm:px-6">
    <div className="flex min-w-0 max-w-2xl items-start gap-3">
      <span className="mt-0.5 shrink-0 text-warn" aria-hidden="true"><Icon size={19} strokeWidth={1.7}/></span>
      <div className="min-w-0">
        <h2 ref={headingRef} className="text-[17px] font-semibold leading-snug tracking-tight text-ink" tabIndex={-1}>Workspace cloud accounts</h2>
        <p className="mt-1 text-[14px] font-medium leading-snug text-ink">{message}</p>
        {note && <p className="mt-1 text-[13px] leading-relaxed text-ink-mute">{note}</p>}
        {canShowLast && <p className="mt-1 text-xs leading-relaxed text-ink-mute">Last read: {lastSeen.savedAws} saved AWS {lastSeen.savedAws===1 ? "connection":"connections"} · <time dateTime={time.toISOString()}>{dates.format(time)} UTC</time></p>}
        {(canReload || kind==="sign-in") && <div className="mt-3">
          {canReload && <button type="button" ref={reloadRef} className={control} aria-disabled={pending || undefined} aria-busy={pending || undefined}
            onClick={()=>{ if(!pending) onReload(); }}>
            <RotateCw size={14} aria-hidden="true" className={pending ? "motion-safe:animate-spin" : undefined}/>{pending?"Reloading…":"Reload accounts"}
          </button>}
          {kind==="sign-in" && <Link className={control} href={safeLogin(loginHref)}>Sign in</Link>}
        </div>}
      </div>
    </div>
  </section>;
}
