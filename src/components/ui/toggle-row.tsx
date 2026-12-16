"use client";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { cx } from "@/lib/format";
import { Switch } from "./switch";

export interface ToggleRowProps {
  /** the setting's name; also the switch's accessible name */
  title: string;
  /** one line of help under the title */
  description?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** a word before the switch, e.g. "On" / "Off" / "Locked" (31) */
  stateLabel?: ReactNode;
  disabled?: boolean;
  /** required when disabled — why, shown as the switch's tooltip and under the help */
  disabledReason?: string;
  /** hairline above the row (19's Autoscaling sits between ruled sections) */
  divider?: boolean;
  id?: string;
  className?: string;
}

/** Title + help + optional state word + `Switch` (17, 19, 31). The switch applies immediately. */
export function ToggleRow({
  title,
  description,
  checked,
  onChange,
  stateLabel,
  disabled = false,
  disabledReason,
  divider = false,
  id,
  className,
}: ToggleRowProps) {
  const base = useId();
  const switchId = id ?? `${base}-switch`;
  const descId = `${base}-desc`;
  const reasonId = `${base}-reason`;
  const describedBy = [description != null ? descId : null, disabled && disabledReason ? reasonId : null]
    .filter(Boolean)
    .join(" ");
  // `Switch` takes its description only from a surrounding `Field`; set it on
  // the rendered switch instead of widening the Switch API.
  const wrap = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = wrap.current?.querySelector('[role="switch"]');
    if (!el) return;
    if (describedBy) el.setAttribute("aria-describedby", describedBy);
    else el.removeAttribute("aria-describedby");
  }, [describedBy]);
  return (
    <div
      className={cx(
        "flex min-w-0 items-center justify-between gap-4 py-2.5",
        divider && "border-t border-line",
        className
      )}
    >
      <div className="min-w-0">
        <label htmlFor={switchId} className="block text-[14.5px] font-medium leading-5 text-ink">
          {title}
        </label>
        {description != null && (
          <p id={descId} className="mt-0.5 text-[13.5px] leading-5 text-ink-mute">
            {description}
          </p>
        )}
        {disabled && disabledReason && (
          <p id={reasonId} className="mt-0.5 text-[12.5px] leading-5 text-ink-faint">
            {disabledReason}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2.5">
        {stateLabel != null && (
          <span aria-hidden="true" className="text-[13px] text-ink-mute">
            {stateLabel}
          </span>
        )}
        <span ref={wrap} className="inline-flex">
          <Switch
            id={switchId}
            checked={checked}
            onChange={onChange}
            disabled={disabled}
            disabledReason={disabledReason}
          />
        </span>
      </div>
    </div>
  );
}
