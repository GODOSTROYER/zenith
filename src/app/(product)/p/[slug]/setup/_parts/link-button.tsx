import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { cx } from "@/lib/format";

/**
 * A navigation link drawn as a kit `Button` (quiet / link). The kit's Button
 * is a <button> only; a link that looks like one stays a real <a> here.
 * Shared request: `components/ui` should own a `ButtonLink` with these classes.
 */
export function LinkButton({
  href,
  tour,
  variant = "quiet",
  size = "md",
  icon,
  arrow = false,
  className,
  children,
}: {
  href: string;
  tour?: string;
  variant?: "quiet" | "link" | "ghost";
  size?: "sm" | "md" | "lg";
  icon?: ReactNode;
  arrow?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      data-tour={tour}
      className={cx(
        "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-ctl transition-colors duration-[var(--dur-fast)]",
        variant === "quiet" && "border border-control-line bg-bg2 font-medium text-ink hover:border-line-strong hover:bg-inset",
        variant === "ghost" && "border border-transparent font-medium text-ink hover:bg-inset",
        variant === "link" && "min-h-6 font-semibold text-signal-text underline-offset-4 hover:underline",
        variant !== "link" && size === "sm" && "h-8 px-2.5 text-[13px]",
        variant !== "link" && size === "md" && "h-10 px-4 text-[14px]",
        variant !== "link" && size === "lg" && "h-11 px-5 text-[14px]",
        variant === "link" && "text-[14px]",
        className
      )}
    >
      {icon}
      {children}
      {arrow && <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
    </Link>
  );
}
