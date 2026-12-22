"use client";
/**
 * One entry of 08's "Deployment history": status icon, "Revision N", when, and
 * the revision's message. Selected = accent border. On phones the cards sit in
 * a horizontal two-up row, so the message gives way to "Live · 16m ago".
 */
import { CircleCheck, CircleSlash, CircleX, Clock, FileText, Undo2 } from "lucide-react";
import type { Deployment } from "@/lib/domain/types";
import { cx, fmtDate } from "@/lib/format";
import {holdRecordState,holdTitle} from "@/lib/view/held-release-state";
import { cardAgo } from "@/lib/view/deploys-history";
import { isLive, STATUS_LABEL } from "./status";

export function DeploymentStatusIcon({ status, className }: { status: Deployment["status"]; className?: string }) {
  const cls = cx("h-[18px] w-[18px] shrink-0", className);
  switch (status) {
    case "succeeded":
      return <CircleCheck aria-hidden="true" className={cx(cls, "text-ok")} />;
    case "failed":
      return <CircleX aria-hidden="true" className={cx(cls, "text-err")} />;
    case "cancelled":
      return <CircleSlash aria-hidden="true" className={cx(cls, "text-ink-mute")} />;
    case "rolled_back":
      return <Undo2 aria-hidden="true" className={cx(cls, "text-warn")} />;
    case "awaiting_approval":
      return <Clock aria-hidden="true" className={cx(cls, "text-warn")} />;
    default:
      return (
        <svg viewBox="0 0 16 16" fill="none" aria-hidden="true" className={cx(cls, "text-signal-text motion-safe:animate-spin")}>
          <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1.75" />
          <path d="M14.5 8a6.5 6.5 0 0 0-6.5-6.5" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
        </svg>
      );
  }
}

export interface RevisionCardProps {
  deployment: Deployment;
  attemptLabel?:string;
  revisionNumber: number | undefined;
  /** the revision's message; falls back to the deployment's change summary */
  message: string | undefined;
  selected: boolean;
  /** this deployment put the environment's running revision there */
  liveRelease: boolean;
  onSelect: () => void;
}

function Ago({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={fmtDate(iso)} suppressHydrationWarning className="whitespace-nowrap">
      {cardAgo(iso)}
    </time>
  );
}

export function RevisionCard({ deployment: d, attemptLabel, revisionNumber, message, selected, liveRelease, onSelect }: RevisionCardProps) {
  const title = `Revision ${revisionNumber ?? "?"}`;
  const held=d.guidedReviewHeld===true, explicit=d.executionProtocol==="explicit-v1";
  const word = explicit ? "AWS release" : held ? holdTitle[holdRecordState(d)] : liveRelease ? "Recorded" : d.status === "succeeded" ? undefined : STATUS_LABEL[d.status];
  const text = explicit ? undefined : held ? "Local release reservation" : message || d.changeSummary;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      aria-label={`${title}, attempt ${d.id}${word ? `, ${word}` : ""}`}
      data-deployment={d.id}
      className={cx(
        "block w-full min-w-0 rounded-card border bg-bg2 px-4 py-3.5 text-left transition-colors duration-[var(--dur-fast)] lg:px-[18px] lg:py-[18px]",
        selected ? "border-signal bg-inset ring-1 ring-signal" : "border-line hover:border-line-strong hover:bg-inset"
      )}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        {explicit ? <FileText aria-hidden="true" className="h-[18px] w-[18px] shrink-0 text-ink-mute"/> : held ? <Clock aria-hidden="true" className="h-[18px] w-[18px] shrink-0 text-ink-mute"/> : <DeploymentStatusIcon status={d.status} />}
        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink">{title}</span>
        <span className="hidden shrink-0 text-[13px] text-ink-mute lg:inline">
          <Ago iso={explicit ? d.createdAt : d.endedAt ?? d.createdAt} />
        </span>
      </span>
      {attemptLabel && <span className="mt-1 block truncate font-mono text-xs text-ink-mute" title={d.id}>Attempt {attemptLabel}</span>}
      {/* desktop: the message; a status word only when it is not a plain success */}
      {text && <span className="mt-3 hidden break-words text-[14px] leading-5 text-ink-mute lg:block">{text}</span>}
      {word && (
        <span className={cx("mt-2 hidden text-[12.5px] font-medium lg:block", !explicit && d.status === "failed" ? "text-err" : !held && !explicit && isLive(d.status) ? "text-signal-text" : "text-ink-mute")}>
          {word}
        </span>
      )}
      {/* phone: "Live · 16m ago" under the title */}
      <span className="mt-1 block truncate pl-[28px] text-[13px] text-ink-mute lg:hidden">
        {word ? `${word} · ` : ""}
        <Ago iso={explicit ? d.createdAt : d.endedAt ?? d.createdAt} />
      </span>
    </button>
  );
}
