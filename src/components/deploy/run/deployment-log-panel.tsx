"use client";

import { useState } from "react";
import { RefreshCw, SquareTerminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LogViewer } from "@/components/ui/log-viewer";
import { RecoveryDisclosure } from "./recovery-signal";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useJson } from "@/lib/client/api";
import { isTerminalStatus } from "@/lib/view/deploys-run";
import {
  DEPLOYMENT_LOG_LIMIT,
  type DeploymentLogSnapshot,
  type DeploymentLogView,
} from "@/lib/view/deployment-log-journal";

const VIEWS = [
  { value: "deployment", label: "Deployment" },
  { value: "build", label: "Build step" },
] satisfies { value: DeploymentLogView; label: string }[];

function emptyText(snapshot: DeploymentLogSnapshot): string {
  if (snapshot.view === "build") {
    if (snapshot.buildStep === "skipped") return "Zenith recorded that this deployment skipped the build step.";
    if (!snapshot.buildStep) return "No workflow build step is recorded for this deployment.";
    if (snapshot.buildStep === "pending") return "The build step has not started.";
    if (snapshot.buildStep === "running") return "No notes have been recorded for the running build step yet.";
  }
  return snapshot.limited ? "No lines found in the recent journal window."
    : !isTerminalStatus(snapshot.runStatus) ? "No deployment activity has been recorded yet."
    : snapshot.view === "build" ? "No journal lines were recorded for this build step."
    : "No journal lines were recorded for this deployment.";
}

export function DeploymentLogPanel({
  deploymentId,
  initialView = "deployment",
}: {
  deploymentId: string;
  initialView?: DeploymentLogView;
}) {
  const [view, setView] = useState<DeploymentLogView>(initialView);
  const { data, error, loading, refresh } = useJson<DeploymentLogSnapshot>(
    `/api/deployments/${encodeURIComponent(deploymentId)}/logs?view=${view}`,
  );
  const snapshot = data?.deploymentId === deploymentId && data.view === view ? data : undefined;
  const title = view === "build" ? "Recorded build-step notes" : "Recorded deployment activity";
  return (
    <section aria-label="Recorded run journal" className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-panel border border-line bg-bg2 text-ink-mute"><SquareTerminal size={18} aria-hidden="true" /></span>
          <div><h3 className="font-semibold tracking-tight text-ink">Run journal</h3>
            <p className="text-[12px] text-ink-mute">{snapshot?.origin === "engine-journal" ? "Local engine · may be simulated" : snapshot ? "Zenith workflow journal" : "Zenith records"}
              {snapshot && !error && <span> · {snapshot.limited ? "Recent " : ""}{snapshot.lines.length} {snapshot.lines.length === 1 ? "entry" : "entries"}</span>}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <SegmentedControl<DeploymentLogView> label="Journal view" size="sm" appearance="raised" value={view} options={VIEWS} onChange={setView} />
          <Button size="sm" variant="ghost" aria-label="Refresh journal" title="Refresh journal" icon={<RefreshCw aria-hidden="true" size={14} />} onClick={refresh}><span className="sr-only">Refresh journal</span></Button>
        </div>
      </header>
      {error ? (
        <p role="status" className="text-[13px] text-ink-mute">
          {error.status === 404 || error.status === 401 || error.status === 403
            ? "This journal is unavailable in the current workspace."
            : "The deployment journal couldn't be loaded. Refresh to try again."}
        </p>
      ) : snapshot ? (
        <>
          <LogViewer key={view} recordedOutput label={title} lines={snapshot.lines} maxLines={DEPLOYMENT_LOG_LIMIT} emptyMessage={emptyText(snapshot)} />
        </>
      ) : <p role="status" className="text-[13px] text-ink-mute">{loading ? "Loading the deployment journal…" : "No current journal snapshot is available."}</p>}
      <RecoveryDisclosure label="Journal source">
        <p>Full provider build output and application logs aren't collected here.{snapshot?.origin === "engine-journal" && " Entries may be simulated."}{snapshot?.limited && " Only recent history is shown."}</p>
      </RecoveryDisclosure>
    </section>
  );
}
