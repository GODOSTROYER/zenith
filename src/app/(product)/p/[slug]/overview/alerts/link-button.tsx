import Link from "next/link";
import type { ReactNode } from "react";
import { cx } from "@/lib/format";

/**
 * A link drawn as the kit's quiet or primary button ("View logs", "View
 * incident", "Back to Overview"). Navigation stays an `<a>`; only the look is
 * the button's.
 */
export function LinkButton({
  href,
  children,
  icon,
  variant = "quiet",
  className,
}: {
  href: string;
  children: ReactNode;
  icon?: ReactNode;
  variant?: "quiet" | "primary";
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cx(
        "inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-ctl border px-4 text-[14px]",
        "transition-colors duration-[var(--dur-fast)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal",
        variant === "primary"
          ? "border-transparent bg-signal font-semibold text-on-signal hover:bg-signal-strong"
          : "border-control-line bg-bg2 font-medium text-ink hover:border-line-strong hover:bg-inset",
        className
      )}
    >
      {icon}
      {children}
    </Link>
  );
}
