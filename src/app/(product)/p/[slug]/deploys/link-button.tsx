/**
 * A Next `Link` drawn as the kit's quiet `Button` (08 header buttons, "View
 * logs →"). The kit has no link variant of Button yet — navigation must stay
 * an anchor (middle-click, copy link), so this mirrors Button's quiet classes.
 * Shared request: a `ButtonLink` in `components/ui/button.tsx`.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { cx } from "@/lib/format";

export interface LinkButtonProps {
  href: string;
  children: ReactNode;
  icon?: ReactNode;
  /** trailing arrow ("View logs →", "Latest release →") */
  arrow?: boolean;
  /** `quiet` framed (default), `link` accent text without a box */
  variant?: "quiet" | "primary" | "link";
  size?: "sm" | "md";
  title?: string;
  className?: string;
  "aria-label"?: string;
}

const BASE =
  "ui-button inline-flex items-center justify-center gap-2 rounded-ctl whitespace-nowrap transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)]";
const VARIANTS = {
  quiet: "bg-bg2 text-ink font-medium border border-control-line hover:bg-inset hover:border-line-strong",
  primary: "bg-signal text-on-signal font-semibold border border-transparent hover:bg-signal-strong",
  link: "bg-transparent text-signal-text font-semibold border border-transparent !px-0 !h-auto min-h-6 hover:underline underline-offset-4",
} as const;
const SIZES = { sm: "h-8 px-2.5 text-[13px]", md: "h-10 px-4 text-[14px]" } as const;

export function LinkButton({ href, children, icon, arrow, variant = "quiet", size = "md", title, className, ...rest }: LinkButtonProps) {
  return (
    <Link href={href} title={title} aria-label={rest["aria-label"]} className={cx(BASE, VARIANTS[variant], SIZES[size], className)}>
      {icon}
      {children}
      {arrow && <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
    </Link>
  );
}
