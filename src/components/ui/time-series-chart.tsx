"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cx } from "@/lib/format";
import {
  areaPath,
  chartScale,
  clamp,
  describeSeries,
  linePath,
  type Domain,
  type TimePoint,
} from "./time-series-scale";

export type { TimePoint } from "./time-series-scale";

export interface TimeSeriesMarker {
  /** where, in data x units */
  x: number;
  /** chip text: "Revision 2" */
  label: string;
  /** 14px icon inside the chip */
  icon?: ReactNode;
}

export interface TimeSeriesThreshold {
  /** where, in data y units */
  y: number;
  /** "1 s limit" */
  label: string;
}

export interface TimeSeriesWindow {
  /** shading starts here (data x) … */
  from: number;
  /** … and ends here; defaults to the end of the axis */
  to?: number;
  /** draw a solid edge at `from` (62's live/projected boundary) */
  edge?: boolean;
}

export interface TimeSeriesRegionLabel {
  from: number;
  to: number;
  /** centred under the span: "Live", "Projected" */
  label: string;
  tone?: "mute" | "signal";
}

export interface TimeSeriesChartProps {
  /** the series, ascending x */
  data: readonly TimePoint[];
  /** accessible name: "API response time, p95, last hour" */
  label: string;
  /** a projected continuation, drawn dashed in the accent (62); include the join point */
  projected?: readonly TimePoint[];
  /** plot height in px including axis labels; width follows the container */
  height?: number;
  /** fix the y axis; otherwise it starts at 0 and rounds up past the data */
  yDomain?: Domain;
  /** target number of y gridlines */
  yTickCount?: number;
  /** y tick labels on the left (10, 62); off for the compact charts (27, 28) */
  showYAxis?: boolean;
  /** x tick positions; defaults to `xTickCount` even steps across the data */
  xTicks?: readonly number[];
  xTickCount?: number;
  /** labels centred under spans instead of ticks (62 "Live" / "Projected") */
  xRegionLabels?: readonly TimeSeriesRegionLabel[];
  formatX?: (x: number) => string;
  formatY?: (y: number) => string;
  /** dashed vertical markers with a chip (10 "Revision 2") */
  markers?: readonly TimeSeriesMarker[];
  /** dashed horizontal limit with a label (27, 28 "1 s limit") */
  threshold?: TimeSeriesThreshold;
  /** shaded span (27, 28 breach; 62 projection) */
  window?: TimeSeriesWindow;
  /** colour of the main series: `signal` (default) or `mute` (62's live part) */
  tone?: "signal" | "mute";
  /** dot on the last point */
  endDot?: boolean;
  /** replaces the generated visually hidden summary */
  summary?: string;
  className?: string;
}

const AXIS_TEXT = "fill-ink-mute font-mono text-[11px]";
/** advance of one 11px monospace character, for spreading the x labels */
const AXIS_CHAR = 6.6;
/** the series line: between the fill accent and the text accent, as sampled on 10, 27, 28 */
const LINE = "color-mix(in srgb, var(--signal) 55%, var(--signal-text))";
/** the soft fill under the line (and 62's projection) */
const AREA_OPACITY = 0.7;

function evenTicks(domain: Domain, count: number): number[] {
  if (count < 2) return [domain[0]];
  const step = (domain[1] - domain[0]) / (count - 1);
  return Array.from({ length: count }, (_, i) => domain[0] + step * i);
}

/**
 * One time series as pure SVG: soft area fill, y gridlines, x labels, and
 * optional markers, threshold, shaded window and projected segment
 * (10, 27, 28, 62). Width follows the container; text is never scaled.
 */
export function TimeSeriesChart({
  data,
  label,
  projected,
  height = 260,
  yDomain,
  yTickCount = 4,
  showYAxis = true,
  xTicks,
  xTickCount = 5,
  xRegionLabels,
  formatX = (x) => String(x),
  formatY = (y) => String(y),
  markers = [],
  threshold,
  window: shade,
  tone = "signal",
  endDot = true,
  summary,
  className,
}: TimeSeriesChartProps) {
  const id = useId();
  const gradId = `${id}-fade`;
  const descId = `${id}-desc`;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 0) setWidth(w);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const yLabelWidth = showYAxis ? 52 : 0;
  const padding = {
    top: markers.length > 0 ? 38 : threshold ? 20 : 10,
    right: endDot ? 6 : 1,
    bottom: 30,
    left: yLabelWidth,
  };
  const s = chartScale({
    data,
    projected,
    include: threshold ? [threshold.y] : undefined,
    yDomain,
    yTickCount,
    width,
    height,
    padding,
  });
  const { plot } = s;
  const ticksX = xRegionLabels ? [] : (xTicks ?? evenTicks(s.xDomain, xTickCount));
  const line = linePath(data, s.x, s.y);
  const area = areaPath(data, s.x, s.y, plot.bottom);
  const projLine = projected ? linePath(projected, s.x, s.y) : "";
  const projArea = projected ? areaPath(projected, s.x, s.y, plot.bottom) : "";
  const last = (projected && projected.length > 0 ? projected : data).at(-1);
  const stroke = tone === "signal" ? { stroke: LINE } : { className: "stroke-ink-mute" };
  const text = summary ?? describeSeries([...data, ...(projected ?? [])], formatX, formatY);

  const shadeFrom = shade ? clamp(s.x(shade.from), plot.left, plot.right) : 0;
  const shadeTo = shade ? clamp(s.x(shade.to ?? s.xDomain[1]), plot.left, plot.right) : 0;

  return (
    <figure className={cx("relative m-0 min-w-0", className)}>
      <div ref={box} className="relative w-full" style={{ height }}>
        <svg
          role="img"
          aria-label={label}
          aria-describedby={descId}
          width="100%"
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="block overflow-visible"
        >
          <defs>
            <linearGradient id={gradId} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="var(--signal-dim)" stopOpacity="0" />
              <stop offset={`${Math.min(1, 8 / Math.max(1, shadeTo - shadeFrom))}`} stopColor="var(--signal-dim)" stopOpacity="1" />
              <stop offset="1" stopColor="var(--signal-dim)" stopOpacity="1" />
            </linearGradient>
          </defs>

          {shade && shadeTo > shadeFrom && (
            <rect
              x={shadeFrom}
              y={plot.top}
              width={shadeTo - shadeFrom}
              height={plot.bottom - plot.top}
              fill={shade.edge ? "var(--signal-dim)" : `url(#${gradId})`}
              // 62's projection is as strong as the area fill; 27/28's breach is a faint wash above the line
              opacity={shade.edge ? AREA_OPACITY : 0.35}
            />
          )}

          {s.yTicks.map((t) => (
            <g key={`y${t}`}>
              <line
                x1={plot.left}
                x2={plot.right}
                y1={s.y(t)}
                y2={s.y(t)}
                className="stroke-line"
                strokeWidth={1}
                shapeRendering="crispEdges"
              />
              {showYAxis && (
                <text x={plot.left - 16} y={s.y(t)} dy="0.35em" textAnchor="end" className={AXIS_TEXT}>
                  {formatY(t)}
                </text>
              )}
            </g>
          ))}

          {area && tone === "signal" && <path d={area} className="fill-signal-dim" opacity={AREA_OPACITY} />}
          {projArea && !shade && <path d={projArea} className="fill-signal-dim" opacity={AREA_OPACITY} />}

          {threshold && (
            <g>
              <line
                x1={plot.left}
                x2={plot.right}
                y1={s.y(threshold.y)}
                y2={s.y(threshold.y)}
                className="stroke-ink-faint"
                strokeWidth={1}
                strokeDasharray="4 4"
              />
              <text x={plot.left} y={s.y(threshold.y) - 7} className="fill-ink-mute text-[11px]">
                {threshold.label}
              </text>
            </g>
          )}

          {shade?.edge && (
            <line x1={shadeFrom} x2={shadeFrom} y1={plot.top} y2={plot.bottom} className="stroke-line-strong" strokeWidth={1} />
          )}

          {markers.map((m) => (
            <line
              key={`m${m.x}`}
              x1={s.x(m.x)}
              x2={s.x(m.x)}
              y1={plot.top - 8}
              y2={plot.bottom}
              className="stroke-ink-faint"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
          ))}

          {line && (
            <path d={line} fill="none" {...stroke} strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" />
          )}
          {projLine && (
            <path d={projLine} fill="none" stroke={LINE} strokeWidth={1.75} strokeDasharray="4 4" strokeLinecap="round" />
          )}
          {endDot && last && (
            <circle cx={s.x(last.x)} cy={s.y(last.y)} r={3.25} fill={LINE} />
          )}

          {ticksX.map((t, i) => {
            // As drawn (10, 27): the labels are spread edge to edge — first flush left, last flush
            // right, the rest evenly between, each starting where an equal share puts it.
            const text = formatX(t);
            const room = plot.right - plot.left - text.length * AXIS_CHAR;
            const x =
              ticksX.length < 2 || xTicks
                ? s.x(t)
                : plot.left + (room * (t - ticksX[0])) / (ticksX[ticksX.length - 1] - ticksX[0]);
            const anchor = xTicks && i === ticksX.length - 1 ? "end" : "start";
            return (
              <text key={`x${t}`} x={x} y={plot.bottom + 22} textAnchor={anchor} className={AXIS_TEXT}>
                {text}
              </text>
            );
          })}
          {xRegionLabels?.map((r) => (
            <text
              key={`r${r.label}`}
              x={(s.x(r.from) + s.x(r.to)) / 2}
              y={plot.bottom + 20}
              textAnchor="middle"
              className={cx("text-[11px] font-medium", r.tone === "signal" ? "fill-signal-text" : "fill-ink-mute")}
            >
              {r.label}
            </text>
          ))}
        </svg>

        {markers.map((m) => (
          <span
            key={`chip${m.x}`}
            className="absolute top-0 inline-flex h-7 -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-ctl border border-line bg-bg2 px-2.5 text-[12px] font-medium text-ink"
            style={{ left: s.x(m.x) }}
            aria-hidden="true"
          >
            {m.icon && <span className="inline-flex text-ink-mute [&_svg]:h-3.5 [&_svg]:w-3.5">{m.icon}</span>}
            {m.label}
          </span>
        ))}
      </div>
      <figcaption id={descId} className="sr-only">
        {text}
        {threshold && ` Limit: ${formatY(threshold.y)} (${threshold.label}).`}
        {markers.map((m) => ` ${m.label} at ${formatX(m.x)}.`).join("")}
        {projected && projected.length > 0 && " The dashed part is a projection, not measured data."}
      </figcaption>
    </figure>
  );
}

