import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cx } from "@/lib/format";

export interface ChoiceListProps {
  /** `ChoiceListItem`s */
  children: ReactNode;
  /** accessible name of the list: "Ways to add a service" */
  label?: string;
  className?: string;
}

/** A bordered card of navigational choices, one per row (04 first service, 34 cloud accounts). */
export function ChoiceList({ children, label, className }: ChoiceListProps) {
  return (
    <ul
      aria-label={label}
      className={cx(
        // 04: the same 14px corner as the panel (F-kit item 4)
        "flex flex-col overflow-hidden rounded-[calc(var(--r-card)+4px)] border border-control-line bg-bg1 shadow-card",
        className
      )}
    >
      {children}
    </ul>
  );
}

export interface ChoiceListItemProps {
  /** "Import from GitHub" */
  title: ReactNode;
  /** "Start with a repository" */
  description?: ReactNode;
  /** leading mark or icon, ~24px */
  mark?: ReactNode;
  /** right-hand note before the chevron (a price, "Connected") */
  trailing?: ReactNode;
  /** navigate here … */
  href?: string;
  /** … or run this */
  onClick?: () => void;
  disabled?: boolean;
  /** required when disabled — why, shown under the description */
  disabledReason?: string;
  className?: string;
}

/** One row of a `ChoiceList`: mark, title, subtitle and a trailing chevron. The whole row is the target. */
export function ChoiceListItem({
  title,
  description,
  mark,
  trailing,
  href,
  onClick,
  disabled = false,
  disabledReason,
  className,
}: ChoiceListItemProps) {
  const body = (
    <>
      {mark && (
        <span aria-hidden="true" className="inline-flex h-6 w-6 shrink-0 items-center justify-center [&_svg]:h-6 [&_svg]:w-6">
          {mark}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 border-b border-line py-[18px] pr-1 [li:last-child_&]:border-b-0">
        <span className="flex min-w-0 items-center justify-between gap-3">
          <span className="min-w-0">
            <span className="block truncate text-[15px] font-semibold leading-5 text-ink">{title}</span>
            {description != null && (
              <span className="mt-[3px] block text-[13px] leading-[18px] text-ink-mute">{description}</span>
            )}
            {disabled && disabledReason && (
              <span className="mt-1 block text-[12.5px] leading-[18px] text-ink-faint">{disabledReason}</span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-3">
            {trailing != null && <span className="text-[13px] text-ink-mute">{trailing}</span>}
            <ChevronRight aria-hidden="true" className="h-4 w-4 text-ink" />
          </span>
        </span>
      </span>
    </>
  );
  const cls = cx(
    "flex w-full min-w-0 items-center gap-4 pl-[22px] pr-[22px] text-left",
    "transition-colors duration-[var(--dur-fast)] focus-visible:rounded-none! focus-visible:outline-offset-[-2px]!",
    disabled ? "cursor-not-allowed opacity-55" : "hover:bg-inset"
  );
  return (
    <li className={className}>
      {disabled ? (
        <div aria-disabled="true" className={cls}>
          {body}
        </div>
      ) : href ? (
        <Link href={href} className={cls}>
          {body}
        </Link>
      ) : (
        <button type="button" onClick={onClick} className={cls}>
          {body}
        </button>
      )}
    </li>
  );
}
