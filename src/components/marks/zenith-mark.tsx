import { cx } from "@/lib/format";
import { ZENITH_SYMBOL_PATHS } from "@/components/shell/brand-geometry";
import { markA11y } from "./mark-a11y";

/**
 * The optically simplified small symbol, verbatim from
 * `public/brand/zenith-symbol-16.svg` — the brand README asks for it below
 * 24px. The master geometry is `ZENITH_SYMBOL_PATHS`.
 */
const SYMBOL_16 = "M1 2H15L11 6H1ZM10 7H15L8 14H1L5 10H7Z";

export interface ZenithMarkProps {
  size?: number;
  title?: string;
  /** colour comes from `currentColor`; the default is the signal accent */
  className?: string;
}

/**
 * The Zenith symbol (Shift Register) as the design draws it in the top bar and
 * as a provider: static, signal-coloured. For the animated variant use
 * `OrbitMark` from `components/shell/wordmark`.
 */
export function ZenithMark({ size = 20, title, className }: ZenithMarkProps) {
  const small = size < 24;
  return (
    <svg
      width={size}
      height={size}
      viewBox={small ? "0 0 16 16" : "0 0 32 32"}
      fill="currentColor"
      {...markA11y(title, "svg")}
      className={cx("block shrink-0 text-signal", className)}
    >
      {small ? <path d={SYMBOL_16} /> : ZENITH_SYMBOL_PATHS.map((d) => <path key={d} d={d} fillRule="evenodd" />)}
    </svg>
  );
}
