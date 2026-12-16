import { cx } from "@/lib/format";

export type RiskLevel = "low" | "medium" | "high";

const STYLES: Record<RiskLevel, string> = {
  low: "bg-inset text-ink-mute border-transparent",
  medium: "bg-warn-dim text-warn border-transparent",
  high: "bg-err-dim text-err border-err/30",
};

const EXPLAIN: Record<RiskLevel, string> = {
  low: "Low risk — additive or easily reversed.",
  medium: "Medium risk — changes or removes running infrastructure.",
  high: "High risk — review potential downtime, destructive effects and recovery limits.",
};

export interface RiskBadgeProps {
  level: RiskLevel;
  className?: string;
}

/** Risk label for changesets, actions and Navigator steps. Self-explaining on hover. */
export function RiskBadge({ level, className }: RiskBadgeProps) {
  return (
    <span
      title={EXPLAIN[level]}
      className={cx(
        "inline-flex items-center rounded-pill border px-2 py-0.5",
        "text-[11px] font-semibold tracking-[0.04em] uppercase",
        STYLES[level],
        className
      )}
    >
      {level}
    </span>
  );
}
