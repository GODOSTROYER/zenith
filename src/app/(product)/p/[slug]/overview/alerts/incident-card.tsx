"use client";
/**
 * The top-left card of 27. It follows the REAL alerts feed:
 *
 *  - an open alert → "● Ongoing", "Started at 09:51 UTC", the alert's own
 *    summary and detail, its acknowledgement, "View logs" and "View incident";
 *  - no open alert → a calm "No open alerts" card that says what is watched,
 *    with "Add an alert rule" as its action.
 *
 * The response-time chart under either is example data (nothing measures
 * latency yet), so it sits in its own inset block carrying the one
 * example-data chip — it never decides whether an alert is shown.
 */
import Link from "next/link";
import { Activity, ArrowRight, BellPlus, Check, List } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TimeSeriesChart } from "@/components/ui/time-series-chart";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { PHONE_TOOLTIP_END } from "./phone-tooltip";
import { SimulatedChip } from "@/components/screens/badges";
import { useStubRead } from "@/components/screens/use-stub";
import { metrics } from "@/lib/stubs/metrics";
import { cx } from "@/lib/format";
import { utcClock } from "@/lib/view/project-views-model";
import {
  breachWindow,
  chartPoints,
  latencySentence,
  limitLabel,
  type IncidentView,
} from "@/lib/view/project-views-alerts";
import { LinkButton } from "./link-button";

export interface IncidentCardProps {
  view: IncidentView;
  /** false while the alerts feed has not answered */
  ready: boolean;
  envId: string;
  envName: string;
  deployed: boolean;
  /** the service the chart and links talk about */
  service?: { id: string; name: string; subject: string };
  now: string;
  logsHref: string;
  incidentHref?: string;
  deploysHref: string;
  ruleCount: number;
  /** why the caller cannot add a rule / acknowledge, when they cannot */
  ruleShortfall?: string;
  ackShortfall?: string;
  onAddRule: () => void;
  onAck: () => void;
}

export function IncidentCard(props: IncidentCardProps) {
  const { view, ready, service, deployed } = props;
  return (
    <section
      aria-labelledby="incident-title"
      className="min-w-0 rounded-card border border-line bg-bg2 p-5 sm:p-6"
    >
      {!ready ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton width="6rem" height={26} />
          <Skeleton width="60%" height={28} />
          <Skeleton width="80%" />
          <Skeleton height={140} />
        </div>
      ) : view.kind === "alert" ? (
        <AlertHead {...props} view={view} />
      ) : (
        <ClearHead {...props} />
      )}

      {ready &&
        (deployed && service ? (
          <ExampleLatency envId={props.envId} service={service} now={props.now} />
        ) : (
          <p className="mt-5 rounded-card bg-inset px-4 py-3 text-[13.5px] leading-6 text-ink-mute">
            Nothing is running on {props.envName} yet, so there is nothing to chart.{" "}
            <Link href={props.deploysHref} className="font-medium text-signal-text underline-offset-4 hover:underline">
              Go to Deploys
            </Link>
          </p>
        ))}

      {ready && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
          {service && deployed ? (
            <span className="inline-flex min-w-0 items-center gap-2 text-[13.5px] text-ink-mute">
              <Activity aria-hidden="true" className="h-4 w-4 shrink-0" />
              <span>
                {service.subject} <span aria-hidden="true">/</span> Last 15 minutes
              </span>
            </span>
          ) : (
            <span />
          )}
          <div className="flex w-full flex-wrap gap-2 sm:w-auto [&>*]:flex-1 sm:[&>*]:flex-none">
            {deployed && (
              <LinkButton href={props.logsHref} icon={<List aria-hidden="true" className="h-4 w-4" />}>
                View logs
              </LinkButton>
            )}
            {view.kind === "alert" && props.incidentHref ? (
              <LinkButton
                variant="primary"
                href={props.incidentHref}
                icon={<ArrowRight aria-hidden="true" className="h-4 w-4" />}
              >
                View incident
              </LinkButton>
            ) : view.kind === "clear" ? (
              <Button
                variant="primary"
                icon={<BellPlus aria-hidden="true" className="h-4 w-4" />}
                disabled={Boolean(props.ruleShortfall)}
                disabledReason={props.ruleShortfall}
                onClick={props.onAddRule}
              >
                Add an alert rule
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}

function AlertHead({
  view,
  ackShortfall,
  onAck,
}: IncidentCardProps & { view: Extract<IncidentView, { kind: "alert" }> }) {
  const { alert } = view;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <StatusBadge variant="pill" tone="warn">
            Ongoing
          </StatusBadge>
          {alert.simulated && <SimulatedChip title="This alert read simulated health or estimated cost." />}
        </span>
        <span className="text-[13px] text-ink-mute">{view.started}</span>
      </div>
      <h2 id="incident-title" className="mt-4 text-[20px] font-semibold leading-7 text-ink sm:text-[22px]">
        {alert.summary}
      </h2>
      {alert.detail && <p className="mt-2 text-[14px] leading-6 text-ink-mute">{alert.detail}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-3 text-[13px] text-ink-mute">
        {view.acknowledged ? (
          <span className="inline-flex items-center gap-1.5">
            <Check aria-hidden="true" className="h-3.5 w-3.5 text-ok" />
            {view.acknowledged}
            {alert.acknowledgedAt ? ` at ${utcClock(alert.acknowledgedAt)} UTC` : ""}. It stays open until the condition clears.
          </span>
        ) : (
          <Button
            size="sm"
            icon={<Check aria-hidden="true" className="h-3.5 w-3.5" />}
            disabled={Boolean(ackShortfall)}
            disabledReason={ackShortfall}
            onClick={onAck}
          >
            Acknowledge
          </Button>
        )}
      </div>
    </>
  );
}

function ClearHead({ envName, ruleCount }: IncidentCardProps) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StatusBadge variant="pill" tone="ok">
          All clear
        </StatusBadge>
      </div>
      <h2 id="incident-title" className="mt-4 text-[20px] font-semibold leading-7 text-ink sm:text-[22px]">
        No open alerts
      </h2>
      <p className="mt-2 text-[14px] leading-6 text-ink-mute">
        {ruleCount === 0
          ? `No alert rules watch ${envName} yet. Add one to hear about failed deploys, unhealthy services or cost.`
          : `${ruleCount} alert rule${ruleCount === 1 ? "" : "s"} watch${ruleCount === 1 ? "es" : ""} ${envName}. Nothing is firing.`}
      </p>
    </>
  );
}

/** The response-time chart: example data, one chip for the block. */
function ExampleLatency({
  envId,
  service,
  now,
}: {
  envId: string;
  service: { id: string; name: string; subject: string };
  now: string;
}) {
  const hints = { name: service.name, now };
  const series = useStubRead(metrics.series, envId, service.id, "latency_p95", "15m", hints);
  const current = useStubRead(metrics.current, envId, service.id, hints);
  const baseline = useStubRead(metrics.baseline, envId, service.id, "latency_p95", { name: service.name });
  const points = series.data ? chartPoints(series.data.points) : [];
  const limit = series.data?.limit;
  const shade = breachWindow(points, limit);

  return (
    <div className="mt-5 rounded-card border border-line px-4 pb-2 pt-4" data-region="incident-example">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13.5px] font-medium text-ink">{service.subject} response time</h3>
        <ExampleDataChip stubId="metrics.series" className={`max-sm:ml-auto ${PHONE_TOOLTIP_END}`} />
      </div>
      {current.data && baseline.data ? (
        <p className="mt-1 text-[13.5px] leading-6 text-ink-mute">
          {latencySentence(current.data.p95Ms, baseline.data.usual)}
        </p>
      ) : (
        <Skeleton width="70%" className="mt-2" />
      )}
      <div className={cx("mt-2", !series.data && "opacity-0")}>
        {points.length > 1 ? (
          <TimeSeriesChart
            data={points}
            label={`${service.subject} response time, 95th percentile, last 15 minutes (example data)`}
            height={150}
            showYAxis={false}
            xTickCount={3}
            formatX={(x) => utcClock(new Date(x).toISOString())}
            formatY={(y) => `${Math.round(y)} ms`}
            threshold={limit !== undefined ? { y: limit, label: limitLabel(limit) } : undefined}
            window={shade}
          />
        ) : (
          <Skeleton height={150} />
        )}
      </div>
    </div>
  );
}
