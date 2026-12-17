"use client";
import { useId, useRef, type KeyboardEvent } from "react";
import Link from "next/link";
import { CornerDownLeft, Github } from "lucide-react";
import { GimbalMark } from "@/components/marks/gimbal-mark";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { cx } from "@/lib/format";
import type { GimbalState } from "./glyph";

export const EXAMPLE_GOALS = [
  "Add a redis cache and bind it to web, then deploy to staging",
  "Set a $100 budget on staging and fix the security findings",
  "Investigate the failed deployment",
];

export interface CommandBarProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  busy?: boolean;
  /** the run's workflow state, carried on the field for styling hooks */
  gimbalState?: GimbalState | null;
  /** set when the field cannot be submitted; becomes the button's tooltip */
  disabledReason?: string;
  showExamples?: boolean;
  /** goals offered under "Example requests"; defaults to `EXAMPLE_GOALS` */
  examples?: readonly string[];
  repositoryHref?: string;
  /** the visible label above the field */
  label?: string;
  submitLabel?: "Plan" | "Ask";
  /** focus the field on mount (the panel opens straight into it) */
  autoFocus?: boolean;
}

/** Gimbal's one input. Enter plans; nothing here executes. */
export function CommandBar({
  value,
  onChange,
  onSubmit,
  busy,
  gimbalState = null,
  disabledReason,
  showExamples = true,
  examples = EXAMPLE_GOALS,
  repositoryHref,
  label = "Your goal",
  submitLabel = "Plan",
  autoFocus = false,
}: CommandBarProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const id = `${useId()}-gimbal-goal`;

  const keyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (value.trim() && !disabledReason && !busy) onSubmit();
    }
  };

  const fill = (goal: string) => {
    onChange(goal);
    ref.current?.focus();
  };

  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-[14px] font-semibold text-ink">{label}</label>
      <div
        data-gimbal-state={gimbalState ?? "neutral"}
        className={cx(
          "flex flex-wrap items-start gap-3 rounded-card border border-control-line bg-bg2 px-3.5 py-3",
          "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)]",
          "hover:border-line-strong focus-within:border-signal"
        )}
      >
        <span className="mt-[3px]" aria-hidden="true">
          <GimbalMark size={20} />
        </span>
        <textarea
          id={id}
          ref={ref}
          rows={2}
          value={value}
          spellCheck={false}
          // The panel opens to type a goal; nothing else competes for focus there.
          autoFocus={autoFocus}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={keyDown}
          placeholder="Tell Gimbal what you want…"
          className={cx(
            "min-w-[160px] flex-1 resize-y bg-transparent font-sans text-[14px] leading-6 text-ink outline-none",
            "placeholder:font-sans placeholder:text-[14px] placeholder:text-ink-faint"
          )}
        />
        <div className="flex shrink-0 flex-col items-end gap-2">
          <Button
            variant="primary"
            size="sm"
            onClick={onSubmit}
            busy={busy}
            disabled={Boolean(disabledReason) || !value.trim()}
            disabledReason={disabledReason ?? "Describe what you want first — Gimbal plans from a goal."}
            icon={<CornerDownLeft className="h-3.5 w-3.5" aria-hidden="true" />}
          >
            {submitLabel}
          </Button>
          <span className="hidden items-center gap-1 text-[12px] text-ink-faint sm:flex">
            <Kbd>Enter</Kbd> to {submitLabel.toLowerCase()}
          </span>
        </div>
      </div>

      {repositoryHref && (
        <Link
          href={repositoryHref}
          className="mt-3 inline-flex min-h-9 items-center gap-2 rounded-ctl border border-control-line px-3 text-[13px] font-medium text-signal-text hover:bg-inset"
        >
          <Github size={14} aria-hidden="true" />
          Attach repository to Gimbal
        </Link>
      )}

      {showExamples && examples.length > 0 && (
        <details className="mt-3 text-[13px] text-ink-mute">
          <summary className="min-h-8 cursor-pointer py-1">Example requests</summary>
          <div className="mt-1 flex flex-col items-start gap-1">
            {examples.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => fill(g)}
                className={cx(
                  "min-h-8 rounded-ctl px-3 py-1 text-left text-[13px] text-ink-mute",
                  "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)]",
                  "hover:bg-inset hover:text-ink"
                )}
              >
                {g}
              </button>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
