"use client";
import { ChevronRight, Eye, Settings } from "lucide-react";
import { useMemo } from "react";
import type { DeploymentStep } from "@/lib/domain/types";
import type { RunLogLine } from "@/lib/view/deploys-narrate";
import { STEP_LABEL, type ReleaseNode, type ReleaseNodeState } from "@/lib/view/deploys-inspect";
import { money } from "@/lib/view/cost";
import { ServiceMark } from "@/components/marks";
import { StatusBadge, type StatusBadgeTone } from "@/components/ui/status-badge";

const STATES: Record<ReleaseNodeState, [string, StatusBadgeTone]> = {
  ready: ["Ready", "ok"],
  failed: ["Failed", "err"],
  running: ["Deploying", "running"],
  waiting: ["Waiting", "idle"],
  unrecorded: ["No steps", "idle"],
};

function TraceSteps({ steps, logs }: { steps: DeploymentStep[]; logs: Map<string, RunLogLine[]> }) {
  if (!steps.length) return <p className="py-3 text-[13px] text-ink-mute">No steps were recorded for this target.</p>;
  return (
    <ol className="divide-y divide-line">
      {steps.map(s => {
        const ownLogs = logs.get(s.id);
        return (
          <li key={s.id} className="py-3">
            <div className="flex items-start justify-between gap-3 text-[13px]">
              <span className="min-w-0 break-words font-medium text-ink">{s.title}</span>
              <span className={s.status === "failed" ? "shrink-0 text-err" : "shrink-0 text-ink-mute"}>{STEP_LABEL[s.status]}</span>
            </div>
            {s.error && <p className="mt-2 whitespace-pre-wrap break-words font-mono text-xs text-err">{s.error}</p>}
            {ownLogs?.length ? (
              <ol aria-label={`Recorded log lines for ${s.title}`} className="mt-2 max-h-44 list-none space-y-1 overflow-auto rounded-ctl bg-bg2 p-2 font-mono text-xs leading-5 text-ink-mute" tabIndex={0}>
                {ownLogs.map(line => <li key={line.seq} className="whitespace-pre-wrap break-words"><span className="sr-only">{line.stream}: </span>{line.line}</li>)}
              </ol>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

interface ReleaseTraceProps {
  nodes: ReleaseNode[];
  sharedSteps: DeploymentStep[];
  logs: readonly RunLogLine[];
  changeCount?: number;
  perNodeUsd?: Record<string, number>;
  pricingLabel?: string;
  provider?: string;
  region?: string;
  snapshotsLoading: boolean;
  snapshotsUnavailable: boolean;
}

export function ReleaseTrace({ nodes, sharedSteps, logs, changeCount, perNodeUsd, pricingLabel, provider, region, snapshotsLoading, snapshotsUnavailable }: ReleaseTraceProps) {
  const byStep = useMemo(() => {
    const map = new Map<string, RunLogLine[]>();
    for (const line of logs) {
      const group = map.get(line.stepId);
      if (group) group.push(line);
      else map.set(line.stepId, [line]);
    }
    return map;
  }, [logs]);

  return (
    <section aria-labelledby="release-services">
      <header className="flex min-h-11 items-center justify-between gap-3 border-b border-line">
        <h2 id="release-services" className="text-[17px] font-semibold text-ink">Services</h2>
        {changeCount !== undefined && <p className="text-[13px] text-ink-mute">{changeCount} {changeCount === 1 ? "change" : "changes"}</p>}
      </header>
      {snapshotsLoading && <p role="status" className="py-3 text-[13px] text-ink-mute">Loading the deployed definition…</p>}
      {snapshotsUnavailable && <p role="status" className="py-3 text-[13px] text-ink-mute">The revision definition is unavailable. Only recorded targets and steps are shown.</p>}
      {nodes.length ? (
        <ul className="divide-y divide-line">
          {nodes.map(node => {
            const [label, tone] = STATES[node.state];
            const estimate = perNodeUsd && Object.hasOwn(perNodeUsd, node.id) ? perNodeUsd[node.id] : undefined;
            return (
              <li key={node.id}>
                <details className="group">
                  <summary className="-mx-1 grid min-h-[69px] cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 rounded-ctl px-1 py-2 outline-offset-2 hover:bg-inset focus-visible:outline-2 focus-visible:outline-signal sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] sm:gap-x-4 [&::-webkit-details-marker]:hidden">
                    <span className="flex min-w-0 items-center gap-3">
                      <ServiceMark kind={node.mark} size={23} className="shrink-0" />
                      <span className="min-w-0">
                        <span className="block break-words text-[14px] font-semibold leading-5 text-ink">{node.name}</span>
                        <span className="block break-words text-[12.5px] leading-5 text-ink-mute">{node.subtitle}</span>
                      </span>
                    </span>
                    <span className="col-start-1 row-start-2 pl-[35px] font-mono text-[12px] text-ink-mute tabular-nums sm:col-auto sm:row-auto sm:pl-0">
                      {estimate === undefined ? <span className="hidden text-ink-faint sm:inline" title="No per-service estimate">—</span> : <span title={pricingLabel || "Estimated for this revision"}>{money(estimate, { perMonth: true })}</span>}
                    </span>
                    <StatusBadge className="col-start-2 row-start-1 sm:col-auto sm:row-auto" tone={tone} variant="pill">{label}</StatusBadge>
                    <ChevronRight aria-hidden="true" className="col-start-3 row-start-1 h-4 w-4 shrink-0 text-ink-mute group-open:rotate-90 motion-safe:transition-transform sm:col-auto sm:row-auto" />
                  </summary>
                  <div className="mb-3 min-w-0 rounded-ctl bg-inset px-3 sm:ml-9 sm:px-4">
                    <TraceSteps steps={node.steps} logs={byStep} />
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      ) : !snapshotsLoading ? <p className="border-b border-line py-5 text-sm text-ink-mute">No service or resource steps were recorded.</p> : null}
      {sharedSteps.length > 0 && (
        <details className="group border-t border-line">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-ctl px-1 text-[13px] font-semibold text-ink outline-offset-2 hover:bg-inset focus-visible:outline-2 focus-visible:outline-signal [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden="true" className="h-4 w-4 text-ink-mute group-open:rotate-90" />
            Shared deployment steps
          </summary>
          <div className="mb-3 rounded-ctl bg-inset px-3 sm:ml-6"><TraceSteps steps={sharedSteps} logs={byStep} /></div>
        </details>
      )}
      <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 text-[12.5px] text-ink-mute">
        <span className="inline-flex items-center gap-2"><Settings aria-hidden="true" size={14} />{[provider, region].filter(Boolean).join(" / ") || "Hosting not recorded"}</span>
        <span className="inline-flex items-center gap-1.5"><Eye aria-hidden="true" size={13} />Recorded steps, not live health</span>
      </footer>
    </section>
  );
}
