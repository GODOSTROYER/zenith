import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "@/lib/format";

/**
 * A navigation that looks like the kit's `Button` (quiet / primary, md) — the
 * kit's Button renders a <button> only, and these controls go somewhere.
 * Shared request: a `LinkButton` (or `Button asChild`) in `components/ui/button.tsx`.
 */
export function LinkButton({
  href,
  children,
  icon,
  variant = "quiet",
  block,
  size = "md",
  className,
}: {
  href: string;
  children: ReactNode;
  icon?: ReactNode;
  variant?: "quiet" | "primary";
  block?: boolean;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-ctl whitespace-nowrap transition-colors",
        size === "sm" ? "h-8 px-2.5 text-[13px]" : "h-10 px-4 text-[14px]",
        variant === "primary"
          ? "border border-transparent bg-signal font-semibold text-on-signal hover:bg-signal-strong"
          : "border border-control-line bg-bg2 font-medium text-ink hover:border-line-strong hover:bg-inset",
        "[&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0",
        block && "w-full",
        className
      )}
    >
      {icon}
      {children}
    </Link>
  );
}
