"use client";
/**
 * The four selectable tiles (10): one radio group — Tab reaches the selected
 * tile, arrow keys move and select, Space/Enter select. Selected = tinted fill
 * with the accent underline (kit `StatTile` selectable variant).
 */
import { useRef, type KeyboardEvent } from "react";
import { StatTile, StatTileGroup } from "@/components/ui/stat-tile";
import { Skeleton } from "@/components/ui/skeleton";
import { METRIC_LABEL } from "@/lib/view/project-views-model";
import { METRICS_METRICS, type MetricTile, type MetricsMetric } from "@/lib/view/project-views-metrics";

export interface MetricTilesProps {
  tiles: MetricTile[] | undefined;
  selected: MetricsMetric;
  onSelect: (metric: MetricsMetric) => void;
  /** "API metrics" */
  label: string;
}

export function MetricTiles({ tiles, selected, onSelect, label }: MetricTilesProps) {
  const group = useRef<HTMLDivElement>(null);

  const move = (from: MetricsMetric, dir: 1 | -1) => {
    const at = METRICS_METRICS.indexOf(from);
    const next = METRICS_METRICS[(at + dir + METRICS_METRICS.length) % METRICS_METRICS.length];
    onSelect(next);
    group.current?.querySelector<HTMLElement>(`[data-metric="${next}"]`)?.focus();
  };

  const onKey = (metric: MetricsMetric) => (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      move(metric, 1);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      move(metric, -1);
    } else if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      onSelect(metric);
    }
  };

  return (
    <div ref={group} role="radiogroup" aria-label={label}>
      <StatTileGroup columns={4} className="gap-y-2">
        {(tiles ?? METRICS_METRICS.map((metric) => ({ metric, label: METRIC_LABEL[metric], value: "" }) as MetricTile)).map(
          (t) => {
            const active = t.metric === selected;
            return (
              <div
                key={t.metric}
                role="radio"
                aria-checked={active}
                tabIndex={active ? 0 : -1}
                data-metric={t.metric}
                onClick={() => onSelect(t.metric)}
                onKeyDown={onKey(t.metric)}
                className="cursor-pointer rounded-t-ctl"
              >
                <StatTile
                  selectable
                  selected={active}
                  label={t.label}
                  value={tiles ? t.value : <Skeleton width="5rem" height={24} className="inline-block align-middle" />}
                  meta={t.meta}
                />
              </div>
            );
          }
        )}
      </StatTileGroup>
    </div>
  );
}
