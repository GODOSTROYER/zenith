import { cx } from "@/lib/format";

export type StackBarTone = "signal" | "ink" | "mute" | "faint" | "ok" | "warn" | "err" | "info";

export interface StackBarSegment {
  /** what the segment is: "Atlas" */
  label: string;
  /** a non-negative amount; widths are proportional */
  value: number;
  /** colour; defaults cycle signal → mute → faint */
  tone?: StackBarTone;
  /** formatted value for the legend: "$65" (defaults to the raw number) */
  display?: string;
}

export interface StackBarProps {
  segments: readonly StackBarSegment[];
  /** names the bar: "Estimated monthly cost by project" */
  label: string;
  /** show the legend under the bar; it is always present for assistive tech */
  legend?: boolean;
  /** bar thickness in px (06 draws 12) */
  height?: number;
  className?: string;
}

const FILL: Record<StackBarTone, string> = {
  signal: "bg-signal",
  ink: "bg-ink",
  mute: "bg-ink-mute",
  faint: "bg-line-strong",
  ok: "bg-ok",
  warn: "bg-warn",
  err: "bg-err",
  info: "bg-info",
};

const CYCLE: StackBarTone[] = ["signal", "mute", "faint"];

/** Share of each segment in percent, rounded to one decimal; zero total → all zero. */
export function stackShares(values: readonly number[]): number[] {
  const clean = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const total = clean.reduce((a, b) => a + b, 0);
  return clean.map((v) => (total === 0 ? 0 : Math.round((v / total) * 1000) / 10));
}

/** An n-segment proportional bar with an accessible legend (06 cost by project). */
export function StackBar({ segments, label, legend = false, height = 12, className }: StackBarProps) {
  const shares = stackShares(segments.map((s) => s.value));
  const tones = segments.map((s, i) => s.tone ?? CYCLE[i % CYCLE.length]);
  return (
    <figure className={cx("m-0 min-w-0", className)}>
      <div
        aria-hidden="true"
        className="flex w-full gap-1 overflow-hidden rounded-full bg-inset"
        style={{ height }}
      >
        {segments.map((s, i) =>
          shares[i] > 0 ? (
            <span
              key={`${s.label}-${i}`}
              className={cx("h-full first:rounded-l-full last:rounded-r-full", FILL[tones[i]])}
              style={{ flexGrow: shares[i], flexBasis: 0, minWidth: 4 }}
            />
          ) : null
        )}
      </div>
      <figcaption className={legend ? "mt-3" : "sr-only"}>
        <span className="sr-only">{label}: </span>
        <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-ink-mute">
          {segments.map((s, i) => (
            <li key={`${s.label}-${i}`} className="inline-flex items-center gap-2">
              <span aria-hidden="true" className={cx("h-2 w-2 rounded-full", FILL[tones[i]])} />
              <span className="text-ink">{s.label}</span>
              <span>
                {s.display ?? s.value} ({shares[i]}%)
              </span>
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  );
}
