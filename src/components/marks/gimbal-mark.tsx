import { cx } from "@/lib/format";
import { markA11y } from "./mark-a11y";

/**
 * The two halves of the loop. Each crosses the centre on the same tangent the
 * other leaves on, so the ∞ reads as one continuous stroke.
 */
const RIGHT = "M12 12C13.6 9.4 15.2 7.6 17.4 7.6C19.9 7.6 21.8 9.6 21.8 12C21.8 14.4 19.9 16.4 17.4 16.4C15.2 16.4 13.6 14.6 12 12";
const LEFT = "M12 12C10.4 9.4 8.8 7.6 6.6 7.6C4.1 7.6 2.2 9.6 2.2 12C2.2 14.4 4.1 16.4 6.6 16.4C8.8 16.4 10.4 14.6 12 12";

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
      strokeWidth={2.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...markA11y(title, "svg")}
      className={cx("block shrink-0 text-signal", className)}
    >
      <path d={LEFT} strokeOpacity={0.72} />
      <path d={RIGHT} />
    </svg>
  );
}
