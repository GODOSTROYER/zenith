import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cx } from "@/lib/format";
import { StatusDot, type DotStatus } from "./status-dot";

export type StatusBadgeTone = DotStatus;
export type StatusBadgeVariant = "dot" | "pill" | "soft";

export interface StatusBadgeProps {
  /** `ok warn err info idle running`; `running` pulses (respecting reduced motion) */
  tone: StatusBadgeTone;
  /** the status word: "Online", "Ready", "Failed" */
  children: ReactNode;
  /** an attention note after a middle dot: "Slow responses" (11) */
  secondary?: ReactNode;
  /** colour of `secondary`; defaults to `warn` */
  secondaryTone?: StatusBadgeTone;
  /**
   * `dot` — dot + word, no fill (tables, canvas cards);
   * `pill` — tone-tinted fill and tone-coloured word (44 results, 50 Ready/Failed/Waiting, 27 Ongoing);
   * `soft` — neutral sunken fill, ink word (the entity header on 11).
   */
  variant?: StatusBadgeVariant;
  /** colour the word with the tone instead of ink (dot variant only; pills always do) */
  toneWord?: boolean;
  /** replaces the dot with a 14px icon in the tone's colour (21 "HTTPS active" shield) */
  icon?: ReactNode;
  /** makes the badge a link and adds a trailing chevron */
  href?: string;
  /** makes the badge a button and adds a trailing chevron */
  onClick?: () => void;
  className?: string;
}

const TEXT: Record<StatusBadgeTone, string> = {
  ok: "text-ok",
  warn: "text-warn",
  err: "text-err",
  info: "text-info",
  idle: "text-ink-mute",
  running: "text-signal-text",
};

const FILL: Record<StatusBadgeTone, string> = {
  ok: "bg-ok-dim",
  warn: "bg-warn-dim",
  err: "bg-err-dim",
  info: "bg-info-dim",
  idle: "bg-inset",
  running: "bg-signal-dim",
};

/**
 * Dot + status word, with optional secondary attention text and a chevron when
 * it leads somewhere. Composes `StatusDot`; the word carries the meaning, so the
 * dot is hidden from assistive tech.
 */
export function StatusBadge({
  tone,
  children,
  secondary,
  secondaryTone = "warn",
  variant = "dot",
  toneWord = false,
  icon,
  href,
  onClick,
  className,
}: StatusBadgeProps) {
  const interactive = Boolean(href || onClick);
  const filled = variant !== "dot";
  const wordColour = variant === "pill" || toneWord ? TEXT[tone] : "text-ink";
  const cls = cx(
    "inline-flex max-w-full shrink-0 items-center gap-1.5 whitespace-nowrap text-[13px] leading-none",
    filled && "h-[26px] rounded-ctl px-2.5",
    variant === "pill" && cx(FILL[tone], "font-semibold text-[12.5px]"),
    variant === "soft" && "bg-inset font-medium",
    variant === "dot" && "font-medium",
    interactive && (filled ? "hover:brightness-[0.97]" : "rounded-ctl hover:underline"),
    className
  );
  const body = (
    <>
      {icon ? (
        <span aria-hidden="true" className={cx("inline-flex shrink-0 [&_svg]:h-3.5 [&_svg]:w-3.5", TEXT[tone])}>
          {icon}
        </span>
      ) : (
        <span aria-hidden="true" className="inline-flex">
          <StatusDot status={tone} size={6} />
        </span>
      )}
      <span className={wordColour}>{children}</span>
      {secondary != null && (
        <span className={cx("min-w-0 truncate font-medium text-[12.5px]", TEXT[secondaryTone])}>
          <span aria-hidden="true">· </span>
          {secondary}
        </span>
      )}
      {interactive && <ChevronRight aria-hidden="true" className="-mr-0.5 h-3.5 w-3.5 text-ink-mute" />}
    </>
  );
  if (href) {
    return (
      <Link href={href} className={cls}>
        {body}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cls}>
        {body}
      </button>
    );
  }
  return <span className={cls}>{body}</span>;
}
