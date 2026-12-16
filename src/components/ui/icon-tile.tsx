import type { ReactNode } from "react";
import { cx } from "@/lib/format";

export type IconTileTone = "neutral" | "outline" | "signal";
export type IconTileSize = 28 | 36 | 40 | 46;

export interface IconTileProps {
  /** the mark or icon; size it to roughly half the tile */
  children: ReactNode;
  /**
   * `neutral` — sunken inset fill (panel headers 40, 41; draft rows 14, 16);
   * `outline` — card surface with a hairline (the entity mark on 11);
   * `signal` — accent tint for a proposed change (14's canvas chip).
   */
  tone?: IconTileTone;
  /** square size in px; 46 is the entity header mark on 11 */
  size?: IconTileSize;
  /** accessible name; omit when the tile sits next to text that names it */
  label?: string;
  className?: string;
}

const TONES: Record<IconTileTone, string> = {
  neutral: "bg-inset text-ink-mute",
  outline: "border border-line bg-bg2 text-ink",
  signal: "bg-signal-dim text-signal-text",
};

const SIZES: Record<IconTileSize, string> = {
  28: "h-7 w-7 rounded-ctl [&_svg]:h-4 [&_svg]:w-4",
  36: "h-9 w-9 rounded-card [&_svg]:h-[18px] [&_svg]:w-[18px]",
  40: "h-10 w-10 rounded-card [&_svg]:h-5 [&_svg]:w-5",
  46: "h-[46px] w-[46px] rounded-card [&_svg]:h-6 [&_svg]:w-6",
};

/** A rounded square holding a mark or icon (03, 11, 14, 40, 41). */
export function IconTile({ children, tone = "neutral", size = 40, label, className }: IconTileProps) {
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cx(
        "inline-flex shrink-0 items-center justify-center",
        TONES[tone],
        SIZES[size],
        className
      )}
    >
      {children}
    </span>
  );
}
