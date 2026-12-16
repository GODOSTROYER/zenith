"use client";
/**
 * One side of the "Staging → Production" pair: a chip that opens a menu of
 * the project's environments. The source is tinted (as drawn), the target plain.
 */
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { MenuItem, Popover } from "@/components/ui/popover";
import { cx } from "@/lib/format";
import type { Environment } from "@/lib/domain/types";
import { envDisplayName } from "@/lib/view/env-recovery-compare";

export interface EnvPickerProps {
  /** "Compare from" / "Promote to" — the menu's and the trigger's accessible name */
  label: string;
  value: string | undefined;
  /** the other side: offered, but choosing it swaps the pair */
  other: string | undefined;
  environments: readonly Environment[];
  tone: "source" | "target";
  onChange(id: string): void;
}

export function EnvPicker({ label, value, other, environments, tone, onChange }: EnvPickerProps) {
  const [open, setOpen] = useState(false);
  const current = environments.find((e) => e.id === value);
  const name = current ? envDisplayName(current.name) : "Choose";
  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      label={label}
      align="start"
      width={240}
      trigger={
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`${label}: ${name}`}
          onClick={() => setOpen((o) => !o)}
          className={cx(
            "inline-flex h-8 min-w-0 max-w-[150px] items-center gap-1.5 rounded-ctl px-3 text-[14px] [@media(pointer:coarse)]:h-11",
            tone === "source"
              ? "bg-signal-dim font-medium text-signal-text hover:brightness-95"
              : "font-semibold text-ink hover:bg-inset"
          )}
        >
          <span className="min-w-0 truncate">{name}</span>
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 opacity-70" />
        </button>
      }
    >
      {environments.map((e) => (
        <MenuItem
          key={e.id}
          checked={e.id === value}
          hint={e.id === other ? "Swap" : e.deployedRevisionId ? undefined : "Nothing deployed"}
          onClick={() => {
            setOpen(false);
            if (e.id !== value) onChange(e.id);
          }}
        >
          {envDisplayName(e.name)}
        </MenuItem>
      ))}
    </Popover>
  );
}
