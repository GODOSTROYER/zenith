import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cx } from "@/lib/format";

export interface ListRowProps {
  /** leading mark, icon, status glyph or `Avatar` */
  leading?: ReactNode;
  /** primary text */
  title: ReactNode;
  /** muted second line under the title */
  subtitle?: ReactNode;
  /** small inline note after the title ("You" on 30) */
  titleNote?: ReactNode;
  /**
   * middle columns, each one cell at ≥640px. Under 640px they fold into one
   * muted line under the title, joined by " · ".
   */
  columns?: readonly ReactNode[];
  /**
   * CSS `grid-template-columns` for ≥640px, covering title + columns + trailing,
   * e.g. `"1.7fr 2fr 1fr 1fr auto"`. Give every row of one list the same value so
   * the columns align. Defaults to the title twice as wide as each column.
   */
  template?: string;
  /** right-aligned value before the chevron: "16 min ago", "$65" */
  trailing?: ReactNode;
  /** navigate here … */
  href?: string;
  /** … or run this */
  onClick?: () => void;
  /** show the chevron; defaults to on when the row is a link or button */
  chevron?: boolean;
  /** render as `li` inside a `ul`/`ol`, or `div` */
  as?: "li" | "div";
  className?: string;
}

/**
 * A hairline row: leading slot, title + subtitle, aligned middle columns, a
 * trailing value and chevron. The whole row is the target when it has `href`
 * or `onClick` (01 recent deployments, 06, 30, 42, 44, 45).
 */
export function ListRow({
  leading,
  title,
  subtitle,
  titleNote,
  columns = [],
  template,
  trailing,
  href,
  onClick,
  chevron,
  as: Root = "div",
  className,
}: ListRowProps) {
  const interactive = Boolean(href || onClick);
  const showChevron = chevron ?? interactive;
  const cols = template ?? ["minmax(0,2fr)", ...columns.map(() => "minmax(0,1fr)"), "auto"].join(" ");
  const phoneMeta = columns.filter((c) => c != null && c !== false && c !== "");

  const body = (
    <>
      <span className="flex min-w-0 items-center gap-3.5">
        {leading && <span className="inline-flex shrink-0 items-center">{leading}</span>}
        <span className="min-w-0">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 truncate text-[15px] font-medium leading-5 text-ink">{title}</span>
            {titleNote != null && <span className="shrink-0 text-[12.5px] text-ink-mute">{titleNote}</span>}
          </span>
          {subtitle != null && (
            <span className="mt-0.5 block truncate text-[13.5px] leading-5 text-ink-mute">{subtitle}</span>
          )}
          {phoneMeta.length > 0 && (
            <span className="mt-0.5 block truncate text-[13px] leading-5 text-ink-mute sm:hidden">
              {phoneMeta.map((c, i) => (
                <span key={i}>
                  {i > 0 && <span aria-hidden="true"> · </span>}
                  {c}
                </span>
              ))}
            </span>
          )}
        </span>
      </span>
      {columns.map((c, i) => (
        <span key={i} className="hidden min-w-0 truncate text-[14px] text-ink sm:block">
          {c}
        </span>
      ))}
      <span className="flex shrink-0 items-center justify-end gap-3">
        {trailing != null && <span className="text-[13.5px] text-ink-mute">{trailing}</span>}
        {showChevron && <ChevronRight aria-hidden="true" className="h-4 w-4 text-ink-mute" />}
      </span>
    </>
  );

  const cls = cx(
    "grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 border-b border-line py-3.5 text-left sm:min-h-[68px] sm:[grid-template-columns:var(--list-row-cols)]",
    interactive && "transition-colors duration-[var(--dur-fast)] hover:bg-inset focus-visible:outline-offset-[-2px]",
    className
  );
  const style = { "--list-row-cols": cols } as CSSProperties;

  if (href) {
    return (
      <Root className="list-none">
        <Link href={href} className={cls} style={style}>
          {body}
        </Link>
      </Root>
    );
  }
  if (onClick) {
    return (
      <Root className="list-none">
        <button type="button" onClick={onClick} className={cls} style={style}>
          {body}
        </button>
      </Root>
    );
  }
  return (
    <Root className={cx("list-none", cls)} style={style}>
      {body}
    </Root>
  );
}
