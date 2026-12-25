"use client";
/** Details show only the exact scoped log line and the loaded hands-on context. */
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Callout } from "@/components/ui/callout";
import { Drawer } from "@/components/ui/drawer";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { Skeleton } from "@/components/ui/skeleton";
import { cx } from "@/lib/format";
import { AWS_LABEL, FIXTURE_LABEL, type DashboardLog, type DashboardLogsResponse } from "@/lib/view/dashboard-observability";
import { levelLabel, utcTime } from "@/lib/view/project-views-logs";
import { LEVEL_INK, ServiceLabel, type LogService } from "./log-parts";

export interface LogEntryDrawerProps {
  open: boolean;
  entry: DashboardLog | null;
  loading: boolean;
  note: string;
  lines: DashboardLog[];
  services: Map<string, LogService>;
  source: DashboardLogsResponse["source"];
  /** the revision that wrote it, in words */
  revision: string | undefined;
  deploymentHref: string | undefined;
  onOpen: (id: string) => void;
  onClose: () => void;
}

export function LogEntryDrawer({ open, entry, loading, note, lines, services, source, revision, deploymentHref, onOpen, onClose }: LogEntryDrawerProps) {
  const i = entry ? lines.findIndex((line) => line.id === entry.id) : -1;
  const around = i < 0 ? [] : lines.slice(Math.max(0, i - 3), i + 4);
  return (
    <Drawer
      open={open}
      onClose={onClose}
      title="Log entry"
      description={entry ? (source === "aws" ? AWS_LABEL : FIXTURE_LABEL) + " · " + utcTime(entry.ts) + " UTC" : undefined}
      footer={deploymentHref ? (
        <Link href={deploymentHref} className="inline-flex items-center gap-2 text-[14px] font-semibold text-signal-text hover:underline">
          View deployment <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      ) : undefined}
    >
      {!entry && (loading ? <Skeleton height={60} /> : <Callout tone="info">{note}</Callout>)}
      {entry && <>
        <KeyValueList divided aria-label="Entry details">
          <KeyValueRow label="Time" value={entry.ts.slice(0, 10) + " " + utcTime(entry.ts) + " UTC"} mono />
          <KeyValueRow label="Level" value={levelLabel(entry.level)} />
          <KeyValueRow label="Service" value={<ServiceLabel service={services.get(entry.serviceId)} fallback={entry.serviceId} />} />
          <KeyValueRow label="Revision" value={revision ?? "Unknown"} />
          {entry.task && <KeyValueRow label="Task" value={entry.task} mono />}
        </KeyValueList>
        <h3 className="mt-6 mb-2 text-[13px] font-semibold text-ink">Message</h3>
        <p className="rounded-ctl bg-inset px-3 py-2.5 font-mono text-[13px] break-words whitespace-pre-wrap text-ink">{entry.message}</p>
        {around.length > 1 && <>
          <h3 className="mt-6 mb-2 text-[13px] font-semibold text-ink">Lines around it</h3>
          <ol className="divide-y divide-line rounded-ctl border border-line" aria-label="Lines around this entry">
            {around.map((line) => (
              <li key={line.id}>
                <button type="button" disabled={line.id === entry.id} aria-current={line.id === entry.id || undefined}
                  onClick={() => onOpen(line.id)}
                  className={cx("grid w-full grid-cols-[64px_44px_minmax(0,1fr)] gap-x-2 px-3 py-2 text-left text-[12.5px]",
                    line.id === entry.id ? "bg-signal-dim" : "hover:bg-inset")}>
                  <span className="font-mono text-ink-mute">{utcTime(line.ts)}</span>
                  <span className={cx("font-mono font-medium", LEVEL_INK[line.level])}>{levelLabel(line.level)}</span>
                  <span className="min-w-0 truncate">{line.message}</span>
                </button>
              </li>
            ))}
          </ol>
        </>}
      </>}
    </Drawer>
  );
}
