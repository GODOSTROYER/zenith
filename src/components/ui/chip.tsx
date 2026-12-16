import type { ReactNode } from "react";
import { cx } from "@/lib/format";

export type ChipTone =
  | "neutral"
  | "ok"
  | "warn"
  | "err"
  | "info"
  | "signal"
  | "nav"
  | "prod";

/* Tags as drawn: a tinted rounded rectangle, no frame. Production keeps its ring. */
const TONES: Record<ChipTone, string> = {
  neutral: "bg-inset text-ink-mute border-transparent",
  ok: "bg-ok-dim text-ok border-transparent",
  warn: "bg-warn-dim text-warn border-transparent",
  err: "bg-err-dim text-err border-transparent",
  info: "bg-info-dim text-info border-transparent",
  signal: "bg-signal-dim text-signal-text border-transparent",
  nav: "bg-nav-dim text-nav-accent border-transparent",
  prod: "bg-warn-dim text-prod border-prod/35",
};

export interface ChipProps {
  tone?: ChipTone;
  icon?: ReactNode;
  title?: string;
  /** set by `<Tooltip>` when a chip is its trigger; harmless otherwise */
  "aria-describedby"?: string;
  className?: string;
  children: ReactNode;
}

/** Small labelled tag: environment class, provider availability, counts. */
export function Chip({
  tone = "neutral",
  icon,
  title,
  className,
  children,
  "aria-describedby": describedBy,
}: ChipProps) {
  return (
    <span
      title={title}
      aria-describedby={describedBy}
      className={cx(
        "inline-flex items-center gap-1.5 rounded-pill border px-2 py-0.5",
        "text-[12px] leading-5 font-medium whitespace-nowrap",
        TONES[tone],
        className
      )}
    >
      {icon}
      {children}
    </span>
  );
}
