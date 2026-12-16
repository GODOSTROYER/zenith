"use client";
import type { KeyboardEvent } from "react";
import { Minus, Plus } from "lucide-react";
import { cx } from "@/lib/format";

export interface StepperProps {
  value: number;
  onChange: (value: number) => void;
  /** accessible name: "Instances" */
  label: string;
  min?: number;
  max?: number;
  step?: number;
  /** how the value reads, visibly and to assistive tech: `(n) => \`${n} GB\`` */
  format?: (value: number) => string;
  disabled?: boolean;
  /** required when disabled — explains why, as a tooltip */
  disabledReason?: string;
  className?: string;
}

/** Clamp `value` into `[min, max]` and snap it to whole `step`s from `min`. */
export function clampStep(value: number, min: number, max: number, step: number): number {
  const lo = Number.isFinite(min) ? min : -Infinity;
  const hi = Number.isFinite(max) ? max : Infinity;
  const base = Number.isFinite(lo) ? lo : 0;
  const snapped = step > 0 ? base + Math.round((value - base) / step) * step : value;
  return Math.min(hi, Math.max(lo, Number.parseFloat(snapped.toPrecision(12))));
}

const BUTTON =
  "inline-flex h-full w-10 items-center justify-center text-ink hover:bg-inset disabled:cursor-not-allowed disabled:text-ink-faint disabled:hover:bg-transparent [@media(pointer:coarse)]:w-11";

/**
 * − value + (19 Instances). The value is a `spinbutton`: arrow keys step,
 * Page Up/Down step by ten, Home/End jump to the bounds.
 */
export function Stepper({
  value,
  onChange,
  label,
  min = 0,
  max = Infinity,
  step = 1,
  format = String,
  disabled = false,
  disabledReason,
  className,
}: StepperProps) {
  const set = (next: number) => {
    const v = clampStep(next, min, max, step);
    if (v !== value) onChange(v);
  };
  const atMin = value <= min;
  const atMax = value >= max;
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const moves: Record<string, () => void> = {
      ArrowUp: () => set(value + step),
      ArrowRight: () => set(value + step),
      ArrowDown: () => set(value - step),
      ArrowLeft: () => set(value - step),
      PageUp: () => set(value + step * 10),
      PageDown: () => set(value - step * 10),
      Home: () => Number.isFinite(min) && set(min),
      End: () => Number.isFinite(max) && set(max),
    };
    const move = moves[e.key];
    if (!move) return;
    e.preventDefault();
    move();
  };
  const text = format(value);
  return (
    <div
      role="group"
      aria-label={label}
      title={disabled ? (disabledReason ?? "Locked.") : undefined}
      className={cx(
        "inline-flex h-[38px] w-[132px] shrink-0 items-stretch overflow-hidden rounded-ctl border border-control-line bg-bg2 [@media(pointer:coarse)]:h-11",
        // the box clips its children, so the focused value rings the whole stepper instead (F-kit item 8)
        "has-focus-visible:border-focus has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus has-focus-visible:outline-solid",
        disabled && "opacity-55",
        className
      )}
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Decrease ${label.toLowerCase()}`}
        disabled={disabled || atMin}
        onClick={() => set(value - step)}
        className={BUTTON}
      >
        <Minus aria-hidden="true" className="h-4 w-4" />
      </button>
      <div
        role="spinbutton"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuenow={value}
        aria-valuetext={text}
        aria-valuemin={Number.isFinite(min) ? min : undefined}
        aria-valuemax={Number.isFinite(max) ? max : undefined}
        aria-disabled={disabled || undefined}
        onKeyDown={onKey}
        className="flex min-w-0 flex-1 items-center justify-center text-[14px] font-medium tabular-nums text-ink focus-visible:outline-none!"
      >
        {text}
      </div>
      <button
        type="button"
        tabIndex={-1}
        aria-label={`Increase ${label.toLowerCase()}`}
        disabled={disabled || atMax}
        onClick={() => set(value + step)}
        className={BUTTON}
      >
        <Plus aria-hidden="true" className="h-4 w-4" />
      </button>
    </div>
  );
}
