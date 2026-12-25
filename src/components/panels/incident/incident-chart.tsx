"use client";
import { TimeSeriesChart } from "@/components/ui/time-series-chart";
import { useDashboardMetric } from "@/lib/client/dashboard-observability";
import { readingNote, sourceSuffix } from "@/lib/view/dashboard-observability";
import { chartPoints } from "@/lib/view/project-views-alerts";
import { formatLatency, utcClock } from "@/lib/view/env-recovery-incident";
import { serviceLabel } from "@/lib/view/env-recovery-options";

export function IncidentChart({ environmentId, nodeId, nodeName }: { environmentId: string; nodeId: string; nodeName: string }) {
  const read = useDashboardMetric(environmentId, nodeId, "15m");
  const reading = read.signals?.latency_p95;
  const points = reading?.state === "fresh" ? chartPoints(reading.points) : [];
  const last = points.at(-1);

  return (
    <div>
      <div className="flex min-w-0 items-center justify-between gap-3">
        <h3 className="truncate text-[15px] font-semibold text-ink">Response time · p95</h3>
        {last && <span className="shrink-0 text-[15px] font-semibold tabular-nums text-ink">{formatLatency(last.y)}</span>}
      </div>
      <p className="mt-1 text-[13px] text-ink-mute">{readingNote(reading, read)}</p>
      {points.length > 0 && <TimeSeriesChart className="mt-3" data={points} height={130} showYAxis={false}
        label={serviceLabel(nodeName) + " response time, p95, last 15 minutes" + sourceSuffix(read.data?.source)}
        formatX={(x) => utcClock(new Date(x).toISOString())}
        formatY={(y) => formatLatency(y)} />}
    </div>
  );
}
