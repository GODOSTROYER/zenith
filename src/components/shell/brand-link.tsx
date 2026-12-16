import Link from "next/link";
import { cx } from "@/lib/format";
import { ZENITH_LETTER_PATHS } from "./brand-geometry";
import { OrbitMark } from "./wordmark";

/**
 * The top bar's home link: the orange mark and the "zenith" letters in ink
 * (letters hidden on phones, as drawn). Goes to Projects.
 */
export function BrandLink({ className }: { className?: string }) {
  return (
    <Link
      href="/overview"
      aria-label="Zenith — Projects"
      className={cx(
        "inline-flex h-9 shrink-0 items-center gap-2 rounded-ctl text-ink outline-none focus-visible:ring-2 focus-visible:ring-focus [@media(pointer:coarse)]:h-11",
        className
      )}
    >
      <OrbitMark size={22} className="text-signal" />
      <svg
        width={71}
        height={19}
        viewBox="0 0 256 66"
        fill="currentColor"
        aria-hidden="true"
        className="hidden shrink-0 md:block"
      >
        {ZENITH_LETTER_PATHS.map((d) => (
          <path key={d} d={d} fillRule="evenodd" />
        ))}
      </svg>
    </Link>
  );
}

/** The hairline between the brand and the context name. */
export function BrandDivider() {
  return <span aria-hidden="true" className="mx-3 hidden h-5 w-px shrink-0 bg-line md:block" />;
}
