"use client";
/**
 * The top-left card of 27. It follows the REAL alerts feed:
 *
 *  - an open alert → "● Ongoing", "Started at 09:51 UTC", the alert's own
 *    summary and detail, its acknowledgement, "View logs" and "View incident";
 *  - no open alert → a calm "No open alerts" card that says what is watched,
 *    with "Add an alert rule" as its action.
 *
 * The response-time chart is context, never the cause of an incident.
 */
import Link from "next/link";
import { Activity, ArrowRight, BellPlus, Check, List } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TimeSeriesChart } from "@/components/ui/time-series-chart";
import { SimulatedChip } from "@/components/screens/badges";
import { formatMetric, utcClock } from "@/lib/view/project-views-model";
import { useDashboardMetric } from "@/lib/client/dashboard-observability";
import { readingNote, sourceSuffix } from "@/lib/view/dashboard-observability";
import {
  chartPoints,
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
  revisionId?: string;
  logsHref: string;
  incidentHref?: string;
  deploysHref: string;
  ruleCount: number;
  /** rules that Zenith does not evaluate on this provider yet */
  uncheckedRules: number;
  /** the alerts feed failed and nothing earlier is on screen */
  feedFailed: boolean;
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
          <ServiceLatency envId={props.envId} service={service} revisionId={props.revisionId} />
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

/** "All clear" is a claim: it needs rules, all of them evaluated, and a feed that answered. */
export function clearState({ envName, ruleCount, uncheckedRules, feedFailed }: Pick<IncidentCardProps, "envName" | "ruleCount" | "uncheckedRules" | "feedFailed">): { clear: boolean; label: string; title: string; text: string } {
  const rules = (n: number) => `${n} alert rule${n === 1 ? "" : "s"}`;
  if (feedFailed) return { clear: false, label: "Unknown", title: "Alerts could not be read", text: `This says nothing about ${envName}. Reload to try again.` };
  if (ruleCount === 0) return { clear: false, label: "Not watched", title: "No open alerts", text: `No alert rules watch ${envName} yet. Add one to hear about failed deploys, unhealthy services or cost.` };
  if (uncheckedRules > 0) return { clear: false, label: "Not fully checked", title: "No open alerts",
    text: `${uncheckedRules === ruleCount ? (ruleCount === 1 ? "The alert rule" : `All ${rules(ruleCount)}`) : `${uncheckedRules} of ${rules(ruleCount)}`} on ${envName} ${uncheckedRules === 1 ? "reads" : "read"} service health, which Zenith does not check for alerts on this provider yet. Use your cloud provider's own alarms for that.` };
  return { clear: true, label: "All clear", title: "No open alerts", text: `${rules(ruleCount)} watch${ruleCount === 1 ? "es" : ""} ${envName}. Nothing is firing.` };
}

function ClearHead(props: IncidentCardProps) {
  const state = clearState(props);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StatusBadge variant="pill" tone={state.clear ? "ok" : "neutral"}>
          {state.label}
        </StatusBadge>
      </div>
      <h2 id="incident-title" className="mt-4 text-[20px] font-semibold leading-7 text-ink sm:text-[22px]">
        {state.title}
      </h2>
      <p className="mt-2 text-[14px] leading-6 text-ink-mute">{state.text}</p>
    </>
  );
}

/** Selected service context only; no metric is attributed to an alert. */
function ServiceLatency({
  envId, service, revisionId,
}: {
  envId: string;
  service: { id: string; subject: string };
  revisionId?: string;
}) {
  const read = useDashboardMetric(envId, service.id, "15m", revisionId);
  const reading = read.signals?.latency_p95;
  const points = reading?.state === "fresh" ? chartPoints(reading.points) : [];
  return (
    <div className="mt-5 rounded-card border border-line px-4 pb-2 pt-4" data-region="incident-telemetry">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13.5px] font-medium text-ink">{service.subject} response time</h3>
        <p className="text-[13px] text-ink-mute">{readingNote(reading, read)}</p>
      </div>
      {reading?.state === "fresh" && (
        <p className="mt-1 text-[13.5px] leading-6 text-ink-mute">
          Latest p95: {formatMetric("latency_p95", reading.value)}.
          {reading.baseline !== undefined && <> {read.data?.source === "aws" ? "Median of these samples before it" : "Prior seven-day sample median"}: {formatMetric("latency_p95", reading.baseline)}.</>}
        </p>
      )}
      {points.length > 0 && <TimeSeriesChart className="mt-2" data={points}
        label={service.subject + " response time, 95th percentile, last 15 minutes" + sourceSuffix(read.data?.source)}
        height={150} showYAxis={false} xTickCount={3}
        formatX={(x) => utcClock(new Date(x).toISOString())} formatY={(y) => formatMetric("latency_p95", y)} />}
    </div>
  );
}
