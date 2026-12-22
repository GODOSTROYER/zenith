"use client";
/**
 * 07 Overview — what runs in the selected environment: the primary service's
 * runtime figures (when scoped telemetry is available), every service
 * and resource with its status, instances and estimated monthly cost, the
 * latest deployment and the latest cleared notice.
 *
 * Real: the deployed revision, status (simulated health), replicas, the
 * deployed cost breakdown, alerts, the latest deployment and its phases.
 * Stubs: `metrics.current` / `metrics.series` (the stat strip only).
 */
import Link from "next/link";
import { useMemo } from "react";
import { Activity, ChevronRight, UserRound } from "lucide-react";
import { PageLayout, TwoColumn } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { ErrorNote } from "@/components/screens/shared";
import { isDeploymentRehearsal } from "@/lib/view/deployment-result";
import { RecoverySignal } from "@/components/deploy/run/recovery-signal";
import { addressStateLabel } from "@/lib/view/serving-address";
import { useDashboardMetric } from "@/lib/client/dashboard-observability";
import { useProjectHref } from "@/components/shell/use-project-href";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { useProjectAlerts } from "@/lib/client/alerts";
import { useRunningSystem } from "@/lib/client/project-views-running";
import { deployedCostBreakdown } from "@/components/cost/running-cost-model";
import { deployPhases, deploymentOutcome } from "@/lib/view/deploy-phases";
import { formatMetric } from "@/lib/view/project-views-model";
import {
  alertCountLabel,
  monthlyLabel,
  overviewRows,
  primaryDomain,
  runningOutputs,
  sparkPoints,
  tileLabels,
} from "@/lib/view/project-views-overview";
import { latestAlertNotice } from "@/lib/view/observed-operations";
import {
  LatestDeploymentCard,
  NoticeCard,
  OverviewNotDeployed,
  OverviewServicesTable,
  OverviewSkeleton,
  OverviewStatStrip,
  QuietLink,
  type OverviewTile,
} from "./overview-parts";

const TILE_KEYS = ["rps", "latency_p95", "cpu"] as const;

export function OverviewScreen() {
  const sys = useRunningSystem();
  const href = useProjectHref();
  const { env, projectId, slug, running, data, latestDeployment } = sys;
  const alerts = useProjectAlerts(projectId, env?.id);

  const recorded = sys.recordedDeployment ?? latestDeployment;
  const outputs = runningOutputs(recorded, running?.id);
  const rehearsal = !!recorded && !!outputs && isDeploymentRehearsal(recorded, sys.provider.id);
  const manifest = running?.manifest;
  const domain = manifest ? primaryDomain(manifest, outputs, rehearsal) : null;
  const changeset = env ? data.changesets[env.id] : undefined;
  const breakdown = useMemo(
    () => (running ? deployedCostBreakdown(changeset, running.manifest) : undefined),
    [changeset, running]
  );
  const rows = useMemo(
    () => (manifest ? overviewRows(manifest, sys.nodes, { outputs, breakdown, rehearsal }) : []),
    [manifest, sys.nodes, outputs, breakdown, rehearsal]
  );
  const healthSimulated = Object.values(sys.statuses).some((s) => s.simulated);
  const notice = env && latestAlertNotice(alerts.data?.recent ?? [], { projectId, environmentId: env.id }, alerts.data?.evaluatedAt ?? sys.now);
  const monthly = monthlyLabel(changeset?.projectedMonthlyUsd);

  /* ------------------------------ header ------------------------------ */
  const openCount = alerts.open.length;
  const alertLink = (
    <Link
      href={href("overview/alerts")}
      className={
        openCount > 0
          ? "inline-flex items-center gap-1.5 font-semibold text-warn hover:underline underline-offset-4"
          : "inline-flex items-center gap-1.5 hover:text-ink hover:underline underline-offset-4"
      }
    >
      <Activity aria-hidden="true" className="h-4 w-4" />
      {alertCountLabel(openCount)}
      <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
    </Link>
  );
  const domainStatus = domain && (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <span className="break-all font-mono text-ink">{domain.host}</span>
      <span className="text-[12px] text-ink-mute">{addressStateLabel[domain.state]}</span>
    </span>
  );
  const header = (
    <PageHeader
      title="Overview"
      meta={sys.deployed ? [alertLink, domainStatus] : env ? [`${env.name} · not deployed`] : undefined}
      actions={
        <>
          <QuietLink href="/workspace/team" icon={<UserRound aria-hidden="true" className="h-4 w-4" />} className="max-sm:hidden">
            Team access
          </QuietLink>
          <span className="flex items-center gap-1 sm:hidden">
            <Link
              href="/workspace/team"
              className="inline-flex h-9 items-center gap-1.5 rounded-ctl px-2 text-[14px] font-semibold text-ink hover:bg-inset"
            >
              <UserRound aria-hidden="true" className="h-4 w-4" />
              Team
            </Link>
            {monthly && (
              <Link
                href={`/usage/billing/${slug}`}
                className="inline-flex h-9 items-center gap-1 rounded-ctl px-2 text-[14px] font-semibold tabular-nums text-ink hover:bg-inset"
                aria-label={`Estimated ${monthly.replace("/mo", " per month")} — view costs`}
              >
                <span className="text-[12.5px] font-normal text-ink-mute">est.</span>
                {monthly}
                <ChevronRight aria-hidden="true" className="h-4 w-4 text-ink-mute" />
              </Link>
            )}
          </span>
        </>
      }
    />
  );

  return (
    <PageLayout width="view">
      {header}
      <OverviewBody sys={sys} rows={rows} priced={Boolean(breakdown)} healthSimulated={healthSimulated} notice={notice} />
    </PageLayout>
  );
}

function OverviewBody({
  sys,
  rows,
  priced,
  healthSimulated,
  notice,
}: {
  sys: ReturnType<typeof useRunningSystem>;
  rows: ReturnType<typeof overviewRows>;
  priced: boolean;
  healthSimulated: boolean;
  notice: ReturnType<typeof latestAlertNotice>;
}) {
  const href = useProjectHref();
  const { env, running, data, latestDeployment } = sys;

  const subject = sys.nodes.find((n) => n.id === sys.primaryServiceId);
  const current = useDashboardMetric(env?.id, subject?.id, "1h", running?.id);

  const tiles: OverviewTile[] = subject ? TILE_KEYS.map((key) => {
    const labels = tileLabels(subject.name);
    const reading = current.signals?.[key];
    const raw = reading?.state === "fresh" ? reading.points.map((p) => p.v) : [];
    return {
      key,
      label: labels[key].desktop,
      phoneLabel: labels[key].phone,
      value: reading?.state === "fresh" ? formatMetric(key, reading.value) : "—",
      points: sparkPoints(raw),
      trend: raw.length > 1 ? `last hour, ${formatMetric(key, raw[0])} to ${formatMetric(key, raw[raw.length - 1])}` : undefined,
    };
  }) : [];

  if (!env) return <OverviewSkeleton />;

  if (!sys.deployed)
    return <OverviewNotDeployed envName={env.name} deploysHref={href("deploys")} canvasHref={href("")} />;

  if (sys.runningError)
    return (
      <div className="space-y-3">
        <ErrorNote error={sys.runningError} />
        <Button variant="quiet" onClick={sys.retryRunning}>
          Try again
        </Button>
      </div>
    );

  if (sys.runningLoading || !running) return <OverviewSkeleton />;

  /* ----------------------- latest deployment card ---------------------- */
  const deployment = latestDeployment;
  const revision = deployment ? data.revisions.find((r) => r.id === deployment.revisionId) : undefined;
  const outcome = deployment ? deploymentOutcome(deployment, env) : undefined;

  const stopped = deployment?.status === "failed" || deployment?.status === "cancelled";
  const recovery = deployment && (deployment.status === "failed" || deployment.status === "cancelled") && (
    <RecoverySignal phases={deployPhases(deployment)} status={deployment.status} revision={revision?.number}
      environment={env.name} production={env.class === "production"} recorded={running.number} error={deployment.error ?? outcome?.failedStep?.error} message={revision?.message ?? deployment.changeSummary}
      journal={href(`deploys/${encodeURIComponent(deployment.id)}`, {view:"details",section:"log"})+"#deployment-log"}
      recordedHref={sys.recordedDeployment ? href(`deploys/${encodeURIComponent(sys.recordedDeployment.id)}`, {view:"details"}) : undefined}
      rehearsal={isDeploymentRehearsal(deployment, sys.provider.id)}
      secondary={<Link href={href(`deploys/${encodeURIComponent(deployment.id)}`)} className="rounded-ctl text-[13px] font-medium text-ink-mute hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-focus">Inspect attempt</Link>} />
  );
  const aside = (
    <div className="space-y-5">
      {!stopped && deployment && outcome && (
        <LatestDeploymentCard
          href={href(`deploys/${deployment.id}`)}
          revisionNumber={revision?.number}
          message={revision?.message ?? deployment.changeSummary}
          createdAt={deployment.createdAt}
          phases={deployPhases(deployment)}
          tone={outcome.tone}
          outcome={deployment.status === "succeeded" ? "Deployment succeeded" : outcome.title}
        />
      )}
      {notice && (
        <NoticeCard
          title={notice.title}
          body={notice.body}
          linkLabel="View alert"
          href={href("", { panel: "incident", alert: notice.id })}
          simulated={notice.simulated}
        />
      )}
    </div>
  );

  const main =
    rows.length === 0 ? (
      <div className="rounded-card border border-line">
        <EmptyState
          title={`Revision ${running.number} runs no services`}
          body="Add a service on the canvas, then deploy it to this environment."
          action={<QuietLink href={href("")}>Open the canvas</QuietLink>}
        />
      </div>
    ) : (
      <OverviewServicesTable
        rows={rows}
        statuses={sys.statuses}
        rowHref={(id) => href("", { panel: "service", service: id })}
        simulated={healthSimulated}
        priced={priced}
      />
    );

  return (
    <div className="space-y-10 sm:space-y-12">
      {recovery}
      {tiles.length > 0 && (
        <OverviewStatStrip tiles={tiles} sourceNote={current.note} loading={current.loading} />
      )}
      {stopped && !notice ? main : <TwoColumn main={main} aside={aside} asideWidth="md" asideLabel="Latest activity" />}
    </div>
  );
}
