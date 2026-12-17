"use client";
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { cx } from "@/lib/format";

export type ButtonVariant = "primary" | "quiet" | "ghost" | "danger" | "link" | "soft";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** swaps the label for a spinner without changing the button's width */
  busy?: boolean;
  /** required by product law when `disabled`: says why, shown as a tooltip */
  disabledReason?: string;
  icon?: ReactNode;
  /** stretch to the container width */
  block?: boolean;
  /** `link` only: a trailing arrow, as the design draws "View incident →" */
  arrow?: boolean;
}

/*
 * primary: the one orange action, dark text on the fill (both themes).
 * quiet:   white / card surface with a control edge — every secondary action.
 * ghost:   no frame until hovered — toolbars, icon buttons, dismiss.
 * danger:  destructive confirmation.
 * link:    accent text with an optional trailing arrow, no box.
 * soft:    inset fill, no edge — small helper actions (03 "Suggest a name").
 */
const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-signal text-on-signal font-semibold border border-transparent enabled:hover:bg-signal-strong",
  quiet:
    "bg-bg2 text-ink font-semibold border border-control-line enabled:hover:bg-inset enabled:hover:border-line-strong",
  ghost:
    "bg-transparent text-ink-mute font-medium border border-transparent enabled:hover:bg-inset enabled:hover:text-ink",
  soft:
    "bg-inset text-ink font-medium border border-transparent enabled:hover:border-control-line",
  danger:
    "bg-err text-on-danger font-semibold border border-transparent enabled:hover:brightness-110",
  link:
    "bg-transparent text-signal-text font-semibold border border-transparent !px-0 !h-auto min-h-6 " +
    "enabled:hover:underline underline-offset-4",
};

/** A disabled primary reads as unavailable, not as a faded orange (03 "Create project"). */
const PRIMARY_DISABLED = "bg-inset text-ink-faint font-semibold border border-transparent";

const SIZES: Record<ButtonSize, string> = {
  sm: "h-8 px-2.5 text-[13px]",
  md: "h-10 px-4 text-[14px]",
  lg: "h-11 px-5 text-[14px]",
};

const GAPS: Record<ButtonSize, string> = { sm: "gap-1.5", md: "gap-2", lg: "gap-2" };

function Spinner() {
  return (
    <svg
      className="h-3.5 w-3.5 animate-spin"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path
        d="M14.5 8a6.5 6.5 0 0 0-6.5-6.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** The one button. Disabled buttons always explain themselves via `disabledReason`. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = "quiet",
    size = "md",
    busy = false,
    disabled = false,
    disabledReason,
    icon,
    block = false,
    arrow = false,
    className,
    children,
    title,
    type = "button",
    ...rest
  },
  ref
) {
  const isDisabled = disabled || busy;
  const tip = busy
    ? (title ?? "Working…")
    : disabled
      ? (disabledReason ??
        title ??
        "Unavailable right now — nothing here to act on yet.")
      : title;

  return (
    <button
      {...rest}
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-disabled={isDisabled || undefined}
      aria-busy={busy || undefined}
      title={tip}
      className={cx(
        "ui-button relative inline-flex items-center justify-center rounded-ctl whitespace-nowrap",
        "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)]",
        "disabled:cursor-not-allowed",
        disabled && !busy && variant !== "primary" && "opacity-55",
        SIZES[size],
        variant === "primary" && disabled && !busy ? PRIMARY_DISABLED : VARIANTS[variant],
        block && "w-full",
        className
      )}
    >
      <span className={cx("inline-flex items-center", GAPS[size], busy && "opacity-0")}>
        {icon}
        {children}
        {arrow && variant === "link" && <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
      </span>
      {busy && (
        <span className="absolute inset-0 grid place-items-center">
          <Spinner />
        </span>
      )}
    </button>
  );
});
