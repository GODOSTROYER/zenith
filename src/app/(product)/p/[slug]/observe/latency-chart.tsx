/**
 * Latency over the last 30 minutes, one line per service, drawn from the
 * samples the health poll returns. A service with no samples is named in the
 * empty state rather than drawn flat: a line there would be a measurement
 * nobody made.
 */
import { useId, useMemo } from "react";
import { buildChart, LATENCY_WINDOW_MS, type ChartSeriesInput } from "./latency-series";

/** Line styles cycle by service, so the legend never relies on colour alone. */
const STYLES = [
  { stroke: "var(--ink)", dash: undefined },
  { stroke: "var(--ink-mute)", dash: "5 4" },
  { stroke: "var(--ink-faint)", dash: "1 4" },
  { stroke: "var(--line-strong)", dash: "9 3 2 3" },
] as const;

export function LatencyChart({ series, now }: { series: ChartSeriesInput[]; now: number }) {
  const model = useMemo(() => buildChart(series, { now, windowMs: LATENCY_WINDOW_MS }), [series, now]);
  const titleId = useId();
  const { plot, width, height } = model;

  if (model.lines.length === 0)
    return (
      <p className="rounded-ctrl border border-dashed border-line px-4 py-10 text-center text-[13px] text-ink-mute">
        No latency samples yet for {series.map((s) => s.name).join(", ") || "any service"}. Samples start
        arriving once a service has been answering for a few seconds, and nothing is drawn until they do.
      </p>
    );

  return (
    <div>
      <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-mute" aria-label="Series">
        {series.map((s, i) => {
          const st = STYLES[i % STYLES.length];
          const drawn = model.lines.some((l) => l.id === s.id);
          return (
            <li key={s.id} className="flex items-center gap-2">
              <svg width="22" height="8" aria-hidden="true">
                <line x1="0" y1="4" x2="22" y2="4" stroke={st.stroke} strokeWidth="2" strokeDasharray={st.dash} />
              </svg>
              <span className="font-mono">{s.name}</span>
              {!drawn && <span className="text-ink-faint">no samples</span>}
            </li>
          );
        })}
      </ul>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-labelledby={titleId}
        className="block h-auto w-full"
      >
        <title id={titleId}>
          {`Latency in milliseconds over the last 30 minutes. ${model.lines
            .map((l) => `${l.name}: ${l.count} samples, ${l.min} to ${l.max} ms, latest ${l.end.ms} ms`)
            .join(". ")}.`}
        </title>
        {model.yTicks.map((t) => (
          <g key={t.value}>
            <line x1={plot.left} x2={plot.right} y1={t.y} y2={t.y} stroke="var(--line)" strokeWidth="1" opacity="0.7" />
            <text x={plot.left - 8} y={t.y + 4} textAnchor="end" fontSize="11" fill="var(--ink-faint)" className="tnum font-mono">
              {t.value}
            </text>
          </g>
        ))}
        <text x="0" y="9" fontSize="11" fill="var(--ink-faint)" className="font-mono">ms</text>
        {model.xTicks.map((t, i) => (
          <text
            key={t.label}
            x={t.x}
            y={height - 8}
            textAnchor={i === 0 ? "start" : i === model.xTicks.length - 1 ? "end" : "middle"}
            fontSize="11"
            fill="var(--ink-faint)"
            className="font-mono"
          >
            {t.label}
          </text>
        ))}
        {model.lines.map((l) => {
          const st = STYLES[series.findIndex((s) => s.id === l.id) % STYLES.length];
          return (
            <g key={l.id}>
              <polyline points={l.path} fill="none" stroke={st.stroke} strokeWidth="1.75" strokeDasharray={st.dash} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
              <circle cx={l.end.x} cy={l.end.y} r="3" fill={st.stroke} />
              <text x={l.end.x + 7} y={l.end.y + 4} fontSize="11" fill="var(--ink)" className="tnum font-mono">
                {l.end.ms} ms
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
