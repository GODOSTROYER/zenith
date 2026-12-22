"use client";
import { useId } from "react";
import type { ManagementMode } from "@/lib/domain/types";
import { MANAGEMENT_MODE_ORDER } from "@/lib/domain/management-modes";
import { cx } from "@/lib/format";

type Choice = ManagementMode | "later";
const choices: Record<Choice, { label: string; description: string }> = {
  later: { label: "Decide later", description: "Save without a deployment mode." },
  manual: { label: "Manual export", description: "You review and run the configuration." },
  zenith_managed: { label: "Zenith runs in your cloud", description: "Your connected account owns the resources." },
  fully_managed: { label: "Zenith-hosted", description: "Choose Zenith as the hosting provider." },
};

/** A draft preference, not an action or billable commitment. Native radios
 * provide normal Tab / Arrow / Space behavior including in forced colors.
 * The parent supplies the exact eligible set from the current target policy.
 */
export function NewEnvironmentMode({ value, onChange, options = [] }: {
  value?: ManagementMode;
  onChange: (value: ManagementMode | undefined) => void;
  options?: readonly ManagementMode[];
}) {
  const id = useId();
  const available = MANAGEMENT_MODE_ORDER.filter(mode => options.includes(mode));
  const stale = !!value && !available.includes(value);
  const shown: Choice[] = ["later", ...available, ...(stale ? [value] : [])];
  return (
    <fieldset role="radiogroup" aria-label="How Zenith runs the new environment"
      aria-invalid={stale || undefined} aria-describedby={stale ? id + "-unavailable" : undefined}>
      <legend className="sr-only">How Zenith runs the new environment</legend>
      <div className="grid gap-2 md:grid-cols-2">
        {shown.map(choice => {
          const selected = (value ?? "later") === choice;
          const disabled = stale && choice === value;
          const name = choices[choice];
          return (
            <label key={choice} className={cx(
              "flex min-h-11 items-start gap-2.5 rounded-ctl border px-3 py-2",
              "focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus",
              disabled ? "border-line bg-inset" : selected ? "border-control-line bg-bg2" : "border-line hover:bg-bg2",
            )}>
              <input type="radio" name={id + "-mode"} id={id + "-" + choice}
                value={choice} data-mode={choice} checked={selected} disabled={disabled}
                aria-labelledby={id + "-" + choice + "-label"} aria-describedby={id + "-" + choice + "-help"}
                onChange={() => { if (!disabled) onChange(choice === "later" ? undefined : choice); }}
                className="mt-1 h-4 w-4 shrink-0 accent-signal" />
              <span className="min-w-0">
                <span id={id + "-" + choice + "-label"} className="block text-[13px] font-medium text-ink">{name.label}</span>
                <span id={id + "-" + choice + "-help"} className="block text-xs text-ink-mute">
                  {disabled ? "Unavailable for this target." : name.description}
                </span>
              </span>
            </label>
          );
        })}
      </div>
      {stale && <p id={id + "-unavailable"} className="mt-2 text-xs text-warn">
        This mode is unavailable for the selected target. Choose another mode or decide later.
      </p>}
    </fieldset>
  );
}
