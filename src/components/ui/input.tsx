"use client";
import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";
import { cx } from "@/lib/format";
import { useFieldProps } from "./field";

export interface InputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "prefix"> {
  /** leading adornment (icon or unit) */
  prefix?: ReactNode;
  /** trailing adornment (unit, key hint) */
  suffix?: ReactNode;
  mono?: boolean;
}

/** Comfortable text input. Inside a `<Field>` it picks up label and error wiring. */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { prefix, suffix, mono = false, className, id, ...rest },
  ref
) {
  const f = useFieldProps(id, rest);
  return (
    <div
      className={cx(
        "ui-input flex h-10 min-w-0 items-center gap-2 rounded-ctl border bg-bg2 px-3",
        "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)]",
        f.invalid ? "border-err" : "border-control-line hover:border-line-strong",
        rest.disabled && "opacity-55",
        className
      )}
    >
      {prefix && <span className="flex shrink-0 items-center text-ink-mute">{prefix}</span>}
      <input
        {...rest}
        ref={ref}
        id={f.id}
        aria-describedby={f["aria-describedby"]}
        aria-labelledby={f["aria-labelledby"]}
        aria-invalid={f["aria-invalid"]}
        aria-required={f["aria-required"]}
        className={cx(
          "min-w-0 flex-1 bg-transparent text-[14px] text-ink outline-none",
          "placeholder:text-ink-faint disabled:cursor-not-allowed",
          mono && "font-mono text-[13px]"
        )}
      />
      {suffix && <span className="flex shrink-0 items-center text-[12px] text-ink-faint">{suffix}</span>}
    </div>
  );
});
