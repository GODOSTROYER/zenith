"use client";
import { cx } from "@/lib/format";
import { useFieldProps } from "./field";

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** required when disabled — explains why, as a tooltip */
  disabledReason?: string;
  /** accessible name when there is no surrounding `<Field>` */
  label?: string;
  /** ids of elements describing the switch; merged with a surrounding `<Field>`'s help */
  "aria-describedby"?: string;
  id?: string;
  className?: string;
}

/** Boolean toggle. Applies immediately — never pair it with a Save button. */
export function Switch({
  checked,
  onChange,
  disabled = false,
  disabledReason,
  label,
  "aria-describedby": describedBy,
  id,
  className,
}: SwitchProps) {
  const f = useFieldProps(id, { "aria-label": label, "aria-describedby": describedBy });
  return (
    <button
      type="button"
      role="switch"
      id={f.id}
      aria-checked={checked}
      aria-label={label}
      aria-describedby={f["aria-describedby"]}
      aria-labelledby={f["aria-labelledby"]}
      disabled={disabled}
      title={disabled ? (disabledReason ?? "Locked by policy.") : undefined}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative inline-flex h-[22px] w-[38px] shrink-0 items-center justify-center rounded-full [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11",
        disabled && "cursor-not-allowed opacity-55",
        className
      )}
    >
      <span
        aria-hidden="true"
        className={cx(
          "relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)]",
          checked ? "bg-signal" : "bg-line-strong"
        )}
      >
        <span className={cx(
          "absolute h-[18px] w-[18px] rounded-full bg-bg0 shadow-card transition-transform duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)]",
          checked ? "translate-x-[18px]" : "translate-x-[2px]"
        )} />
      </span>
    </button>
  );
}
