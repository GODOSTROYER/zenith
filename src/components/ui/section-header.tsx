import type { ReactNode } from "react";
import { cx } from "@/lib/format";

export interface SectionHeaderProps {
  /** the section title, sentence case */
  title: ReactNode;
  /** small leading icon (16px), e.g. the GitHub mark on 17 or the pulse on 40 */
  icon?: ReactNode;
  /** right-hand node: a link, a `Button variant="ghost"` ("+ Connect" on 11), a count or a chip */
  action?: ReactNode;
  /** one line of help under the title */
  description?: ReactNode;
  /** heading level; panels use h3 under the panel's h2 */
  as?: "h2" | "h3" | "h4";
  /** `md` 17px (panel sections: Connections, Hosting); `sm` 15px (sub-groups: Public address) */
  size?: "md" | "sm";
  /** id for the heading, so a region can be `aria-labelledby` it */
  id?: string;
  className?: string;
}

/** A section title with optional leading icon and a right-side action (11 "Connections  + Connect"). */
export function SectionHeader({
  title,
  icon,
  action,
  description,
  as: Heading = "h3",
  size = "md",
  id,
  className,
}: SectionHeaderProps) {
  return (
    <div className={cx("flex min-w-0 flex-col gap-1", className)}>
      <div className="flex min-h-8 min-w-0 items-center justify-between gap-3">
        <Heading
          id={id}
          className={cx(
            "flex min-w-0 items-center gap-2.5 font-semibold text-ink",
            size === "md" ? "text-[17px] leading-6" : "text-[15px] leading-5"
          )}
        >
          {icon && (
            <span aria-hidden="true" className="inline-flex shrink-0 text-ink [&_svg]:h-4 [&_svg]:w-4">
              {icon}
            </span>
          )}
          <span className="min-w-0 truncate">{title}</span>
        </Heading>
        {action != null && <div className="flex shrink-0 items-center gap-2">{action}</div>}
      </div>
      {description != null && <p className="text-[13.5px] leading-5 text-ink-mute">{description}</p>}
    </div>
  );
}
