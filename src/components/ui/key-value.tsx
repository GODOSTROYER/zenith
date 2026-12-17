"use client";
import Link from "next/link";
import { isValidElement, useId, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Pencil } from "lucide-react";
import { cx } from "@/lib/format";

export type KeyValueVariant = "plain" | "mono" | "action" | "select" | "editable";

export interface KeyValueListProps {
  /** `KeyValueRow`s */
  children: ReactNode;
  /** a hairline above every row, first included, and taller rows (11, 29, 40); plain lists are airy and line-free (11, 14) */
  divided?: boolean;
  /** 36px rows instead of 40px, for short lists under a section title (14 "Hosting") */
  dense?: boolean;
  /** names the list when no heading precedes it */
  "aria-label"?: string;
  "aria-labelledby"?: string;
  className?: string;
}

/** A description list of label → value rows (11, 14, 16, 17, 21, 23, 40). */
export function KeyValueList({ children, divided = false, dense = false, className, ...aria }: KeyValueListProps) {
  return (
    <dl
      {...aria}
      data-divided={divided || undefined}
      data-dense={dense || undefined}
      className={cx(
        "flex min-w-0 flex-col",
        divided && "[&>*]:border-t [&>*]:border-line",
        className
      )}
    >
      {children}
    </dl>
  );
}

export interface KeyValueRowProps {
  /** left-hand label, ink-mute */
  label: ReactNode;
  /** right-hand value; for `select`, a rendered control or a string (then the row draws the ▾) */
  value: ReactNode;
  /**
   * `plain` — medium ink value; `mono` — monospace value; `action` — the whole row is a
   * link/button with a trailing chevron; `select` — inline value with ▾ (a control, or a
   * string + `onClick`); `editable` — trailing pencil button.
   */
  variant?: KeyValueVariant;
  /** monospace value on any variant (17's `npm run build ▾`, 21's `3000 ✎`) */
  mono?: boolean;
  /** 16px leading icon before the label (17's branch icon) */
  icon?: ReactNode;
  /** `action`/`select`: navigate here */
  href?: string;
  /** `action`/`select`: run this; `editable`: same as `onEdit` when that is absent */
  onClick?: () => void;
  /** `editable`: the pencil's handler */
  onEdit?: () => void;
  /** `editable`: the pencil's accessible name; defaults to "Edit <label>" when the label is a string */
  editLabel?: string;
  /** muted trailing meta before the chevron (11 "16 min ago") */
  meta?: ReactNode;
  className?: string;
}

const ICON = "h-4 w-4 shrink-0 text-ink-mute";

/** One label → value row. Use inside `KeyValueList`. */
export function KeyValueRow({
  label,
  value,
  variant = "plain",
  mono = false,
  icon,
  href,
  onClick,
  onEdit,
  editLabel,
  meta,
  className,
}: KeyValueRowProps) {
  const id = useId();
  const labelId = `${id}-k`;
  const valueId = `${id}-v`;
  const isMono = mono || variant === "mono";
  const valueCls = cx(
    "min-w-0 truncate text-ink",
    isMono ? "font-mono text-[13px]" : "text-[14px] font-medium"
  );
  const labelText = typeof label === "string" ? label : undefined;
  const stretched =
    "rounded-ctl after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-focus focus-visible:after:rounded-ctl";

  let valueNode: ReactNode;
  if (variant === "action" && (href || onClick)) {
    const inner = (
      <>
        <span id={valueId} className={valueCls}>
          {value}
        </span>
        {meta != null && <span className="shrink-0 text-[13px] text-ink-mute">{meta}</span>}
        <ChevronRight aria-hidden="true" className={ICON} />
      </>
    );
    const cls = cx("flex min-w-0 items-center justify-end gap-3", stretched);
    valueNode = href ? (
      <Link href={href} aria-labelledby={`${labelId} ${valueId}`} className={cls}>
        {inner}
      </Link>
    ) : (
      <button type="button" onClick={onClick} aria-labelledby={`${labelId} ${valueId}`} className={cls}>
        {inner}
      </button>
    );
  } else if (variant === "select" && !isValidElement(value) && (href || onClick)) {
    const inner = (
      <>
        <span id={valueId} className={valueCls}>
          {value}
        </span>
        <ChevronDown aria-hidden="true" className={ICON} />
      </>
    );
    const cls = "flex min-w-0 items-center gap-2 rounded-ctl hover:text-ink";
    valueNode = href ? (
      <Link href={href} aria-labelledby={`${labelId} ${valueId}`} className={cls}>
        {inner}
      </Link>
    ) : (
      <button
        type="button"
        onClick={onClick}
        aria-haspopup="listbox"
        aria-labelledby={`${labelId} ${valueId}`}
        className={cls}
      >
        {inner}
      </button>
    );
  } else if (variant === "editable") {
    const edit = onEdit ?? onClick;
    valueNode = (
      <span className="flex min-w-0 items-center gap-2.5">
        <span id={valueId} className={valueCls}>
          {value}
        </span>
        {edit && (
          <button
            type="button"
            onClick={edit}
            aria-label={editLabel ?? (labelText ? `Edit ${labelText.toLowerCase()}` : "Edit")}
            className="-m-1.5 inline-flex h-7 w-7 items-center justify-center rounded-ctl text-ink-mute hover:bg-inset hover:text-ink [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
          >
            <Pencil aria-hidden="true" className="h-3.5 w-3.5" />
          </button>
        )}
      </span>
    );
  } else {
    valueNode = (
      <span className="flex min-w-0 items-center gap-3">
        <span id={valueId} className={isValidElement(value) ? "min-w-0" : valueCls}>
          {value}
        </span>
        {meta != null && <span className="shrink-0 text-[13px] text-ink-mute">{meta}</span>}
      </span>
    );
  }

  return (
    <div
      className={cx(
        "relative flex min-h-10 min-w-0 items-center justify-between gap-4 py-1.5 [[data-dense]>&]:min-h-9",
        "[[data-divided]>&]:min-h-[49px] [[data-divided]>&]:py-2.5",
        // the hover fill bleeds 8px past the text so the row's hairline stays flush with the column (11)
        variant === "action" &&
          (href || onClick) &&
          "isolate before:absolute before:inset-y-0 before:-inset-x-2 before:-z-10 before:rounded-ctl before:content-[''] hover:before:bg-inset [[data-divided]>&]:min-h-[52px]",
        className
      )}
    >
      <dt id={labelId} className="flex min-w-0 items-center gap-2 text-[14px] text-ink-mute">
        {icon && (
          <span aria-hidden="true" className="inline-flex shrink-0 [&_svg]:h-4 [&_svg]:w-4">
            {icon}
          </span>
        )}
        <span className="min-w-0 truncate">{label}</span>
      </dt>
      <dd className="flex min-w-0 items-center justify-end text-right">{valueNode}</dd>
    </div>
  );
}
