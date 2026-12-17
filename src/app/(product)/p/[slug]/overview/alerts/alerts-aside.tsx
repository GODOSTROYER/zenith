"use client";
/**
 * The right column of 27: the subject's metrics (example data), the REAL
 * recent alerts with their acknowledge action, the alert thresholds (example
 * metric thresholds + the real rules) and the Gimbal link.
 */
import Link from "next/link";
import { useId, useState } from "react";
import { Activity, Bell, CheckCircle2, ChevronDown, ChevronRight, Check, Pencil, Plus } from "lucide-react";
import type { AlertKindSpec } from "@/lib/alerts";
import type { AlertRule, AlertKind } from "@/lib/domain/types";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Skeleton } from "@/components/ui/skeleton";
import { GimbalMark } from "@/components/marks";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { PHONE_TOOLTIP_END } from "./phone-tooltip";
import { ErrorNote } from "@/components/screens/action-confirm";
import { SimulatedChip } from "@/components/screens/badges";
import { useStubAction, useStubRead } from "@/components/screens/use-stub";
import { metrics } from "@/lib/stubs/metrics";
import { alerts as alertStubs } from "@/lib/stubs/alerts";
import { formatMetric, utcClock, type MetricKeyLike } from "@/lib/view/project-views-model";
import { thresholdValue, type AlertRowView } from "@/lib/view/project-views-alerts";
import { cx } from "@/lib/format";
import { ruleLabel } from "../../observe/alert-labels";

const SECTION = "border-b border-line pb-6 mb-6";

/* --------------------------------- metrics -------------------------------- */

const TILES: { metric: MetricKeyLike; label: string; pick: "p95Ms" | "cpuPct" | "errorRatePct" }[] = [
  { metric: "latency_p95", label: "Response", pick: "p95Ms" },
  { metric: "cpu", label: "CPU", pick: "cpuPct" },
  { metric: "errors", label: "Errors", pick: "errorRatePct" },
];

export function MetricsSummary({
  envId,
  service,
  now,
  hrefFor,
}: {
  envId: string;
  service: { id: string; name: string; subject: string };
  now: string;
  hrefFor: (metric: MetricKeyLike) => string;
}) {
  const current = useStubRead(metrics.current, envId, service.id, { name: service.name, now });
  return (
    <section aria-labelledby="metrics-title" className={SECTION} data-region="metrics">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="metrics-title" className="text-[17px] font-semibold text-ink">
          {service.subject} metrics
        </h2>
        <span className="flex items-center gap-2 text-[13px] text-ink-mute max-sm:ml-auto">
          Last 15 minutes
          <ExampleDataChip stubId="metrics.current" className={PHONE_TOOLTIP_END} />
        </span>
      </div>
      <ul className="mt-4 grid grid-cols-3 gap-3">
        {TILES.map((t) => (
          <li key={t.metric}>
            <Link
              href={hrefFor(t.metric)}
              className="group block rounded-ctl py-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal"
            >
              <span className="block text-[13px] text-ink-mute">{t.label}</span>
              <span className="mt-1 flex items-center gap-1 text-[20px] font-semibold tabular-nums text-ink group-hover:underline underline-offset-4">
                {current.data ? formatMetric(t.metric, current.data[t.pick]) : <Skeleton width="3rem" height={24} />}
                <ChevronRight aria-hidden="true" className="h-4 w-4 text-ink-mute" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ------------------------------ recent alerts ----------------------------- */

export function RecentAlerts({
  rows,
  loading,
  error,
  onRetry,
  envName,
  ackShortfall,
  onAck,
  incidentHref,
}: {
  rows: AlertRowView[];
  loading: boolean;
  error?: unknown;
  onRetry: () => void;
  envName: string;
  ackShortfall?: string;
  onAck: (row: AlertRowView) => void;
  incidentHref: (alertId: string) => string;
}) {
  return (
    <section aria-labelledby="recent-alerts-title" className={SECTION}>
      <div className="flex items-center justify-between gap-2">
        <h2 id="recent-alerts-title" className="text-[17px] font-semibold text-ink">
          Recent alerts
        </h2>
        <span className="text-[13px] text-ink-mute">UTC</span>
      </div>
      {error ? (
        <div className="mt-4 space-y-3">
          <ErrorNote error={error} />
          <Button size="sm" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : loading ? (
        <div className="mt-4 space-y-3" aria-busy="true">
          <Skeleton height={44} />
          <Skeleton height={44} />
        </div>
      ) : rows.length === 0 ? (
        <p className="mt-4 text-[14px] leading-6 text-ink-mute">
          No alerts on {envName} so far. When a rule fires, it shows here and stays until the condition clears.
        </p>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {rows.map((row) => (
            <AlertRow
              key={row.id}
              row={row}
              ackShortfall={ackShortfall}
              onAck={() => onAck(row)}
              incidentHref={incidentHref(row.id)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function AlertRow({
  row,
  ackShortfall,
  onAck,
  incidentHref,
}: {
  row: AlertRowView;
  ackShortfall?: string;
  onAck: () => void;
  incidentHref: string;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const ongoing = row.state === "ongoing";
  const e = row.event;
  return (
    <li>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-start gap-3 rounded-ctl py-3 text-left hover:bg-inset focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal"
      >
        {ongoing ? (
          <Activity aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
        ) : (
          <CheckCircle2 aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-ok" />
        )}
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-medium text-ink [overflow-wrap:anywhere]">{row.title}</span>
          <span className="mt-0.5 block text-[13px] text-ink-mute">{row.line}</span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cx("mt-1 h-4 w-4 shrink-0 text-ink-mute transition-transform", open && "rotate-180")}
        />
      </button>
      <div id={panelId} hidden={!open} className="space-y-2 pb-4 pl-7 text-[13px] leading-5 text-ink-mute">
        {e.detail && <p>{e.detail}</p>}
        <p>
          Fired at {utcClock(e.firedAt)} UTC
          {e.resolvedAt ? ` · closed at ${utcClock(e.resolvedAt)} UTC` : ""}
          {e.resolvedReason ? ` (${e.resolvedReason})` : ""}.
        </p>
        {e.simulated && <SimulatedChip title="This alert read simulated health or estimated cost." />}
        {e.acknowledgedAt && (
          <p>
            Acknowledged by {e.acknowledgedBy?.name ?? "someone"}
            {e.acknowledgedNote ? `: “${e.acknowledgedNote}”` : "."}
          </p>
        )}
        {ongoing && (
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {!e.acknowledgedAt && (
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
            <Link href={incidentHref} className="font-medium text-signal-text underline-offset-4 hover:underline">
              View incident
            </Link>
          </div>
        )}
        {ongoing && ackShortfall && !e.acknowledgedAt && <p className="text-ink-faint">{ackShortfall}</p>}
      </div>
    </li>
  );
}

/* -------------------------------- thresholds ------------------------------- */

export function Thresholds({
  projectId,
  envId,
  serviceId,
  rules,
  kinds,
  ruleShortfall,
  onAddRule,
  onEditRule,
}: {
  projectId: string;
  envId: string;
  serviceId?: string;
  rules: AlertRule[];
  kinds: Record<AlertKind, AlertKindSpec> | undefined;
  ruleShortfall?: string;
  onAddRule: () => void;
  onEditRule: (rule: AlertRule) => void;
}) {
  const [open, setOpen] = useState(true);
  const panelId = useId();
  const examples = useStubRead(alertStubs.thresholds, projectId, envId, serviceId ? { serviceId } : {});
  const setThreshold = useStubAction(alertStubs.setThreshold);

  return (
    <section aria-labelledby="thresholds-title" className={SECTION}>
      <h2 id="thresholds-title">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center gap-2 rounded-ctl text-left text-[17px] font-semibold text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal"
        >
          <Bell aria-hidden="true" className="h-4 w-4 text-ink-mute" />
          <span className="flex-1">Alert thresholds</span>
          <ChevronDown aria-hidden="true" className={cx("h-4 w-4 text-ink-mute transition-transform", open && "rotate-180")} />
        </button>
      </h2>
      <div id={panelId} hidden={!open}>
        <div className="mt-4 flex items-center justify-between gap-2">
          <p className="text-[13px] text-ink-mute">Response, CPU and error limits</p>
          <ExampleDataChip stubId="alerts.thresholds" className={PHONE_TOOLTIP_END} />
        </div>
        <ul className="mt-1">
          {examples.data
            ? examples.data.map((t) => (
                <li key={t.kind} className="flex items-center gap-3 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] text-ink-mute">{t.label}</span>
                    <span className="block text-[12px] text-ink-faint">Not evaluated yet — no metrics source</span>
                  </span>
                  <span className="text-[14px] font-medium tabular-nums text-ink">{thresholdValue(t.threshold, t.unit)}</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Edit ${t.label} threshold`}
                    icon={<Pencil aria-hidden="true" className="h-3.5 w-3.5" />}
                    busy={setThreshold.pending}
                    disabled={Boolean(ruleShortfall)}
                    disabledReason={ruleShortfall}
                    onClick={() =>
                      void setThreshold.run(projectId, envId, {
                        kind: t.kind,
                        threshold: t.threshold,
                        serviceId: t.serviceId,
                        enabled: t.enabled,
                      })
                    }
                  >
                    Edit
                  </Button>
                </li>
              ))
            : [0, 1, 2].map((i) => <Skeleton key={i} height={36} className="my-2 block" />)}
        </ul>

        <div className="mt-4 border-t border-line pt-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[14px] font-medium text-ink">Alert rules on this environment</h3>
            {kinds && (
              <Button
                size="sm"
                variant="ghost"
                icon={<Plus aria-hidden="true" className="h-3.5 w-3.5" />}
                disabled={Boolean(ruleShortfall)}
                disabledReason={ruleShortfall}
                onClick={onAddRule}
              >
                Add rule
              </Button>
            )}
          </div>
          {!kinds ? (
            <Skeleton height={36} className="mt-2 block" />
          ) : rules.length === 0 ? (
            <p className="mt-1 text-[13px] leading-5 text-ink-mute">
              None yet. Rules can watch service health, failed deploys, replicas and cost.
            </p>
          ) : (
            <ul className="mt-1">
              {rules.map((rule) => (
                <li key={rule.id} className="flex items-center gap-3 py-2">
                  <span className="min-w-0 flex-1 text-[14px] text-ink [overflow-wrap:anywhere]">{ruleLabel(rule, kinds)}</span>
                  {!rule.enabled && <Chip tone="neutral">Off</Chip>}
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Edit ${ruleLabel(rule, kinds)}`}
                    icon={<Pencil aria-hidden="true" className="h-3.5 w-3.5" />}
                    disabled={Boolean(ruleShortfall)}
                    disabledReason={ruleShortfall}
                    onClick={() => onEditRule(rule)}
                  >
                    Edit
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------- Gimbal --------------------------------- */

export function AskGimbal({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-2 rounded-ctl text-[14px] font-semibold text-signal-text underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal"
    >
      <GimbalMark size={18} />
      {label}
      <ChevronRight aria-hidden="true" className="h-4 w-4" />
    </Link>
  );
}
