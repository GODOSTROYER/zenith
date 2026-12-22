"use client";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChartLine, History, RotateCcw, SquareTerminal } from "lucide-react";
import { PageLayout, TwoColumn } from "@/components/flow/page-layout";
import type { ReleaseFacts } from "@/components/deploy/run/use-release-facts";
import {canInspectRecovery,focusInspectionDestination} from "@/components/deploy/run/inspection-intent";
import { releaseLinks } from "@/components/deploy/run/release-links";
import { GimbalLink } from "@/components/deploy/run/outcome";
import { SimulatedChip } from "@/components/screens/badges";
import { buildProjectHref } from "@/components/shell/use-project-href";
import { Button } from "@/components/ui/button";
import { DeploymentLogPanel } from "@/components/deploy/run/deployment-log-panel";
import { StatusBadge } from "@/components/ui/status-badge";
import type { Deployment } from "@/lib/domain/types";
import { recordedStop } from "@/lib/view/observed-operations";
import { inspectReleaseNodes, recordedChangeCount } from "@/lib/view/deploys-inspect";
import type { RunLogLine } from "@/lib/view/deploys-narrate";
import { LinkButton } from "../link-button";
import { deploymentBadge } from "../status";
import { completedDeploymentResult, recordedPublicRoute } from "@/lib/view/deployment-result";
import { ReleaseDetailsCard, useReleaseDetails } from "./release-details";
import { ReleaseTrace } from "./release-trace";
import { SANDBOX_RUN } from "./run-view";

export function ReleaseInspection({ deployment: d, facts, logs, onRecovery, focusReview, openLogs,focusSummary }: {
  deployment: Deployment;
  facts: ReleaseFacts;
  logs: RunLogLine[];
  onRecovery: () => void;
  focusReview?: boolean;
  focusSummary?: boolean;
  openLogs?: boolean;
}) {
  const { targetSnapshot, previousSnapshot, estimates, snapshotsLoading, snapshotsUnavailable, approval } = useReleaseDetails(d, facts.environment);
  const { nodes, sharedSteps } = useMemo(
    () => inspectReleaseNodes(d.steps, targetSnapshot?.manifest, previousSnapshot?.manifest),
    [d.steps, targetSnapshot, previousSnapshot]
  );
  const changeCount = useMemo(
    () => recordedChangeCount(targetSnapshot?.manifest, previousSnapshot?.manifest, Boolean(d.previousRevisionId)),
    [targetSnapshot, previousSnapshot, d.previousRevisionId]
  );
  const [logsOpen, setLogsOpen] = useState(openLogs === true);
  const logId = "deployment-log-panel";
  const journalTitle=useRef<HTMLHeadingElement>(null),summaryTitle=useRef<HTMLHeadingElement>(null);
  const review = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (focusReview) focusInspectionDestination(review.current);
    else if(openLogs)focusInspectionDestination(journalTitle.current);
    else if(focusSummary)focusInspectionDestination(summaryTitle.current);
  },[focusReview,openLogs,focusSummary]);
  const number = facts.revisionNumber ?? targetSnapshot?.number;
  const title = number === undefined ? "Deployment details" : `Revision ${number}`;
  const completion = d.status === "succeeded" ? completedDeploymentResult(d, {
    rehearsal: facts.envSimulated === true, revisionNumber: number, environment: facts.environment,
    route: recordedPublicRoute(targetSnapshot?.manifest),
  }) : null;
  const badge = deploymentBadge(d, false);
  const failed = d.status === "failed" || d.status === "cancelled";
  const eligible=canInspectRecovery(d,facts.environment);
  const stop = recordedStop(d, { id: d.id, projectId: facts.projectId, environmentId: facts.environment?.id ?? d.environmentId });
  const failure = facts.outcome.failedStep;
  const failedTarget = nodes.find(node => node.id === failure?.targetId);
  const live = facts.liveNumber !== null ? `${facts.envName} ${facts.outcome.previousStillLive ? "still " : ""}points to revision ${facts.liveNumber}.`
    : facts.environment?.deployedRevisionId ? `${facts.envName} has a current revision; its number is unavailable.`
    : `Zenith has no current revision recorded in ${facts.envName}.`;
  const links = releaseLinks(facts.slug, d.environmentId, d.id, number);
  const href = (view: string, params: Record<string, string> = {}) =>
    buildProjectHref(facts.slug, view, { ...params, env: d.environmentId });
  const audits = new URLSearchParams({ project: facts.slug, env: d.environmentId, category: "deploys" });

  return (
    <PageLayout width="view">
      <div className="mb-4 flex min-w-0 items-center justify-between gap-2 sm:gap-4">
        <LinkButton variant="link" href={href("deploys", { deployment: d.id })} icon={<ArrowLeft aria-hidden="true" size={16} />}>
          Deploys
        </LinkButton>
        <nav aria-label="Release diagnostics" className="flex min-w-0 gap-2 sm:gap-3">
          <Button
            size="lg"
            icon={<SquareTerminal aria-hidden="true" className="h-4 w-4" />}
            aria-controls={logId}
            aria-expanded={logsOpen}
            title={logsOpen ? "Hide recorded run journal" : "Show recorded run journal"}
            className="max-sm:w-11 max-sm:px-0"
            onClick={() => setLogsOpen(open => !open)}
          >
            <span className="sr-only sm:not-sr-only">{logsOpen ? "Hide recorded run journal" : "Show recorded run journal"}</span>
          </Button>
          <LinkButton href={links.metrics} className="!h-11 max-sm:w-11 max-sm:!px-0" title={`Current metrics for ${facts.envName}`} icon={<ChartLine aria-hidden="true" size={16} />}>
            <span className="sr-only sm:not-sr-only">View metrics</span>
          </LinkButton>
          <LinkButton href={`/workspace/audit?${audits}`} className="!h-11 max-sm:w-11 max-sm:!px-0" title={`Deployment audit for ${facts.envName}`} icon={<History aria-hidden="true" size={16} />}>
            <span className="sr-only sm:not-sr-only">Audit trail</span>
          </LinkButton>
        </nav>
      </div>
      <header className="mb-7 min-w-0 sm:mb-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <h1 ref={summaryTitle} id="deployment-summary" tabIndex={-1} className="rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus text-[26px] font-semibold leading-tight text-ink sm:text-[32px]">{title}</h1>
            <StatusBadge tone={badge.tone} variant="pill">{completion?.status ?? badge.label}</StatusBadge>
            {facts.envSimulated && <SimulatedChip title={SANDBOX_RUN} />}
          </div>
          {eligible && <Button ref={review} variant="primary" size="lg" icon={<RotateCcw aria-hidden="true" size={16} />} onClick={onRecovery}>
            {failed ? "Review recovery" : "Review rollback"}
          </Button>}
        </div>
        <p className="mt-2 whitespace-pre-wrap break-words text-[13.5px] leading-6 text-ink-mute">
          {failedTarget ? `${failedTarget.name}: ` : ""}
          {stop ? [stop.summary, stop.stepTitle && `Recorded step: ${stop.stepTitle}.`, stop.reason].filter(Boolean).join(" ") : facts.title}
          {" "}{live} {completion?.website.note}
        </p>
      </header>

      <section id={logId} aria-labelledby="deployment-log" hidden={!logsOpen} className="mb-8">
        <h2 id="deployment-log" ref={journalTitle} tabIndex={-1} className="mb-3 rounded-sm text-lg font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">Recorded run journal</h2>
        {logsOpen && <DeploymentLogPanel key={d.id} deploymentId={d.id} projectId={d.projectId} environmentId={d.environmentId} revisionId={d.revisionId} headingProvided />}
      </section>
      <TwoColumn
        asideLabel="Release details"
        main={<ReleaseTrace {...{ nodes, sharedSteps, logs, changeCount, snapshotsLoading, snapshotsUnavailable }} perNodeUsd={estimates.planned?.perNode} pricingLabel={estimates.planned?.label} provider={facts.providerName} region={facts.region} />}
        aside={<ReleaseDetailsCard deployment={d} facts={facts} snapshot={targetSnapshot} approval={approval} {...estimates} />}
      />
      <footer className="mt-6">
        <GimbalLink href={href("", { panel: "gimbal", ask: failed ? "Why did this deployment stop?" : "What changed in this deployment?", context: `deployment:${d.id}` })}>
          {failed ? "Why did it stop?" : "What changed?"}
        </GimbalLink>
      </footer>
    </PageLayout>
  );
}
