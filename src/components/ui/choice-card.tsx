"use client";
import {
  Children,
  createContext,
  isValidElement,
  useContext,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Check } from "lucide-react";
import { cx } from "@/lib/format";

export type ChoiceIndicator = "check" | "radio";
export type ChoiceLayout = "grid" | "stack" | "list";

interface ChoiceCtx {
  value: string | null;
  select: (value: string) => void;
  indicator: ChoiceIndicator;
  layout: ChoiceLayout;
  disabled: boolean;
  /** the card that holds the tab stop while nothing is selected */
  firstValue: string | null;
}

const ChoiceContext = createContext<ChoiceCtx | null>(null);

export interface ChoiceGroupProps {
  /** the selected card's `value`, or null for none */
  value: string | null;
  onChange: (value: string) => void;
  /** accessible name of the radiogroup (or use `labelledBy`) */
  label?: string;
  /** id of a visible heading naming the group */
  labelledBy?: string;
  /**
   * `grid` — side-by-side cards (19 Size per instance; set `columns`);
   * `stack` — separate cards in a column (29 recovery options);
   * `list` — one bordered list with hairlines between rows (41 domain choice).
   */
  layout?: ChoiceLayout;
  /** grid columns at ≥640px; phones always stack */
  columns?: 2 | 3;
  /** `check` — a tick on the selected card (19); `radio` — a radio circle on every card (29, 41) */
  indicator?: ChoiceIndicator;
  disabled?: boolean;
  /** `ChoiceCard`s */
  children: ReactNode;
  className?: string;
}

/**
 * Radiogroup of `ChoiceCard`s. One tab stop; arrow keys move and select,
 * Home/End jump, disabled cards are skipped.
 */
export function ChoiceGroup({
  value,
  onChange,
  label,
  labelledBy,
  layout = "stack",
  columns = 2,
  indicator = "radio",
  disabled = false,
  children,
  className,
}: ChoiceGroupProps) {
  const ref = useRef<HTMLDivElement>(null);
  const radios = () =>
    Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? []).filter(
      (el) => el.getAttribute("aria-disabled") !== "true"
    );
  const cards = Children.toArray(children);
  const hasSelected = cards.some(
    (child) => isValidElement<{ value?: unknown }>(child) && child.props.value === value
  );
  const first = cards.find(
    (child) =>
      isValidElement<{ value?: unknown; disabled?: boolean }>(child) &&
      typeof child.props.value === "string" &&
      !child.props.disabled
  );
  const firstValue = hasSelected ? null : isValidElement<{ value: string }>(first) ? first.props.value : null;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = radios();
    if (items.length === 0) return;
    const current = items.findIndex((el) => el === document.activeElement);
    let next = -1;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") next = (current + 1) % items.length;
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft")
      next = (current - 1 + items.length) % items.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const target = items[next];
    target.focus();
    if (target.dataset.value != null) onChange(target.dataset.value);
  };

  return (
    <ChoiceContext.Provider
      value={{ value, select: onChange, indicator, layout, disabled, firstValue }}
    >
      <div
        ref={ref}
        role="radiogroup"
        aria-label={label}
        aria-labelledby={labelledBy}
        aria-disabled={disabled || undefined}
        onKeyDown={onKeyDown}
        className={cx(
          layout === "grid" && cx("grid grid-cols-1 gap-2.5", columns === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2"),
          layout === "stack" && "flex flex-col gap-2.5",
          layout === "list" &&
            "flex flex-col overflow-hidden rounded-card border border-control-line [&>*+*]:border-t [&>*+*]:border-line",
          className
        )}
      >
        {children}
      </div>
    </ChoiceContext.Provider>
  );
}

export interface ChoiceCardProps {
  /** the value reported to `ChoiceGroup.onChange` */
  value: string;
  /** "1 vCPU", "Scale the API", "example.com" */
  title: ReactNode;
  /** second line: "1 GB memory", "Root domain" */
  description?: ReactNode;
  /** accent word after the title: "Suggested" */
  badge?: ReactNode;
  /** right-aligned value before the indicator: "+$8/mo" */
  trailing?: ReactNode;
  /** 16px leading icon (29) */
  icon?: ReactNode;
  disabled?: boolean;
  /** required when disabled — why, shown as a tooltip and to assistive tech */
  disabledReason?: string;
  className?: string;
}

/** One selectable card: accent border + tint and a tick or filled radio when selected. */
export function ChoiceCard({
  value,
  title,
  description,
  badge,
  trailing,
  icon,
  disabled: own = false,
  disabledReason,
  className,
}: ChoiceCardProps) {
  const ctx = useContext(ChoiceContext);
  if (!ctx) throw new Error("ChoiceCard must be rendered inside a ChoiceGroup.");
  const selected = ctx.value === value;
  const disabled = own || ctx.disabled;
  // Roving tab stop: the selected card, or the first enabled one when nothing is selected.
  const tabbable = !disabled && (selected || ctx.firstValue === value);
  const list = ctx.layout === "list";
  return (
    <div
      role="radio"
      aria-checked={selected}
      aria-disabled={disabled || undefined}
      data-value={value}
      tabIndex={disabled ? -1 : tabbable ? 0 : -1}
      title={disabled ? disabledReason : undefined}
      onClick={() => !disabled && ctx.select(value)}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          ctx.select(value);
        }
      }}
      className={cx(
        "group relative flex min-h-16 min-w-0 cursor-pointer items-center text-left",
        "transition-colors duration-[var(--dur-fast)] focus-visible:z-10",
        list
          ? // 41: the ring is drawn inside the row, since the list clips its children
            cx(
              selected ? "bg-signal-dim" : "hover:bg-inset",
              "gap-3 px-3.5 py-[18px] focus-visible:rounded-none! focus-visible:outline-offset-[-2px]!"
            )
          : cx(
              "gap-3.5 rounded-card border px-4 py-3 focus-visible:rounded-card!",
              selected ? "border-signal bg-signal-dim" : "border-control-line bg-bg2 hover:border-line-strong"
            ),
        disabled && "cursor-not-allowed opacity-55",
        className
      )}
    >
      {ctx.indicator === "radio" && list && <Radio on={selected} />}
      {icon && (
        <span
          aria-hidden="true"
          className={cx(
            "inline-flex shrink-0 [&_svg]:h-4 [&_svg]:w-4",
            selected ? "text-signal-text" : "text-ink"
          )}
        >
          {icon}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="min-w-0 truncate text-[14.5px] font-semibold leading-5 text-ink">{title}</span>
          {badge != null && (
            <span className="shrink-0 text-[12px] font-semibold text-signal-text">{badge}</span>
          )}
        </span>
        {description != null && (
          <span className="min-w-0 text-[13px] leading-[18px] text-ink-mute">{description}</span>
        )}
      </span>
      {trailing != null && (
        <span className="shrink-0 text-[13px] font-medium text-ink">{trailing}</span>
      )}
      {ctx.indicator === "radio" && !list && <Radio on={selected} />}
      {ctx.indicator === "check" && (
        <Check
          aria-hidden="true"
          className={cx("h-4 w-4 shrink-0 text-signal-text", !selected && "invisible")}
        />
      )}
      {disabled && disabledReason && <span className="sr-only">{disabledReason}</span>}
    </div>
  );
}

function Radio({ on }: { on: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border bg-bg2",
        // the empty ring carries the "this is a choice" cue, so it keeps 3:1 (F-kit item 8)
        on ? "border-signal" : "border-ink-faint"
      )}
    >
      {on && <span className="h-2 w-2 rounded-full bg-signal" />}
    </span>
  );
}
