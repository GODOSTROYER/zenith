"use client";
/**
 * 10 Metrics — performance and resource use of one running service around a
 * deployment.
 *
 * Real: the environment, its running services (deployed revision), and the
 * revision markers (succeeded deployments of this environment from
 * `GET /api/environments/:id/deployments`, placed at their real `endedAt`).
 * Example data: every figure and the series (`metrics.current`,
 * `metrics.series`) — Product A measures nothing yet, so the region carries
 * the example-data chip.
 */
import Link from "next/link";
import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, ChevronRight, GitCommitHorizontal } from "lucide-react";
import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { ErrorNote } from "@/components/screens/action-confirm";
import { useStubRead } from "@/components/screens/use-stub";
import { useProjectHref } from "@/components/shell/use-project-href";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useJson } from "@/lib/client/api";
import { useRunningSystem } from "@/lib/client/project-views-running";
import type { Deployment } from "@/lib/domain/types";
import { cx } from "@/lib/format";
import { metrics } from "@/lib/stubs/metrics";
import { subjectName, utcClock } from "@/lib/view/project-views-model";
import {
  chartLabel,
  envTitle,
  metricCaption,
  metricTiles,
  parseMetricsState,
  RANGE_LABEL,
  revisionMarkers,
  serializeMetricsState,
  type MetricsMetric,
  type MetricsRange,
  type MetricsUrlState,
} from "@/lib/view/project-views-metrics";
import { MetricTiles } from "./metric-tiles";
import { MetricsChart, type MarkerLoad } from "./metrics-chart";

const RANGE_OPTIONS = (["1h", "24h"] as const).map((value) => ({ value, label: RANGE_LABEL[value] }));

/** Same frame as a quiet button, for a link that reads as one ("View logs →"). */
const QUIET_LINK =
  "inline-flex h-10 shrink-0 items-center gap-2 rounded-ctl border border-control-line bg-bg2 px-4 text-[14px] font-medium text-ink transition-colors hover:border-line-strong hover:bg-inset";

export function MetricsView() {
  const sys = useRunningSystem();
  const href = useProjectHref();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const services = useMemo(() => sys.nodes.filter((n) => n.nodeType === "service"), [sys.nodes]);
  const serviceIds = useMemo(() => services.map((s) => s.id), [services]);
  const state = parseMetricsState(params, serviceIds, sys.primaryServiceId);
  const service = services.find((s) => s.id === state.service);

  const setState = useCallback(
    (patch: Partial<MetricsUrlState>) => {
      const next = { ...state, ...patch };
      const query = serializeMetricsState(next, params.toString(), sys.primaryServiceId);
      router.replace(`${pathname}${query ? `?${query}` : ""}`, { scroll: false });
    },
    [state, params, sys.primaryServiceId, router, pathname]
  );

  const envId = sys.env?.id ?? "";
  const serviceId = service?.id ?? "";
  const hints = { name: service?.name, now: sys.now };
  const current = useStubRead(metrics.current, envId, serviceId, hints);
  const series = useStubRead(metrics.series, envId, serviceId, state.metric, state.range, hints);

  const deploymentsUrl = sys.env?.id && sys.deployed ? `/api/environments/${sys.env.id}/deployments?status=succeeded&limit=200` : null;
  const deployments = useJson<{ deployments: Deployment[] }>(deploymentsUrl);
  const markers = useMemo(
    () => revisionMarkers(deployments.data?.deployments ?? [], sys.data.revisions, sys.now, state.range),
    [deployments.data, sys.data.revisions, sys.now, state.range]
  );
  const markerLoad: MarkerLoad = deployments.error ? "error" : deployments.data ? "ready" : "loading";
  const newest = markers.at(-1);

  const envName = envTitle(sys.env?.name);
  const snapshot = current.data && current.data.serviceId === serviceId ? current.data : undefined;
  const seriesData = series.data && series.data.serviceId === serviceId && series.data.metric === state.metric && series.data.range === state.range ? series.data : undefined;
  const points = useMemo(() => seriesData?.points.map((p) => ({ x: Date.parse(p.t), y: p.v })), [seriesData]);

  /* ------------------------------ not deployed ----------------------------- */
  if (sys.env && !sys.deployed) {
    return (
      <PageLayout width="view">
        <PageHeader title="Metrics" meta={envName} />
        <EmptyState
          title={`Nothing is running in ${envName} yet`}
          body="Metrics appear once a revision is deployed to this environment."
          action={
            <Link href={href("deploys")} className={QUIET_LINK}>
              Go to Deploys <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          }
        />
      </PageLayout>
    );
  }

  /* ---------------------------- running revision --------------------------- */
  if (sys.runningError) {
    return (
      <PageLayout width="view">
        <PageHeader title="Metrics" meta={envName} />
        <ErrorNote error={sys.runningError} />
        <Button className="mt-4" variant="quiet" onClick={sys.retryRunning}>
          Try again
        </Button>
      </PageLayout>
    );
  }

  const loadingSystem = !sys.env || sys.runningLoading;
  const subject = service ? subjectName(service.name) : "";
  const logsRevision = newest?.revisionNumber ?? sys.running?.number;

  const controls = (
    <div className="grid w-full grid-cols-2 gap-3 max-sm:w-[calc(100vw-2.5rem)] sm:flex sm:w-auto sm:items-center">
      {loadingSystem ? (
        <Skeleton width="10rem" height={40} />
      ) : (
        <Select
          aria-label="Service"
          className="sm:w-[164px]"
          value={serviceId}
          options={services.map((s) => ({ value: s.id, label: s.name }))}
          onChange={(e) => setState({ service: e.target.value })}
        />
      )}
      <SegmentedControl<MetricsRange>
        label="Time range"
        options={RANGE_OPTIONS}
        value={state.range}
        onChange={(range) => setState({ range })}
        block
        className="sm:w-[202px]"
      />
    </div>
  );

  return (
    <PageLayout width="view">
      <PageHeader
        title="Metrics"
        meta={[envName, snapshot ? `${utcClock(snapshot.measuredAt)} UTC` : undefined]}
        actions={controls}
      />

      {loadingSystem ? (
        <div aria-busy="true" className="space-y-6">
          <Skeleton height={98} className="block w-full" />
          <Skeleton height={300} className="block w-full" />
        </div>
      ) : !service ? (
        <EmptyState
          title={`No services are running in ${envName}`}
          body="This revision only has resources. Metrics are measured per service."
          action={
            <Link href={href("")} className={QUIET_LINK}>
              Open the canvas <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          }
        />
      ) : (
        <>
          <MetricTiles
            label={`${subject} metrics`}
            tiles={snapshot ? metricTiles(snapshot) : undefined}
            selected={state.metric}
            onSelect={(metric: MetricsMetric) => setState({ metric })}
          />

          <MetricsChart
            metric={state.metric}
            range={state.range}
            points={points}
            limit={seriesData?.limit}
            label={chartLabel(service.name, state.metric, state.range)}
            markers={markers}
            markerLoad={markerLoad}
            onRetryMarkers={deployments.refresh}
            caption={snapshot ? metricCaption(state.metric, snapshot) : undefined}
            stubId={metrics.series.info.id}
            sourceNote={
              sys.provider.sandbox || sys.provider.simulated
                ? undefined
                : `No metrics source connected for ${sys.provider.name} yet.`
            }
          />

          <div
            className={cx(
              "mt-6 flex flex-wrap items-center gap-x-6 gap-y-4 border-t border-line pt-5",
              newest ? "justify-between" : "justify-end"
            )}
          >
            {newest && (
              <Link
                href={href(`deploys/${newest.deploymentId}`)}
                className="group inline-flex min-w-0 items-center gap-2 rounded-ctl text-[14px] text-ink hover:text-signal-text"
              >
                <GitCommitHorizontal className="h-4 w-4 shrink-0 text-ink-mute" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="tabular-nums">{utcClock(newest.endedAt)} UTC</span>
                  <span aria-hidden="true" className="mx-2 text-ink-faint">
                    ·
                  </span>
                  {newest.label}
                  {newest.summary && <span className="text-ink-mute">: {newest.summary}</span>}
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-ink-mute" aria-hidden="true" />
              </Link>
            )}
            <Link
              href={href("logs", {
                revision: logsRevision !== undefined ? String(logsRevision) : undefined,
                service: service.id,
              })}
              className={QUIET_LINK}
            >
              View logs <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </>
      )}
    </PageLayout>
  );
}
