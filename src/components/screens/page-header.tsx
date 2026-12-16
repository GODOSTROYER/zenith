import { Fragment, type ReactNode } from "react";
import { cx } from "@/lib/format";
import { BackLink } from "@/components/flow/back-link";

export type PageHeaderSeparator = "·" | "/";

export interface PageHeaderProps {
  /** "← Settings" above the title */
  back?: { href: string; label: string };
  /** the page's one H1 */
  title: ReactNode;
  /**
   * the line under the title. An array is joined with `metaSeparator`
   * ("Workspace · 4 members · 1 pending"); a single node is shown as is (a sentence, or links).
   */
  meta?: ReactNode | ReactNode[];
  /** `·` (default, 30) or `/` (08 "Production / 2 successful deployments") */
  metaSeparator?: PageHeaderSeparator;
  /** a badge beside the title: `<StatusBadge variant="pill" tone="err">Stopped</StatusBadge>` (50) */
  status?: ReactNode;
  /** right of the title — the primary action ("Invite teammates"); wraps under the title on phones */
  actions?: ReactNode;
  /** right of the back link — lesser actions ("Audit log", "Approvals" on 30) or the environment chip (48) */
  secondaryActions?: ReactNode;
  /** anything under the meta line that belongs to the header: filters, a tab row */
  children?: ReactNode;
  /** id of the H1, for `aria-labelledby` */
  titleId?: string;
  className?: string;
}

function MetaLine({ meta, separator }: { meta: ReactNode | ReactNode[]; separator: PageHeaderSeparator }) {
  const items = (Array.isArray(meta) ? meta : [meta]).filter(
    (item) => item !== null && item !== undefined && item !== false && item !== ""
  );
  if (items.length === 0) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[14px] leading-6 text-ink-mute">
      {items.map((item, index) => (
        <Fragment key={index}>
          {index > 0 && (
            <span aria-hidden="true" className="text-ink-faint">
              {separator}
            </span>
          )}
          <span className="min-w-0">{item}</span>
        </Fragment>
      ))}
    </div>
  );
}

/**
 * The header of a document page or project view (07, 08, 30, 42, 43, 44, 46–50):
 * back link, sans H1 with an optional status badge, a meta line, and actions.
 * Replaces `PageHeading` for redesigned screens; existing screens keep that one.
 */
export function PageHeader({
  back,
  title,
  meta,
  metaSeparator = "·",
  status,
  actions,
  secondaryActions,
  children,
  titleId,
  className,
}: PageHeaderProps) {
  const hasTopRow = Boolean(back || secondaryActions);
  return (
    <header className={cx("mb-8 min-w-0 sm:mb-10", className)}>
      {hasTopRow && (
        <div className="mb-4 flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {back ? <BackLink href={back.href} label={back.label} /> : <span aria-hidden="true" />}
          {secondaryActions && <div className="flex flex-wrap items-center justify-end gap-2">{secondaryActions}</div>}
        </div>
      )}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 flex-[1_1_20rem]">
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
            <h1 id={titleId} className="app-page-title min-w-0">
              {title}
            </h1>
            {status && <div className="shrink-0">{status}</div>}
          </div>
          {meta !== undefined && <MetaLine meta={meta} separator={metaSeparator} />}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 sm:justify-end">{actions}</div>}
      </div>
      {children && <div className="mt-6">{children}</div>}
    </header>
  );
}
