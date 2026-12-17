import type { ReactNode } from "react";
import { GimbalMark } from "@/components/marks/gimbal-mark";
import { cx } from "@/lib/format";

export interface GimbalNoteCardProps {
  /** Gimbal's note: one or two sentences, from deterministic rules — never a model */
  children: ReactNode;
  /** heading beside the mark; "Gimbal" as drawn */
  heading?: ReactNode;
  /** a provenance line under the text, e.g. the ExampleDataChip or "Rule-based" */
  meta?: ReactNode;
  /** trailing actions row: "Run again" · "How it works" (62) */
  actions?: ReactNode;
  className?: string;
}

/**
 * The block-style Gimbal note (62 Simulation results, 28 Gimbal's assessment):
 * the ∞ mark and a "Gimbal" heading over the note, with an optional row of
 * links. The one-line variant is `GimbalNote` in `components/screens`.
 */
export function GimbalNoteCard({ children, heading = "Gimbal", meta, actions, className }: GimbalNoteCardProps) {
  return (
    <section className={cx("min-w-0", className)} aria-label={typeof heading === "string" ? heading : "Gimbal"}>
      <h3 className="flex items-center gap-2.5 text-[15px] font-semibold leading-6 text-ink">
        <GimbalMark size={22} />
        {heading}
      </h3>
      <div className="mt-2 text-[14px] leading-[21px] text-ink-mute">{children}</div>
      {meta && <div className="mt-2">{meta}</div>}
      {actions && <div className="mt-4 flex flex-wrap items-center justify-between gap-3">{actions}</div>}
    </section>
  );
}
