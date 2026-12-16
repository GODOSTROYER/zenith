import type { ReactNode } from "react";
import { GimbalMark } from "@/components/marks/gimbal-mark";
import { cx } from "@/lib/format";

export interface GimbalNoteProps {
  /** one sentence: "Gimbal follows the same permissions." */
  children: ReactNode;
  className?: string;
}

/** A one-line note in Gimbal's voice, led by its mark (32, 34, 43). Not a control — just guidance. */
export function GimbalNote({ children, className }: GimbalNoteProps) {
  return (
    <p className={cx("flex min-w-0 items-start gap-2.5 text-[13px] leading-5 text-ink-mute", className)}>
      <span className="mt-px inline-flex shrink-0" aria-hidden="true">
        <GimbalMark size={20} />
      </span>
      <span className="min-w-0">{children}</span>
    </p>
  );
}
