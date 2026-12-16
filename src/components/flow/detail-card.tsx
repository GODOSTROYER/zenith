import type { ReactNode } from "react";
import { cx } from "@/lib/format";

export type DetailCardTone = "surface" | "inset";

export interface DetailCardProps {
  /** leading mark or icon: a 24px mark (04b GitHub), a 16–18px icon (48 wallet, 50 branch) or an `IconTile` (33) */
  icon?: ReactNode;
  /** card title: "Web service", "Release details", "Monthly estimate" */
  title?: ReactNode;
  /** one line under the title: "GitHub organization" (33) */
  subtitle?: ReactNode;
  /** right end of the header row: a price ("+$8/mo"), a count chip, a link */
  trailing?: ReactNode;
  /** heading level of `title`; h2 on a page, h3 inside a section or panel */
  headingLevel?: "h2" | "h3";
  /** hairline between header and body (04b, 33, 42) — off for 46, 48, 50 */
  divided?: boolean;
  /** `surface` card surface (04b, 50); `inset` sunken fill (46 "Deployment access") */
  tone?: DetailCardTone;
  /** body: usually a `KeyValueList` */
  children?: ReactNode;
  /** bottom row after a hairline: a link ("View infrastructure plan →") or a note */
  footer?: ReactNode;
  className?: string;
}

const TONES: Record<DetailCardTone, string> = {
  surface: "border-line bg-bg2",
  inset: "border-line bg-inset",
};

/** Bordered card with an optional header row and a body (04b, 16, 16b, 33, 36, 42, 46, 48, 50). */
export function DetailCard({
  icon,
  title,
  subtitle,
  trailing,
  headingLevel: Heading = "h2",
  divided = true,
  tone = "surface",
  children,
  footer,
  className,
}: DetailCardProps) {
  const hasHeader = Boolean(icon || title || subtitle || trailing);
  return (
    <section className={cx("min-w-0 rounded-card border p-5 sm:p-7", TONES[tone], className)}>
      {hasHeader && (
        <div
          className={cx(
            "flex min-w-0 items-center gap-3",
            children ? (divided ? "border-b border-line pb-4 mb-4" : "mb-4") : undefined
          )}
        >
          {icon && <span className="inline-flex shrink-0 items-center text-ink [&_svg]:shrink-0">{icon}</span>}
          <div className="min-w-0 flex-1">
            {title && (
              <Heading className="text-[17px] [overflow-wrap:anywhere] font-semibold leading-6 text-ink sm:text-[18px]">{title}</Heading>
            )}
            {subtitle && <p className="mt-0.5 text-[13px] text-ink-mute">{subtitle}</p>}
          </div>
          {trailing && <div className="shrink-0 text-[14px] font-medium text-ink">{trailing}</div>}
        </div>
      )}
      {children && <div className="min-w-0">{children}</div>}
      {footer && <div className="mt-4 border-t border-line pt-4">{footer}</div>}
    </section>
  );
}
