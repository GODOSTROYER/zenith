"use client";
/**
 * The canvas's top-left row (05): the firing alert strip and the
 * "Simulate … scaling" button.
 *
 *   AlertStrip      the selected environment's REAL open alerts
 *                   (GET /api/projects/:id/alerts?env=<id> via `useProjectAlerts`,
 *                   the same feed Observe reads: `open[]`, `rules[]`, `kinds`).
 *                   Hidden while nothing fires, while nothing is deployed, while
 *                   loading and on error. The design's "Slow API responses 1.8 s"
 *                   is illustrative — there is no latency alert, so it is never shown.
 *   SimulateButton  quiet link to `?panel=simulate`.
 *
 * Neither positions itself; the canvas page places them.
 */
import Link from "next/link";
import { Activity, ChevronRight, Play } from "lucide-react";
import { useProjectData } from "@/components/shell/project-context";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { useProjectAlerts } from "@/lib/client/alerts";
import { Chip } from "@/components/ui/chip";
import { TimeAgo } from "@/components/ui/time-ago";
import type { AlertEvent } from "@/lib/domain/types";
import { cx } from "@/lib/format";
import { suggestScale } from "@/lib/view/guide-sim-evidence";

const SEVERITY_RANK = { high: 2, medium: 1, low: 0 } as const;

export interface AlertSelection {
  /** the alert the strip shows: worst severity, then unacknowledged, then newest */
  lead: AlertEvent;
  /** how many other open alerts there are ("+N more") */
  more: number;
}

/** Which open alert the strip leads with, or null when nothing is firing. */
export function selectAlert(open: readonly AlertEvent[], environmentId?: string): AlertSelection | null {
  const firing = open.filter((e) => !e.resolvedAt && (!environmentId || e.environmentId === environmentId));
  if (firing.length === 0) return null;
  const sorted = [...firing].sort(
    (a, b) =>
      SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] ||
      Number(Boolean(a.acknowledgedAt)) - Number(Boolean(b.acknowledgedAt)) ||
      b.firedAt.localeCompare(a.firedAt)
  );
  return { lead: sorted[0], more: sorted.length - 1 };
}

/** The strip's title: the evaluator's own sentence, without its full stop. */
export function alertTitle(event: Pick<AlertEvent, "summary">): string {
  return event.summary.trim().replace(/\.$/, "");
}

export interface AlertStripProps {
  className?: string;
}

export function AlertStrip({ className }: AlertStripProps) {
  const { project, selectedEnv } = useProjectData();
  const { hrefFor } = usePanelRoute();
  const deployed = Boolean(selectedEnv?.deployedRevisionId);
  const alerts = useProjectAlerts(deployed ? project.id : null, selectedEnv?.id);
  const picked = deployed ? selectAlert(alerts.open, selectedEnv?.id) : null;
  if (!picked) return null;
  const { lead, more } = picked;
  const err = lead.severity === "high";

  return (
    <div
      role="status"
      className={cx(
        "inline-flex min-h-11 max-w-full items-center gap-3 rounded-card border border-line bg-bg2 py-1.5 pl-3.5 pr-2 shadow-card",
        className
      )}
    >
      <Activity className={cx("h-4 w-4 shrink-0", err ? "text-err" : "text-warn")} aria-hidden="true" />
      <span className="min-w-0 truncate text-[13.5px] font-medium text-ink" title={lead.detail || lead.summary}>
        {alertTitle(lead)}
      </span>
      <TimeAgo iso={lead.firedAt} className="shrink-0 font-mono text-[12px] tnum text-ink-mute" />
      {lead.simulated && (
        <Chip tone="info" title="This alert read generated or estimated data, not a measurement." className="shrink-0">
          Simulated
        </Chip>
      )}
      {more > 0 && <span className="shrink-0 text-[12.5px] text-ink-mute">+{more} more</span>}
      <Link
        href={hrefFor("incident", { alert: lead.id })}
        scroll={false}
        className={cx(
          "inline-flex min-h-8 shrink-0 items-center gap-1 rounded-ctl px-1.5 text-[13.5px] font-semibold text-signal-text outline-none",
          "hover:underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-focus [@media(pointer:coarse)]:min-h-11"
        )}
      >
        View incident
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </Link>
    </div>
  );
}

export interface SimulateButtonProps {
  /** the selected service's name: "Simulate api scaling"; omitted → "Simulate a change" */
  serviceName?: string;
  /** the selected service's id, carried as `?service=` */
  serviceId?: string;
  className?: string;
}

/** "Simulate <name> scaling" with a service, else "Simulate a change" → `?panel=simulate`. */
export function simulateLabel(serviceName?: string): string {
  const name = serviceName?.trim();
  return name ? `Simulate ${name} scaling` : "Simulate a change";
}

export function SimulateButton({ serviceId, className }: SimulateButtonProps) {
  const { hrefFor } = usePanelRoute(), { project } = useProjectData();
  const suggestion = suggestScale(project.workingManifest.services, serviceId);
  const params = suggestion ? { service: suggestion.serviceId, replicas: String(suggestion.replicas) } : {};
  return (
    <Link
      href={hrefFor("simulate", params)}
      scroll={false}
      className={cx(
        "inline-flex h-10 items-center gap-2 rounded-ctl border border-control-line bg-bg2 px-4 text-[14px] font-medium text-ink shadow-card outline-none",
        "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)]",
        "hover:border-line-strong hover:bg-inset focus-visible:ring-2 focus-visible:ring-focus [@media(pointer:coarse)]:h-11",
        className
      )}
    >
      <Play className="h-4 w-4 shrink-0" aria-hidden="true" />
      {simulateLabel(suggestion?.serviceName)}
    </Link>
  );
}
