"use client";
/**
 * A deployment in flight.
 *
 * - `RunView` (15 / 15b / 15c): "Deploying revision N", "k / 3", the
 *   environment and the change, Deployment steps beside Live logs, then the
 *   live revision bar with "Cancel deployment".
 * - `CompactRunView` (38 state 2, and the shape 36 state 2 reuses): a rollback
 *   deployment — "● <Env> / <Project>", "Restoring a revision", the bar and
 *   Prepare / Deploy / Verify rows, "Cancel restore".
 *
 * Both re-render from the run hook; the page swaps to the result or stopped
 * layout the moment the stream reports a terminal status.
 */
import Link from "next/link";
import type { Deployment } from "@/lib/domain/types";
import { Callout } from "@/components/ui/callout";
import { PageLayout } from "@/components/flow/page-layout";
import { SimulatedChip } from "@/components/screens/badges";
import { useProjectData } from "@/components/shell/project-context";
import { DeploySteps } from "@/components/deploy/run/deploy-steps";
import { LiveLog } from "@/components/deploy/run/live-log";
import { LiveRevisionBar } from "@/components/deploy/run/live-revision-bar";
import type { RunLogLine } from "@/components/deploy/run/use-deployment-run";
import type { ReleaseFacts } from "@/components/deploy/run/use-release-facts";
import { currentPhaseIndex, deployPhases } from "@/lib/view/deploy-phases";
import { CancelControl, CancelRestoreIcon, useGate } from "./controls";

export interface RunViewProps {
  deployment: Deployment;
  logs: RunLogLine[];
  streamOpen: boolean;
  facts: ReleaseFacts;
  onChanged: () => void;
}

export const SANDBOX_RUN = "The Sandbox provider simulates these steps. No real infrastructure is changed or verified.";

/** A non-terminal record that carries an error: the engine lost track of it, so say so instead of animating. */
function InspectNote({ deployment }: { deployment: Deployment }) {
  if (!deployment.error) return null;
  return (
    <Callout tone="warn" live="alert" title="Review this deployment" className="mb-8">
      <p>{deployment.error}</p>
      {deployment.operationId && (
        <Link className="mt-2 inline-block text-signal-text underline" href={`/platform/operations/${encodeURIComponent(deployment.operationId)}`}>
          Inspect platform operation
        </Link>
      )}
    </Callout>
  );
}

function StreamNote({ open }: { open: boolean }) {
  if (open) return null;
  return (
    <p role="status" className="mt-4 text-[13px] text-ink-mute">
      Live updates are reconnecting. The deployment keeps running and this page keeps refreshing it.
    </p>
  );
}

export function RunView({ deployment, logs, streamOpen, facts, onChanged }: RunViewProps) {
  const cancelGate = useGate("deploy.cancel", "editor", "Cancelling a deployment");
  const phases = deployPhases(deployment);
  const k = currentPhaseIndex(phases);
  const verb = deployment.status === "rolling_back" ? "Rolling back" : "Deploying";
  const title = facts.revisionNumber !== undefined ? `${verb} revision ${facts.revisionNumber}` : `${verb} a new revision`;
  const cancel = (
    <CancelControl
      deploymentId={deployment.id}
      environmentId={deployment.environmentId}
      projectId={facts.projectId}
      gate={cancelGate}
      label="Cancel deployment"
      onDone={onChanged}
    />
  );
  return (
    <PageLayout width="view">
      <header className="mb-10 flex min-w-0 items-start justify-between gap-6 sm:mb-14">
        <div className="min-w-0">
          <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.01em] text-ink sm:text-[32px]">{title}</h1>
          <p className="mt-3 flex min-w-0 flex-wrap items-center gap-x-2 text-[14px] text-ink-mute">
            <span>{facts.envName}</span>
            <span aria-hidden="true" className="text-ink-faint">/</span>
            <span className="min-w-0 [overflow-wrap:anywhere]">{facts.title}</span>
            {facts.envSimulated && <SimulatedChip title={SANDBOX_RUN} />}
          </p>
        </div>
        <span className="mt-2 shrink-0 font-mono text-[13px] tabular-nums text-ink-mute" aria-label={`Step ${k} of 3`}>
          {k} / 3
        </span>
      </header>
      <InspectNote deployment={deployment} />
      <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[390px_minmax(0,1fr)] lg:gap-[62px]">
        <DeploySteps deployment={deployment} variant="live" />
        <div className="min-w-0">
          <LiveLog
            steps={deployment.steps}
            logs={logs}
            startedAt={deployment.startedAt ?? deployment.createdAt}
            endedAt={deployment.endedAt}
            live
            streamOpen={streamOpen}
            revisionNumber={facts.revisionNumber}
          />
          <StreamNote open={streamOpen} />
        </div>
      </div>
      <LiveRevisionBar className="mt-14" liveRevisionNumber={facts.liveNumber} address={facts.address} action={deployment.error ? undefined : cancel} />
    </PageLayout>
  );
}

export function CompactRunView({ deployment, streamOpen, facts, onChanged }: RunViewProps) {
  const { project } = useProjectData();
  const cancelGate = useGate("deploy.cancel", "editor", "Cancelling a restore");
  return (
    <PageLayout width="narrow">
      <div className="mx-auto max-w-[676px] sm:pt-14">
        <p className="flex flex-wrap items-center gap-x-2 text-[14px] font-medium text-signal-text">
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-signal" />
          <span>{facts.envName}</span>
          <span aria-hidden="true">/</span>
          <span>{project.name}</span>
        </p>
        <h1 className="mt-4 text-[24px] font-semibold leading-tight tracking-[-0.01em] text-ink sm:text-[32px]">Restoring a revision</h1>
        <p className="mt-3 flex flex-wrap items-center gap-2 text-[15px] leading-6 text-ink-mute">
          The live version keeps serving traffic until all health checks pass.
          {facts.envSimulated && <SimulatedChip title={SANDBOX_RUN} />}
        </p>
        <InspectNote deployment={deployment} />
        <DeploySteps
          className="mt-8"
          deployment={deployment}
          variant="compact"
          rollback
          subtitles={facts.revisionNumber !== undefined ? { build: `Revision ${facts.revisionNumber}` } : undefined}
        />
        <StreamNote open={streamOpen} />
        <div className="mt-4 border-t border-line pt-4">
          <CancelControl
            deploymentId={deployment.id}
            environmentId={deployment.environmentId}
            projectId={facts.projectId}
            gate={cancelGate}
            label="Cancel restore"
            variant="quiet"
            icon={CancelRestoreIcon}
            className="w-full sm:w-auto sm:px-7"
            onDone={onChanged}
          />
        </div>
      </div>
    </PageLayout>
  );
}
