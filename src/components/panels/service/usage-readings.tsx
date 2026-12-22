"use client";
import Link from "next/link";
import { useDashboardMetric } from "@/lib/client/dashboard-observability";
import { observationNote, observationValue } from "@/lib/view/dashboard-observability";
import { formatMetric, METRIC_LABEL } from "@/lib/view/project-views-model";

/** Current figures are service readings for this exact deployed revision, never capacity settings. */
export function UsageReadings({ environmentId, revisionId, serviceId, href, memoryOnly = false }: {
  environmentId?: string; revisionId?: string; serviceId: string; href?: string; memoryOnly?: boolean;
}) {
  const read = useDashboardMetric(revisionId ? environmentId : undefined, serviceId, "15m", revisionId);
  const fields = memoryOnly ? ["memory" as const] : ["cpu" as const, "memory" as const];
  const rows = fields.map(key => {
    const reading = read.signals?.[key];
    const value = observationValue(reading);
    const note = !environmentId || !revisionId ? "No deployed revision." : observationNote(reading?.state ?? read.state);
    return { key, value: value === undefined ? "—" : formatMetric(key, value), note };
  });
  const sharedNote = rows.every(row => row.note === rows[0].note) ? rows[0].note : undefined;
  const body = <div className="rounded-card bg-inset p-3">
    <dl className={memoryOnly ? "" : "grid grid-cols-2 gap-3"}>
      {rows.map(({key, value, note}) => <div key={key}>
        <dt className="text-xs text-ink-mute">{METRIC_LABEL[key]}</dt>
        <dd className="text-lg font-semibold tabular-nums">{value}</dd>
        {!sharedNote && <dd className="text-xs text-ink-mute">{note}</dd>}
      </div>)}
    </dl>
    {sharedNote && <p className="mt-2 text-xs text-ink-mute">{sharedNote}</p>}
  </div>;
  return href ? <Link href={href} aria-label="View service usage and metrics" className="block rounded-card">{body}</Link> : body;
}
