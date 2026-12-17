import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cx } from "@/lib/format";

export interface StatTileProps {
  /** "Response time · p95" */
  label: ReactNode;
  /** the figure, already formatted: "1.8", "1,800", "94%" */
  value: ReactNode;
  /** unit after the value, slightly smaller: "s", "MiB" */
  unit?: ReactNode;
  /** a `Sparkline` (or any small chart) drawn to the right of the value (07) */
  sparkline?: ReactNode;
  /** a muted line under the value ("of 4 GiB", "est.") */
  meta?: ReactNode;
  /** navigate here (adds a chevron) */
  href?: string;
  /** run this (adds a chevron), unless `selectable` */
  onClick?: () => void;
  /** show the chevron; defaults to on for `href`/`onClick` tiles. `inline` puts it right after the value (27) */
  chevron?: boolean | "inline";
  /**
   * the tile picks what a neighbouring chart shows (10): it becomes a toggle
   * button (`aria-pressed`) and, when `selected`, tinted with an accent underline
   */
  selectable?: boolean;
  selected?: boolean;
  /** `md` — 24px value (07, 10); `compact` — 18px value inside an inset group (11, 27) */
  size?: "md" | "compact";
  className?: string;
}

/** One metric: label, value (+unit), optional sparkline and chevron (07, 10, 11, 27). */
export function StatTile({
  label,
  value,
  unit,
  sparkline,
  meta,
  href,
  onClick,
  chevron,
  selectable = false,
  selected = false,
  size = "md",
  className,
}: StatTileProps) {
  const interactive = Boolean(href || onClick);
  const chev = chevron ?? (interactive && !selectable);
  const compact = size === "compact";
  const arrow = <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-ink-mute" />;
  const body = (
    <>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cx("truncate text-ink-mute", compact ? "text-[12.5px]" : "text-[14px]")}>{label}</span>
        <span className={cx("flex min-w-0 items-center gap-1.5", compact ? "mt-2" : "mt-2")}>
          <span
            className={cx(
              "truncate font-semibold tabular-nums tracking-[-0.01em] text-ink",
              compact ? "text-[18px] leading-6" : "text-[24px] leading-8"
            )}
          >
            {value}
            {unit != null && <span className={cx("ml-1", compact ? "text-[16px]" : "text-[22px]")}>{unit}</span>}
          </span>
          {chev === "inline" && arrow}
        </span>
        {meta != null && <span className="mt-1 truncate text-[12.5px] text-ink-mute">{meta}</span>}
      </span>
      {sparkline && (
        <span aria-hidden="true" className="flex h-10 w-[45%] max-w-[140px] shrink-0 items-end">
          {sparkline}
        </span>
      )}
      {chev === true && arrow}
    </>
  );
  const cls = cx(
    "relative flex min-w-0 items-center gap-4 text-left",
    compact ? "min-h-[72px] px-4 py-3" : "min-h-[98px] px-5 pb-4 pt-[13px]",
    selectable &&
      cx(
        "rounded-t-ctl after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:content-['']",
        selected ? "bg-signal-dim after:bg-signal" : "hover:bg-inset"
      ),
    interactive && !selectable && "rounded-ctl hover:bg-inset",
    "transition-colors duration-[var(--dur-fast)]",
    className
  );
  if (href) {
    return (
      <Link href={href} className={cls} aria-current={selectable && selected ? "true" : undefined}>
        {body}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-pressed={selectable ? selected : undefined}
        className={cls}
      >
        {body}
      </button>
    );
  }
  return <div className={cls}>{body}</div>;
}

export interface StatTileGroupProps {
  /** `StatTile`s */
  children: ReactNode;
  /** accessible name for the group: "API metrics" */
  label?: string;
  /** `none` — tiles on the page with hairline dividers (07, 10); `inset` — one sunken rounded container (11) */
  surface?: "none" | "inset";
  /** columns at ≥640px (phones get two) */
  columns?: 2 | 3 | 4;
  className?: string;
}

const COLS: Record<2 | 3 | 4, string> = {
  2: "sm:grid-cols-2",
  3: "sm:grid-cols-3",
  4: "sm:grid-cols-4",
};

/** A row of `StatTile`s with vertical hairlines between them. */
export function StatTileGroup({ children, label, surface = "none", columns = 2, className }: StatTileGroupProps) {
  return (
    <div
      role={label ? "group" : undefined}
      aria-label={label}
      className={cx(
        "grid grid-cols-2",
        COLS[columns],
        "[&>*]:relative [&>*+*]:before:absolute [&>*+*]:before:left-0 [&>*+*]:before:top-4 [&>*+*]:before:bottom-4 [&>*+*]:before:w-px [&>*+*]:before:bg-line [&>*+*]:before:content-['']",
        "max-sm:[&>*:nth-child(odd)]:before:hidden",
        surface === "inset" && "overflow-hidden rounded-card bg-inset",
        className
      )}
    >
      {children}
    </div>
  );
}
