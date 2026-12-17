"use client";
/**
 * 07 Overview — what runs in the selected environment: the primary service's
 * runtime figures (example data until a metrics source exists), every service
 * and resource with its status, instances and estimated monthly cost, the
 * latest deployment and the latest cleared notice.
 *
 * Real: the deployed revision, status (simulated health), replicas, the
 * deployed cost breakdown, alerts, the latest deployment and its phases.
 * Stubs: `metrics.current` / `metrics.series` (the stat strip only).
 */
import Link from "next/link";
import { useMemo } from "react";
import { Activity, ChevronRight, ExternalLink, UserRound } from "lucide-react";
import { PageLayout, TwoColumn } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { ErrorNote } from "@/components/screens/shared";
import { SimulatedChip } from "@/components/screens/badges";
import { useStubRead } from "@/components/screens/use-stub";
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
import { metrics, type MetricKey } from "@/lib/stubs/metrics";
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

const TILE_KEYS: MetricKey[] = ["rps", "latency_p95", "cpu"];

export function OverviewScreen() {
  const sys = useRunningSystem();
  const href = useProjectHref();
  const { env, projectId, slug, running, data, latestDeployment } = sys;
  const alerts = useProjectAlerts(projectId, env?.id);

  const outputs = runningOutputs(latestDeployment, running?.id);
  const manifest = running?.manifest;
  const domain = manifest ? primaryDomain(manifest, outputs) : null;
  const changeset = env ? data.changesets[env.id] : undefined;
  const breakdown = useMemo(
    () => (running ? deployedCostBreakdown(changeset, running.manifest) : undefined),
    [changeset, running]
  );
  const rows = useMemo(
    () => (manifest ? overviewRows(manifest, sys.nodes, { outputs, breakdown }) : []),
    [manifest, sys.nodes, outputs, breakdown]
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
  const domainLink = domain && (
    <span className="inline-flex items-center gap-2">
      <a
        href={domain.url}
        target="_blank"
        rel="noreferrer noopener"
        className="inline-flex items-center gap-1.5 text-signal-text hover:underline underline-offset-4"
      >
        {domain.host}
        <ExternalLink aria-hidden="true" className="h-3.5 w-3.5" />
        <span className="sr-only">(opens in a new tab)</span>
      </a>
      {domain.simulated && <SimulatedChip title="This address was invented by the simulated provider." />}
    </span>
  );
  const header = (
    <PageHeader
      title="Overview"
      meta={sys.deployed ? [alertLink, domainLink] : env ? [`${env.name} · not deployed`] : undefined}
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
  const { env, running, data, latestDeployment, now } = sys;

  /* ------------------------------ stubs ------------------------------- */
  const subject = sys.nodes.find((n) => n.id === sys.primaryServiceId);
  const envId = env?.id ?? "";
  const serviceId = subject?.id ?? "";
  const hints = { name: subject?.name, now };
  const current = useStubRead(metrics.current, envId, serviceId, hints);
  const rps = useStubRead(metrics.series, envId, serviceId, "rps", "1h", hints);
  const p95 = useStubRead(metrics.series, envId, serviceId, "latency_p95", "1h", hints);
  const cpu = useStubRead(metrics.series, envId, serviceId, "cpu", "1h", hints);

  const tiles = useMemo((): OverviewTile[] => {
    if (!subject) return [];
    const labels = tileLabels(subject.name);
    const snap = current.data;
    const values: Record<string, number | undefined> = {
      rps: snap?.rps,
      latency_p95: snap?.p95Ms,
      cpu: snap?.cpuPct,
    };
    const series = { rps: rps.data, latency_p95: p95.data, cpu: cpu.data } as const;
    return TILE_KEYS.map((key) => {
      const k = key as "rps" | "latency_p95" | "cpu";
      const raw = series[k]?.points.map((p) => p.v) ?? [];
      const pts = sparkPoints(raw);
      const v = values[k];
      const trend =
        raw.length > 1 ? `last hour, ${formatMetric(k, raw[0])} to ${formatMetric(k, raw[raw.length - 1])}` : undefined;
      return {
        key: k,
        label: labels[k].desktop,
        phoneLabel: labels[k].phone,
        value: v === undefined ? "—" : formatMetric(k, v),
        points: pts,
        trend,
      };
    });
  }, [subject, current.data, rps.data, p95.data, cpu.data]);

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

  const aside = (
    <div className="space-y-5">
      {deployment && outcome && (
        <LatestDeploymentCard
          href={href(`deploys/${deployment.id}`)}
          revisionNumber={revision?.number}
          message={revision?.message ?? deployment.changeSummary}
          createdAt={deployment.createdAt}
          phases={deployPhases(deployment)}
          tone={outcome.tone}
          outcome={outcome.title}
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
      {tiles.length > 0 && (
        <OverviewStatStrip tiles={tiles} stubId={current.stubId} loading={current.loading && !current.data} />
      )}
      <TwoColumn main={main} aside={aside} asideWidth="md" asideLabel="Latest activity" />
    </div>
  );
}
