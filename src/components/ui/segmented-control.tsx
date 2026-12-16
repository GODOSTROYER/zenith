"use client";
import { useRef, type ReactNode } from "react";
import { cx } from "@/lib/format";

export interface SegmentedOption<T extends string = string> {
  value: T;
  label: ReactNode;
  title?: string;
  disabled?: boolean;
  /** why it's disabled — becomes the tooltip */
  disabledReason?: string;
}

export interface SegmentedControlProps<T extends string = string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** `lg`: the project bar's view tabs (05, 07) — 37px segments, 13px labels, at least 88px wide from 640px. */
  size?: "sm" | "md" | "lg";
  /** accessible name for the group */
  label?: string;
  /**
   * `outline` (default): framed track, the selected option sits on the inset fill (01 view toggle, 09 filters).
   * `raised`: inset track, the selected option is a raised card with accent text (18 Variables / Secrets).
   * `tinted`: framed track, the selected option is accent-tinted with accent text (05 view tabs, 31 role picker).
   */
  appearance?: "outline" | "raised" | "tinted";
  /** stretch to the container and share the width equally */
  block?: boolean;
  className?: string;
}

const TRACK = {
  outline: "border border-control-line bg-bg2",
  raised: "border border-control-line bg-inset",
  tinted: "border border-control-line bg-bg2",
} as const;

const SELECTED = {
  outline: "bg-inset text-ink",
  raised: "bg-bg2 text-signal-text shadow-card ring-1 ring-line",
  tinted: "bg-signal-dim text-signal-text",
} as const;

/**
 * Compact exclusive choice — view modes, stream filters, ranges.
 *
 * A radio group is one tab stop: Tab reaches the checked option, arrow keys
 * move between them (and select, as radios do). Same roving-focus contract as
 * Tabs.
 */
export function SegmentedControl<T extends string = string>({
  options,
  value,
  onChange,
  size = "md",
  label,
  appearance = "outline",
  block = false,
  className,
}: SegmentedControlProps<T>) {
  const group = useRef<HTMLDivElement>(null);

  const move = (dir: 1 | -1) => {
    const usable = options.filter((o) => !o.disabled);
    if (usable.length === 0) return;
    const at = usable.findIndex((o) => o.value === value);
    const next = usable[(at + dir + usable.length) % usable.length];
    if (!next) return;
    onChange(next.value);
    // Focus follows selection, or the arrow key would leave focus on a button
    // that is no longer the group's tab stop.
    group.current
      ?.querySelector<HTMLElement>(`[data-seg="${CSS.escape(next.value)}"]`)
      ?.focus();
  };

  // Nothing checked (a value outside the options) would leave the group
  // unreachable by Tab, so the first usable option holds the tab stop.
  const checked = options.some((o) => o.value === value && !o.disabled);
  const tabStop = checked ? value : options.find((o) => !o.disabled)?.value;

  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={label}
      className={cx(
        "ui-segments max-w-full flex-wrap items-center gap-1 rounded-ctl p-[3px]",
        block ? "flex w-full" : "inline-flex",
        TRACK[appearance],
        className
      )}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            data-seg={o.value}
            aria-checked={active}
            tabIndex={o.value === tabStop ? 0 : -1}
            disabled={o.disabled}
            title={o.disabled ? (o.disabledReason ?? "Not available here.") : o.title}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                e.preventDefault();
                move(1);
              } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                e.preventDefault();
                move(-1);
              }
            }}
            onClick={() => !o.disabled && onChange(o.value)}
            className={cx(
              "rounded-[calc(var(--r-ctl)-2px)] font-medium whitespace-nowrap",
              block && "flex-1",
              "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)]",
              size === "sm" ? "h-[26px] px-2.5 text-[13px]" : size === "lg" ? "h-[37px] px-3 text-[13px] sm:min-w-[88px] sm:px-4" : "h-8 px-3.5 text-[14px]",
              o.disabled
                ? "cursor-not-allowed text-ink-faint"
                : active
                  ? SELECTED[appearance]
                  : "text-ink-mute hover:text-ink"
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
