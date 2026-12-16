"use client";
/**
 * Small pieces 34 and 46 share. Candidates for `src/components/cloud-accounts/`
 * at integration (see the S3 progress file, Shared requests).
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { cx } from "@/lib/format";
import { ProviderMark } from "@/components/marks/provider-mark";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { ErrorNote } from "@/components/screens/action-confirm";
import type { AvailabilityLabel } from "@/lib/view/setup-connections";
import type { ProviderMarkKind } from "@/lib/view/mark-kinds";

/**
 * A link drawn as the kit's quiet (or primary) button. The kit's `Button` is a
 * `<button>` only; navigation must stay a link (shared request: `LinkButton`).
 */
export function LinkButton({
  href,
  children,
  icon,
  variant = "quiet",
  block,
  className,
}: {
  href: string;
  children: ReactNode;
  icon?: ReactNode;
  variant?: "quiet" | "primary";
  block?: boolean;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cx(
        "inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-ctl border px-4 text-[14px] transition-colors duration-[var(--dur-fast)]",
        variant === "quiet"
          ? "border-control-line bg-bg2 font-medium text-ink hover:border-line-strong hover:bg-inset"
          : "border-transparent bg-signal font-semibold text-on-signal hover:bg-signal-strong",
        block && "w-full",
        className
      )}
    >
      {icon}
      {children}
    </Link>
  );
}

/** A provider mark, or nothing when the id has none (the name carries it). */
export function Mark({ kind, size = 24 }: { kind: ProviderMarkKind | null; size?: number }) {
  return kind ? <ProviderMark provider={kind} size={size} /> : null;
}

/** Preview / Planned / Simulated (D2), with the honest sentence as its tooltip. */
export function AvailabilityChip({ label }: { label: AvailabilityLabel | null }) {
  if (!label) return null;
  return (
    <Tooltip label={label.description}>
      <span tabIndex={0} className="inline-flex rounded-full">
        <Chip tone={label.tone}>{label.label}</Chip>
      </span>
    </Tooltip>
  );
}

/** The page-area skeleton while bootstrap answers. */
export function CloudSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading cloud accounts" className="flex flex-col gap-3">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} height={64} />
      ))}
    </div>
  );
}

/** Bootstrap failed: say so, and offer the retry. */
export function CloudError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <ErrorNote error={error ?? new Error("Cloud accounts could not be loaded.")} className="w-full" />
      <Button variant="quiet" icon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />} onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
