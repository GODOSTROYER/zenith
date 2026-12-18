"use client";
/**
 * "Deployment activity" — the terminal card of the run page (15 / 15b / 15c, 50 state 3).
 *
 * Header: terminal icon, "Live logs", the Raw toggle, a live dot and the
 * elapsed `mm:ss`. Rows: `mm:ss · phase · message`; the newest line of a
 * running deployment is in the accent with a caret after it. Phones drop the
 * phase column. Friendly narration comes from `narrateDeployment`; the
 * additional recorded lines are one toggle away; this is not provider runtime telemetry.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { SquareTerminal } from "lucide-react";
import type { DeploymentStep } from "@/lib/domain/types";
import { Button } from "@/components/ui/button";
import { StatusDot } from "@/components/ui/status-dot";
import { clock, narrateDeployment, rawLineCount, type RunLogLine } from "@/lib/view/deploys-narrate";
import { cx } from "@/lib/format";

export interface LiveLogProps {
  steps: readonly DeploymentStep[];
  logs: readonly RunLogLine[];
  /** `Deployment.startedAt` (else `createdAt`) */
  startedAt?: string;
  /** `Deployment.endedAt`; the clock stops here once the run is finished */
  endedAt?: string;
  /** the deployment is still running (caret, ticking clock) */
  live: boolean;
  /** the event stream is connected (the dot is green only then) */
  streamOpen?: boolean;
  /** "Received revision N" */
  revisionNumber?: number;
  rollback?: boolean;
  /** a row under the lines: branch · sha, region (50 state 3) */
  footer?: ReactNode;
  /** body height in px on wide screens; phones size to content up to it */
  height?: number;
  className?: string;
}

const at = (iso?: string) => {
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isFinite(t) ? t : undefined;
};

/** Seconds since `start`, re-rendered once a second while `ticking`. */
function useElapsed(start: number | undefined, end: number | undefined, ticking: boolean): number | undefined {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ticking]);
  if (start === undefined) return undefined;
  return Math.max(0, (ticking ? now : (end ?? now)) - start);
}

export function LiveLog({
  steps,
  logs,
  startedAt,
  endedAt,
  live,
  streamOpen = false,
  revisionNumber,
  rollback,
  footer,
  height = 300,
  className,
}: LiveLogProps) {
  const [raw, setRaw] = useState(false);
  const lines = useMemo(
    () => narrateDeployment(steps, logs, { startedAt, revisionNumber, raw, rollback }),
    [steps, logs, startedAt, revisionNumber, raw, rollback]
  );
  const rawCount = rawLineCount(logs);
  const elapsed = useElapsed(at(startedAt), at(endedAt), live);

  // Follow the tail unless the reader scrolled up to read something.
  const body = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    const el = body.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [lines.length]);

  return (
    <section
      aria-label="Deployment activity"
      className={cx("flex min-w-0 flex-col overflow-hidden rounded-card border border-line bg-bg2", className)}
    >
      <header className="flex min-h-14 items-center gap-3 border-b border-line px-5">
        <SquareTerminal aria-hidden="true" className="h-[18px] w-[18px] shrink-0 text-ink-mute" />
        <h2 className="min-w-0 flex-1 truncate text-[15.5px] font-semibold text-ink">Deployment activity</h2>
        {rawCount > 0 && (
          <Button
            size="sm"
            variant="ghost"
            aria-pressed={raw}
            onClick={() => setRaw((r) => !r)}
            title={raw ? "Hide recorded output" : "Show additional recorded output"}
            className={cx("h-7 font-mono text-[12px]", raw && "bg-inset text-ink")}
          >
            Raw
          </Button>
        )}
        <span className="inline-flex shrink-0 items-center gap-2 font-mono text-[12.5px] tabular-nums text-ink-mute">
          <StatusDot
            status={live ? (streamOpen ? "ok" : "warn") : "idle"}
            size={6}
            label={live ? (streamOpen ? "Streaming" : "Reconnecting") : "Finished"}
          />
          {elapsed !== undefined ? clock(elapsed) : "--:--"}
        </span>
      </header>
      <p className="border-b border-line px-5 py-2 text-[12px] text-ink-mute">Zenith activity only. This is not a stream of provider build output or application logs.</p>
      <div
        ref={body}
        onScroll={(e) => {
          const el = e.currentTarget;
          pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
        role="log"
        aria-live={live ? "polite" : "off"}
        aria-relevant="additions"
        tabIndex={0}
        style={{ maxHeight: height }}
        className="flex-1 overflow-y-auto px-5 py-4 font-mono text-[12.5px] leading-[31px] min-h-[180px] focus-visible:outline-2 focus-visible:outline-signal lg:min-h-[300px]"
      >
        {lines.length === 0 ? (
          <p className="text-ink-mute">{live ? "Waiting for the first step…" : "This deployment recorded no log lines."}</p>
        ) : (
          <ol className="min-w-0">
            {lines.map((line, i) => {
              const current = live && i === lines.length - 1;
              return (
                <li key={line.key} className="grid grid-cols-[3.25rem_minmax(0,1fr)] gap-x-4 sm:grid-cols-[3.25rem_4.5rem_minmax(0,1fr)] sm:gap-x-6">
                  <span className="tabular-nums text-ink-mute">{clock(line.offsetMs)}</span>
                  <span className="hidden text-ink-mute sm:block">{line.phase ?? ""}</span>
                  <span
                    className={cx(
                      "min-w-0 break-words [overflow-wrap:anywhere]",
                      current
                        ? "text-signal-text"
                        : line.tone === "err"
                          ? "text-err"
                          : line.stream === "provider"
                            ? "text-ink-mute"
                            : "text-ink"
                    )}
                  >
                    {line.text}
                  </span>
                </li>
              );
            })}
            {live && (
              <li aria-hidden="true" className="grid grid-cols-[3.25rem_minmax(0,1fr)] gap-x-4 sm:grid-cols-[3.25rem_4.5rem_minmax(0,1fr)] sm:gap-x-6">
                <span />
                <span className="hidden sm:block" />
                <span className="inline-flex h-[31px] items-center">
                  <span className="h-3.5 w-2 rounded-[2px] bg-signal motion-safe:animate-pulse" />
                </span>
              </li>
            )}
          </ol>
        )}
      </div>
      {footer && <div className="border-t border-line px-5 py-3 text-[12.5px] text-ink-mute">{footer}</div>}
    </section>
  );
}
