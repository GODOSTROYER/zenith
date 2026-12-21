"use client";
/**
 * A compact three-way choice of how Zenith runs the environment a cloud is
 * picked for. It only reports the choice; `env.setTarget` records it and its
 * plan says what the mode still needs. Sentences come from the shared
 * `@/lib/domain/management-modes`, the module the server plan reads.
 */
import type { ManagementMode } from "@/lib/domain/types";
import { MANAGEMENT_MODES, MANAGEMENT_MODE_ORDER } from "@/lib/domain/management-modes";
import { cx } from "@/lib/format";

export function ManagementModeChoice({ value, onChange, name = "management-mode" }: { value: ManagementMode; onChange: (mode: ManagementMode) => void; name?: string }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-ink">How should Zenith run it?</legend>
      <div className="grid gap-2 md:grid-cols-3">
        {MANAGEMENT_MODE_ORDER.map((mode) => {
          const info = MANAGEMENT_MODES[mode];
          const checked = value === mode;
          return (
            <label key={mode} className={cx("flex cursor-pointer gap-2 rounded-card border p-3 text-[13px]", checked ? "border-signal bg-bg2" : "border-line")}>
              <input type="radio" name={name} value={mode} checked={checked} onChange={() => onChange(mode)} className="mt-0.5" />
              <span className="space-y-1">
                <span className="block font-medium text-ink">{info.title}</span>
                <span className="block text-ink-mute">{info.summary}</span>
                <span className="block text-[12px] text-ink-faint">Needs: {info.prerequisites.join(" ")}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
