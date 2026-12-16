import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { cx } from "@/lib/format";

export interface BackLinkProps {
  /** where "back" goes — always a real URL, never history.back() */
  href: string;
  /** the destination's name: "Projects", "Settings", "Deploys" */
  label: string;
  className?: string;
}

/** "← Projects": the one back affordance of focused flows (04, 33) and page headers (30, 43, 50). */
export function BackLink({ href, label, className }: BackLinkProps) {
  return (
    <Link
      href={href}
      className={cx(
        "-mx-1.5 inline-flex min-h-8 items-center gap-2 rounded-ctl px-1.5 text-[14px] font-medium text-ink-mute transition-colors hover:text-ink [@media(pointer:coarse)]:min-h-11",
        className
      )}
    >
      <ArrowLeft aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} />
      <span>{label}</span>
    </Link>
  );
}
