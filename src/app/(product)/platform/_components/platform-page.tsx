/**
 * The frame of every Platform page under the Settings sub-navigation: the kit page header
 * (back link, title, meta, actions), the authenticator notice the platform layout always
 * carried, the evidence notice where the page reads stored cloud state, then the page body.
 * The column width and gutters come from the platform layout (`PageLayout width="document"`).
 */
import type { ReactNode } from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import { PageHeader, type PageHeaderProps } from "@/components/screens/page-header";
import { Callout } from "@/components/ui/callout";
import { cx } from "@/lib/format";
import { EvidenceNote } from "./page-state";

export interface PlatformPageProps extends Omit<PageHeaderProps, "children" | "className"> {
  /** show the "Evidence: contract" honesty notice (pages that read stored cloud state) */
  evidence?: boolean;
  /** header-owned content under the meta line, e.g. a filter row */
  headerChildren?: ReactNode;
  children?: ReactNode;
  className?: string;
}

/** Privileged actions on these pages ask for a fresh authenticator check. */
export function StepUpNotice() {
  return (
    <Callout tone="info" compact icon={<ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-info" aria-hidden="true" />}>
      Privileged actions require authenticator verification.{" "}
      <Link href="/account/mfa/challenge" className="font-medium text-signal-text underline underline-offset-4">Verify your authenticator</Link>.
    </Callout>
  );
}

/** A navigation that looks like the kit's quiet/primary `Button` (md). The kit has no link button. */
export function PlatformLinkButton({ href, children, variant = "quiet", icon }: { href: string; children: ReactNode; variant?: "quiet" | "primary"; icon?: ReactNode }) {
  return (
    <Link
      href={href}
      className={cx(
        "inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-ctl px-4 text-[14px] font-semibold transition-colors duration-[var(--dur-fast)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
        variant === "primary"
          ? "border border-transparent bg-signal text-on-signal hover:bg-signal-strong"
          : "border border-control-line bg-bg2 text-ink hover:border-line-strong hover:bg-inset"
      )}
    >
      {icon && <span aria-hidden="true" className="inline-flex [&_svg]:h-4 [&_svg]:w-4">{icon}</span>}
      {children}
    </Link>
  );
}

export function PlatformPage({ evidence = false, headerChildren, children, className, ...header }: PlatformPageProps) {
  return (
    <>
      <PageHeader {...header}>{headerChildren}</PageHeader>
      <div className="mb-8 space-y-3">
        <StepUpNotice />
        {evidence && <EvidenceNote />}
      </div>
      <div className={cx("space-y-8", className)}>{children}</div>
    </>
  );
}

/** Small accent links inside platform pages: accessible accent text, underline on hover. */
export const TEXT_LINK = "text-signal-text underline-offset-4 hover:underline";
