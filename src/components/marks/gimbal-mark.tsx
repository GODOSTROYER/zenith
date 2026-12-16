import { cx } from "@/lib/format";
import { markA11y } from "./mark-a11y";

/**
 * The two halves of the loop, as the screens draw it (15, 54: about 24 × 11px
 * in the top bar): round, heavy loops that cross at the centre. Each half
 * crosses on the tangent the other leaves on, so the ∞ reads as one stroke.
 */
const RIGHT = "M12 12C13.4 9.2 15 7.9 17.2 7.9C19.6 7.9 21.3 9.8 21.3 12C21.3 14.2 19.6 16.1 17.2 16.1C15 16.1 13.4 14.8 12 12";
const LEFT = "M12 12C10.6 9.2 9 7.9 6.8 7.9C4.4 7.9 2.7 9.8 2.7 12C2.7 14.2 4.4 16.1 6.8 16.1C9 16.1 10.6 14.8 12 12";
const STROKE = 3;

export interface GimbalMarkProps {
  /** square edge in px; the loop is about half as tall as it is wide */
  size?: number;
  title?: string;
  /** colour comes from `currentColor`; the default is the signal accent */
  className?: string;
}

/**
 * Gimbal's loop: "Ask Gimbal", the canvas pill, coach marks (01, 02, 05, 54).
 * Two tones of one colour, as drawn — the left half lighter — both from
 * `currentColor`, so it follows the theme and any parent colour.
 */
export function GimbalMark({ size = 20, title, className }: GimbalMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...markA11y(title, "svg")}
      className={cx("block shrink-0 text-signal", className)}
    >
      <path d={LEFT} strokeOpacity={0.78} />
      <path d={RIGHT} />
    </svg>
  );
}
