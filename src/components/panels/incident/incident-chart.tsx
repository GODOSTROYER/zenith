"use client";
/**
 * "Response time · p95" for the incident's service: `metrics.series` (example
 * data — Zenith measures no latency series yet) with the rule's limit dashed
 * and the breach shaded.
 */
import { TimeSeriesChart } from "@/components/ui/time-series-chart";
import { Skeleton } from "@/components/ui/skeleton";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { useStubRead } from "@/components/screens/use-stub";
import { metrics } from "@/lib/stubs/metrics";
import { breachStart, formatLatency, utcClock } from "@/lib/view/env-recovery-incident";
import { serviceLabel } from "@/lib/view/env-recovery-options";

export function IncidentChart({ environmentId, nodeId, nodeName }: { environmentId: string; nodeId: string; nodeName: string }) {
  const series = useStubRead(metrics.series, environmentId, nodeId, "latency_p95", "15m", { name: nodeName });
  const data = series.data;
  const points = (data?.points ?? []).map((p) => ({ x: Date.parse(p.t), y: p.v }));
  const last = points.at(-1);
  const breach = data ? breachStart(data.points, data.limit) : -1;
  const ticks = points.length > 2 ? [points[0].x, points[Math.floor((points.length - 1) / 2)].x, points[points.length - 1].x] : undefined;

  return (
    <div>
      <div className="flex min-w-0 items-center justify-between gap-3">
        <h3 className="flex min-w-0 items-center gap-2 text-[15px] font-semibold text-ink">
          <span className="truncate">Response time · p95</span>
          <ExampleDataChip stubId="metrics.series" />
        </h3>
        {last && <span className="shrink-0 text-[15px] font-semibold tabular-nums text-ink">{formatLatency(last.y)}</span>}
      </div>
      {!data ? (
        <Skeleton height={130} className="mt-3" />
      ) : (
        <TimeSeriesChart
          className="mt-3"
          data={points}
          height={130}
          showYAxis={false}
          label={`${serviceLabel(nodeName)} response time, p95, last 15 minutes (example data)`}
          xTicks={ticks}
          formatX={(x) => utcClock(new Date(x).toISOString())}
          formatY={(y) => formatLatency(y)}
          {...(data.limit !== undefined ? { threshold: { y: data.limit, label: `${formatLatency(data.limit)} limit` } } : {})}
          {...(breach >= 0 ? { window: { from: points[breach].x } } : {})}
        />
      )}
    </div>
  );
}
