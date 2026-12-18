"use client";
/** Chart for scoped telemetry; actual revision markers and explicit data states. */
import { useEffect, useState } from "react";
import { GitCommitHorizontal, RotateCw } from "lucide-react";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { TimeSeriesChart, type TimePoint } from "@/components/ui/time-series-chart";
import { formatMetric, utcClock } from "@/lib/view/project-views-model";
import {
  axisFormatter,
  noMarkersText,
  type MetricsMetric,
  type MetricsRange,
  type RevisionMarker,
} from "@/lib/view/project-views-metrics";

export type MarkerLoad = "loading" | "error" | "ready";

export interface MetricsChartProps {
  metric: MetricsMetric;
  range: MetricsRange;
  /** epoch-ms points; undefined while loading */
  points: TimePoint[] | undefined;
  /** the series' alert threshold, if any */
  limit?: number;
  /** accessible name: "api response time · p95, the last hour" */
  label: string;
  markers: RevisionMarker[];
  markerLoad: MarkerLoad;
  onRetryMarkers: () => void;
  /** the sentence under the chart; undefined while loading */
  caption: string | undefined;
  /** the stub's id, for the chip */
  stubId?: string;
  unavailable?: boolean;
  /** a provider with no metrics source: say so beside the chip */
  sourceNote?: string;
}

const MARKER_ICON = <GitCommitHorizontal aria-hidden="true" />;

/** Phones get four x labels so the last two never collide. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(max-width: 639px)");
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener?.("change", update);
    return () => mq.removeEventListener?.("change", update);
  }, []);
  return narrow;
}

export function MetricsChart({
  metric,
  range,
  points,
  limit,
  label,
  markers,
  markerLoad,
  onRetryMarkers,
  caption,
  stubId,
  sourceNote,
  unavailable = false,
}: MetricsChartProps) {
  const maxY = Math.max(0, ...(points ?? []).map((p) => p.y), limit ?? 0);
  const formatY = axisFormatter(metric, maxY);
  const narrow = useNarrow();

  return (
    <section aria-label="Chart" data-region="metrics-chart" className="mt-8">
      <div className="mb-4 flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          {stubId && <ExampleDataChip stubId={stubId} />}
          {sourceNote && <span className="text-[13px] text-ink-mute">{sourceNote}</span>}
        </div>
        <div className="flex min-w-0 items-center gap-2 text-[13px] text-ink-mute" aria-live="polite">
          {markerLoad === "loading" && <Skeleton width="10rem" height={14} />}
          {markerLoad === "error" && (
            <>
              <span>Couldn&rsquo;t load deployments, so revisions aren&rsquo;t marked.</span>
              <Button size="sm" variant="ghost" icon={<RotateCw className="h-3.5 w-3.5" aria-hidden="true" />} onClick={onRetryMarkers}>
                Retry
              </Button>
            </>
          )}
          {markerLoad === "ready" && markers.length === 0 && <span>{noMarkersText(range)}</span>}
        </div>
      </div>

      {points ? (
        <TimeSeriesChart
          data={points}
          label={label}
          height={narrow ? 260 : 300}
          xTickCount={narrow ? 4 : 5}
          formatX={(x) => utcClock(new Date(x).toISOString())}
          formatY={formatY}
          markers={markers.map((m) => ({ x: m.x, label: m.label, icon: MARKER_ICON }))}
          threshold={limit !== undefined ? { y: limit, label: `${formatMetric(metric, limit)} limit` } : undefined}
        />
      ) : unavailable ? (
        <div className="rounded-card border border-line py-12 text-center text-[14px] text-ink-mute">
          No chart available for this signal.
        </div>
      ) : (
        <Skeleton height={300} className="block w-full" />
      )}

      {!unavailable && <p className="mt-6 min-h-6 text-[14px] text-ink-mute">{caption ?? <Skeleton width="16rem" />}</p>}
    </section>
  );
}
