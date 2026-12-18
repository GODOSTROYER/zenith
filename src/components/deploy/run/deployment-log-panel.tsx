"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LogViewer } from "@/components/ui/log-viewer";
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
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl<DeploymentLogView> label="Journal view" value={view} options={VIEWS} onChange={setView} />
        <Button size="sm" variant="ghost" icon={<RefreshCw aria-hidden="true" size={14} />} onClick={refresh}>
          Refresh
        </Button>
      </div>
      <p className="text-[13px] text-ink-mute">
        {"Zenith records deployment activity here. Full provider build output and application logs aren't collected in this view."}
      </p>
      {error ? (
        <p role="status" className="text-[13px] text-ink-mute">
          {error.status === 404 || error.status === 401 || error.status === 403
            ? "This journal is unavailable in the current workspace."
            : "The deployment journal couldn't be loaded. Refresh to try again."}
        </p>
      ) : snapshot ? (
        <>
          <p className="text-[12.5px] text-ink-mute">
            {snapshot.origin === "workflow-journal" ? "Zenith workflow journal" : "Local engine journal. Entries may be simulated."}
            {snapshot.limited && " Only recent history is shown."}
          </p>
          <LogViewer key={view} recordedOutput label={title} lines={snapshot.lines} maxLines={DEPLOYMENT_LOG_LIMIT} emptyMessage={emptyText(snapshot)} />
        </>
      ) : <p role="status" className="text-[13px] text-ink-mute">{loading ? "Loading the deployment journal…" : "No current journal snapshot is available."}</p>}
    </div>
  );
}
