"use client";
/**
 * D3: the three-way choice of how Zenith runs an environment — Manual,
 * Zenith-managed (your cloud) or Fully Zenith-managed — with the trade-offs and
 * prerequisites of each in plain language.
 *
 * Two ways to use it:
 * - as a form field (`onSelect`): it only reports the choice, e.g. in the
 *   new-environment form, and the surrounding action stores it;
 * - bound to an environment (`environment` + `projectId`): picking a mode opens
 *   the plan-first confirm for `env.setManagementMode`, so the plan says what
 *   the choice means before anything is saved.
 *
 * The sentences come from `@/lib/domain/management-modes`, the same module the
 * server plan reads, so the card and the plan never disagree.
 */
import { useRef, useState, type KeyboardEvent } from "react";
import { Check } from "lucide-react";
import type { ManagementMode } from "@/lib/domain/types";
import { MANAGEMENT_MODES, MANAGEMENT_MODE_ORDER } from "@/lib/domain/management-modes";
import { ActionConfirm } from "@/components/screens/action-confirm";
import { Chip } from "@/components/ui/chip";
import { cx } from "@/lib/format";

/** "Mode: Manual" or "Mode not chosen", for headers and lists. */
export function ManagementModeBadge({ mode, className }: { mode: ManagementMode | undefined; className?: string }) {
  if (!mode)
    return (
      <Chip tone="warn" className={className} title="Choose Manual, Zenith-managed or Fully Zenith-managed on the Deploys page.">
        Mode not chosen
      </Chip>
    );
  const info = MANAGEMENT_MODES[mode];
  return (
    <Chip tone={mode === "manual" ? "neutral" : "signal"} className={className} title={info.summary}>
      Mode: {info.short}
    </Chip>
  );
}

export interface ManagementModeSelectorProps {
  /** the mode currently chosen (highlighted); undefined = not chosen yet */
  value: ManagementMode | undefined;
  /** form mode: report the choice and do nothing else */
  onSelect?: (mode: ManagementMode) => void;
  /** action mode: the environment whose mode `env.setManagementMode` changes */
  environment?: { id: string; name: string };
  projectId?: string;
  /** after the action ran (action mode) */
  onChanged?: (mode: ManagementMode) => void;
  /** why this caller cannot change the mode; disables every choice */
  disabledReason?: string;
  /** accessible name of the group */
  label?: string;
  /** a stable prefix for element ids when several selectors share a page */
  idPrefix?: string;
  className?: string;
}

export function ManagementModeSelector({
  value,
  onSelect,
  environment,
  projectId,
  onChanged,
  disabledReason,
  label = "How Zenith runs this environment",
  idPrefix = "mode",
  className,
}: ManagementModeSelectorProps) {
  const [pending, setPending] = useState<ManagementMode | null>(null);
  const group = useRef<HTMLDivElement>(null);
  const formMode = !!onSelect;
  const disabled = !!disabledReason;

  const choose = (mode: ManagementMode) => {
    if (disabled) return;
    if (onSelect) onSelect(mode);
    else if (environment && mode !== value) setPending(mode);
  };

  const focusIndex = value ? MANAGEMENT_MODE_ORDER.indexOf(value) : 0;
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, at: number) => {
    const forward = event.key === "ArrowDown" || event.key === "ArrowRight";
    const back = event.key === "ArrowUp" || event.key === "ArrowLeft";
    if (!forward && !back) return;
    event.preventDefault();
    const next = (at + (forward ? 1 : -1) + MANAGEMENT_MODE_ORDER.length) % MANAGEMENT_MODE_ORDER.length;
    group.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
    // A radio group selects on arrow keys; bound to an action, that would open a
    // confirm per key press, so there the arrows only move focus.
    if (formMode) choose(MANAGEMENT_MODE_ORDER[next]);
  };

  return (
    <div className={className}>
      <div
        ref={group}
        role="radiogroup"
        aria-label={label}
        aria-disabled={disabled || undefined}
        aria-describedby={disabled ? `${idPrefix}-disabled` : undefined}
        className="grid gap-2 lg:grid-cols-3"
      >
        {MANAGEMENT_MODE_ORDER.map((mode, at) => {
          const info = MANAGEMENT_MODES[mode];
          const checked = value === mode;
          return (
            <button
              key={mode}
              type="button"
              role="radio"
              id={`${idPrefix}-${mode}`}
              aria-checked={checked}
              aria-labelledby={`${idPrefix}-${mode}-title`}
              aria-describedby={`${idPrefix}-${mode}-summary`}
              aria-disabled={disabled || undefined}
              tabIndex={at === focusIndex ? 0 : -1}
              data-mode={mode}
              onClick={() => choose(mode)}
              onKeyDown={(event) => onKeyDown(event, at)}
              className={cx(
                "block w-full min-w-0 rounded-card border p-4 text-left transition-colors duration-[var(--dur-fast)]",
                checked ? "border-signal bg-signal-dim" : "border-line bg-bg2",
                disabled ? "cursor-not-allowed opacity-80" : !checked && "hover:border-line-strong"
              )}
            >
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span id={`${idPrefix}-${mode}-title`} className="font-medium text-ink">{info.title}</span>
                {checked && (
                  <Chip tone="signal" icon={<Check className="h-3 w-3" aria-hidden="true" />}>
                    Current
                  </Chip>
                )}
              </span>
              <span id={`${idPrefix}-${mode}-summary`} className="mt-1.5 block text-[13px] leading-relaxed text-ink-mute">
                {info.summary}
              </span>
              <span className="mt-3 block text-[12px] font-medium text-ink">Trade-offs</span>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-[12px] leading-relaxed text-ink-mute">
                {info.tradeoffs.map((t) => <li key={t}>{t}</li>)}
              </ul>
              <span className="mt-3 block text-[12px] font-medium text-ink">You need</span>
              <ul className="mt-1 list-disc space-y-1 pl-4 text-[12px] leading-relaxed text-ink-mute" data-prerequisites={mode}>
                {info.prerequisites.map((p) => <li key={p}>{p}</li>)}
              </ul>
            </button>
          );
        })}
      </div>
      {disabled && (
        <p id={`${idPrefix}-disabled`} className="mt-2 text-[12px] text-ink-faint">{disabledReason}</p>
      )}

      {pending && environment && (
        <ActionConfirm
          open
          onClose={() => setPending(null)}
          actionId="env.setManagementMode"
          input={{ environmentId: environment.id, mode: pending }}
          scope={{ projectId, environmentId: environment.id }}
          title={`Run ${environment.name} as ${MANAGEMENT_MODES[pending].title}`}
          confirmLabel="Choose this mode"
          onDone={() => {
            const chosen = pending;
            setPending(null);
            onChanged?.(chosen);
          }}
        />
      )}
    </div>
  );
}
