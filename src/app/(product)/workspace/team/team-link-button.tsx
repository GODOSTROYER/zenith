import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "@/lib/format";

/**
 * A navigation link drawn as a kit Button (`ghost` / `quiet`, md or sm) — the
 * kit Button is a <button>, and "Audit log" / "Approvals" are destinations
 * that must open in a new tab on middle-click.
 */
export function TeamLinkButton({
  href,
  icon,
  variant = "quiet",
  size = "md",
  className,
  children,
}: {
  href: string;
  icon?: ReactNode;
  variant?: "quiet" | "ghost";
  size?: "sm" | "md";
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className={cx(
        "inline-flex items-center justify-center whitespace-nowrap rounded-ctl font-medium",
        "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)]",
        size === "md" ? "h-10 gap-2 px-4 text-[14px]" : "h-8 gap-1.5 px-2.5 text-[13px]",
        variant === "quiet"
          ? "border border-control-line bg-bg2 text-ink hover:border-line-strong hover:bg-inset"
          : "border border-transparent text-ink hover:bg-inset",
        className
      )}
    >
      {icon}
      {children}
    </Link>
  );
}
