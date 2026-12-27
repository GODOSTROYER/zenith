"use client";

import { useMemo, useState } from "react";
import { ChevronUp, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LogViewer } from "@/components/ui/log-viewer";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useDeploymentLog } from "@/lib/client/project-views-deployment-log";
import { isTerminalStatus } from "@/lib/view/deploys-run";
import type { DeploymentLogSnapshot, DeploymentLogView } from "@/lib/view/deployment-log-journal";

const VIEWS = [
  { value: "deployment", label: "Deployment" },
  { value: "build", label: "Build step" },
] satisfies { value: DeploymentLogView; label: string }[];

function emptyText(snapshot: DeploymentLogSnapshot): string {
  if (snapshot.view === "build") {
    if (snapshot.buildStep === "skipped") return "Zenith recorded that this deployment skipped the build step.";
    if (!snapshot.buildStep) return "No workflow build step is recorded for this deployment.";
    if (snapshot.buildStep === "pending") return "The build step has not started.";
    if (snapshot.buildStep === "running") return "Nothing has been recorded for the running build step yet.";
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
  const { snapshot, lines, note, error, loading, refresh, loadOlder, loadingOlder, olderFailed } = useDeploymentLog(deploymentId, view);
  const title = view === "build" ? "Recorded build step" : "Recorded deployment activity";
  // Several services can build in one deployment; their lines are interleaved.
  const shown = useMemo(() => new Set(lines.flatMap((l) => l.service ?? [])).size > 1
    ? lines.map((l) => l.service ? { ...l, line: `[${l.service}] ${l.line}` } : l) : lines, [lines]);
  const denied = error?.status === 404 || error?.status === 401 || error?.status === 403;
  const moreBefore = !!loadOlder || loadingOlder || olderFailed;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl<DeploymentLogView> label="Journal view" value={view} options={VIEWS} onChange={setView} />
        <Button size="sm" variant="ghost" icon={<RefreshCw aria-hidden="true" size={14} />} onClick={refresh}>
          Refresh
        </Button>
      </div>
      {error && (
        <p role="status" className="text-[13px] text-ink-mute">
          {denied
            ? "This journal is unavailable in the current workspace."
            : `The deployment journal couldn't be ${lines.length ? "updated" : "loaded"}. Refresh to try again.`}
        </p>
      )}
      {snapshot && !denied && (!error || lines.length > 0) ? (
        <>
          <p role="status" className="text-[13px] text-ink-mute">{note}</p>
          <p className="text-[12.5px] text-ink-mute">
            {snapshot.origin === "workflow-journal" ? "Zenith workflow journal." : "Local engine journal. Entries may be simulated."}
            {snapshot.limited && (moreBefore || !snapshot.older) && " Only recent history is shown."}
          </p>
          {moreBefore && (
            <div className="flex flex-wrap items-center gap-3">
              <Button size="sm" variant="quiet" icon={<ChevronUp aria-hidden="true" size={14} />} busy={loadingOlder} onClick={() => loadOlder?.()}>
                Load older lines
              </Button>
              {olderFailed && <span role="status" className="text-[12.5px] text-ink-mute">{"Older lines couldn't be loaded. Try again."}</span>}
            </div>
          )}
          <LogViewer key={view} recordedOutput label={title} lines={shown} maxLines={Math.max(500, shown.length)} emptyMessage={emptyText(snapshot)} />
        </>
      ) : !error && <p role="status" className="text-[13px] text-ink-mute">{loading ? "Loading the deployment journal…" : "No current journal snapshot is available."}</p>}
    </div>
  );
}
