import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, Check, ChevronDown, Circle, GitCommitHorizontal, Minus, Radio, SquareTerminal, X } from "lucide-react";
import type { DeployPhase } from "@/lib/view/deploy-phases";
import { cx } from "@/lib/format";

const phaseStyle = {
  done: { Icon: Check, circle: "border-ok/30 bg-ok-dim text-ok", line: "bg-ok/35", text: "Complete" },
  failed: { Icon: X, circle: "border-err/40 bg-err-dim text-err", line: "bg-line", text: "Failed" },
  active: { Icon: Radio, circle: "border-signal/40 bg-signal-dim text-signal-text", line: "bg-line", text: "In progress" },
  skipped: { Icon: Minus, circle: "border-line bg-bg2 text-ink-faint", line: "bg-line", text: "Skipped" },
  pending: { Icon: Circle, circle: "border-line bg-bg2 text-ink-faint", line: "bg-line", text: "Waiting" },
  unknown: { Icon: Minus, circle: "border-dashed border-line-strong bg-bg2 text-ink-faint", line: "bg-line", text: "No record" },
} as const;

/** Report actual recorded phases. A missing step is not a successful check. */
export function RecoveryTrack({ phases }: { phases: readonly DeployPhase[] }) {
  return <ol aria-label="Deployment stages" className="flex w-full min-w-0">
    {phases.map((p, i) => {
      const style = p.steps.length ? phaseStyle[p.state] : phaseStyle.unknown;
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

const focus = "rounded-ctl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";
export function RecoveryDisclosure({ children, label }: { children: ReactNode; label: string }) {
  return <details className="group min-w-0">
    <summary className={cx(focus, "flex w-fit cursor-pointer list-none items-center gap-1.5 px-1 py-1 text-[13px] font-medium text-ink-mute hover:text-ink [&::-webkit-details-marker]:hidden")}>
      <ChevronDown aria-hidden="true" size={13} className="transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" /> {label}
    </summary>
    <div className="mt-2.5 min-w-0 break-words text-[13px] leading-5 text-ink-mute">{children}</div>
  </details>;
}
export interface RecoverySignalProps {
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
export function RecoverySignal({phases,status,revision,recorded,environment,journal,message,recordedHref,secondary,error,compact=false,rehearsal=false,production=false}: RecoverySignalProps) {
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
