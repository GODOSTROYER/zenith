import type { ReactNode } from "react";
import { cx } from "@/lib/format";

export type PageLayoutWidth = "narrow" | "document" | "view";

export interface PageLayoutProps {
  /**
   * `narrow` 696px — a single detail column (42 project costs);
   * `document` 1072px — workspace and focused document pages (30, 42, 43, 44, 46, 47, 48, 49, 35a);
   * `view` 1176px — project views under the toolbar (07, 08, 09, 10, 27, 36, 38, 45, 50).
   */
  width?: PageLayoutWidth;
  children: ReactNode;
  className?: string;
}

const WIDTHS: Record<PageLayoutWidth, string> = {
  narrow: "max-w-[696px]",
  document: "max-w-[1072px]",
  view: "max-w-[1176px]",
};

/** The page column: centred, max-width and gutters as drawn. Chrome is the shell's; this is the page area only. */
export function PageLayout({ width = "document", children, className }: PageLayoutProps) {
  return (
    <div className="w-full px-5 pt-5 pb-16 sm:px-8 sm:pt-10">
      <div className={cx("mx-auto w-full min-w-0", WIDTHS[width], className)}>{children}</div>
    </div>
  );
}

export type TwoColumnAside = "md" | "lg";

export interface TwoColumnProps {
  /** the primary column: lists, tables, history */
  main: ReactNode;
  /** the side column: a summary or details card (43 "Who can deploy", 48 "Monthly estimate", 50 "Release details") */
  aside: ReactNode;
  /** `md` 384px (46); `lg` 440px (43, 48, 49, 50). Below 1024px the aside stacks under the main column. */
  asideWidth?: TwoColumnAside;
  /** accessible name of the aside landmark, e.g. "Release details" */
  asideLabel?: string;
  className?: string;
}

const ASIDES: Record<TwoColumnAside, string> = {
  md: "lg:grid-cols-[minmax(0,1fr)_384px]",
  lg: "lg:grid-cols-[minmax(0,1fr)_440px]",
};

/** Main + aside (43, 46, 47, 48, 49, 50). One column on phones and tablets, main first. */
export function TwoColumn({ main, aside, asideWidth = "lg", asideLabel, className }: TwoColumnProps) {
  return (
    <div className={cx("grid grid-cols-1 items-start gap-10 lg:gap-12", ASIDES[asideWidth], className)}>
      <div className="min-w-0">{main}</div>
      <aside aria-label={asideLabel} className="min-w-0">
        {aside}
      </aside>
    </div>
  );
}
