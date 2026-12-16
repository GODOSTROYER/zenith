import Link from "next/link";
import type { ReactNode } from "react";
import { History } from "lucide-react";
import { cx } from "@/lib/format";

/** A link drawn as the kit's `quiet` (or `primary`) button — navigation stays a real link. */
export function LinkButton({
  href,
  icon,
  variant = "quiet",
  size = "md",
  children,
  className,
}: {
  href: string;
  icon?: ReactNode;
  variant?: "quiet" | "primary";
  size?: "sm" | "md" | "lg";
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cx(
        "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-ctl border transition-colors duration-[var(--dur-fast)]",
        size === "sm" ? "h-8 px-2.5 text-[13px]" : size === "lg" ? "h-11 px-5 text-[14px]" : "h-10 px-4 text-[14px]",
        variant === "primary"
          ? "border-transparent bg-signal font-semibold text-on-signal hover:bg-signal-strong"
          : "border-control-line bg-bg2 font-medium text-ink hover:border-line-strong hover:bg-inset",
        "[&_svg]:h-4 [&_svg]:w-4 [&_svg]:shrink-0",
        className
      )}
    >
      {icon && <span aria-hidden="true" className="inline-flex">{icon}</span>}
      {children}
    </Link>
  );
}

/** "Audit log" at the right of the page header (43 both states). */
export function AuditLogLink() {
  return (
    <Link
      href="/workspace/audit"
      className="-mx-1.5 inline-flex min-h-8 items-center gap-2 rounded-ctl px-1.5 text-[14px] font-medium text-ink transition-colors hover:bg-inset [@media(pointer:coarse)]:min-h-11"
    >
      <History aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} />
      Audit log
    </Link>
  );
}
