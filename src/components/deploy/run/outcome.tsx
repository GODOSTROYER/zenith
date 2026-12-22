/**
 * The outcome layout of a finished deployment (16, 16b, 36; 50 reuses the card):
 *
 * - `OutcomeHeader` — tone icon (green ✓, red !, grey) + H1 + one sentence;
 * - `ReleaseCard` — the left card: change title / subtitle, Address, Provider,
 *   Region, Monthly estimate (est.), a rule, Previous revision (+ "Live");
 * - `OutcomeFooter` — left (secondary + Gimbal link) and right (secondary +
 *   primary); on phones the right group comes first, both as full-width rows;
 * - `LinkButton` / `GimbalLink` — links drawn as the kit's quiet / primary
 *   buttons and the "∞ What changed? ›" link.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRight, CircleAlert, CircleCheck, CircleMinus, ExternalLink, GitBranch } from "lucide-react";
import { GimbalMark } from "@/components/marks/gimbal-mark";
import { IconTile } from "@/components/ui/icon-tile";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { SimulatedChip as CostSimulatedChip } from "@/components/cost/cost-provenance";
import { SimulatedChip } from "@/components/screens/badges";
import { ADDRESS_SIMULATED } from "./live-revision-bar";
import type { ReleaseAddress } from "@/lib/view/deploys-run";
import { money } from "@/lib/view/cost";
import { cx } from "@/lib/format";

/* --------------------------------- header --------------------------------- */

export type OutcomeTone = "ok" | "err" | "idle";

export interface OutcomeHeaderProps {
  tone: OutcomeTone;
  /** "Revision 3 is live", "Deployment stopped" */
  title: ReactNode;
  /** Optional direct-link destination on the actual heading, not an orphan focusable span. */
  headingRef?: import("react").Ref<HTMLHeadingElement>;
  headingId?: string;
  /** "Health checks passed. Your app is now serving traffic on revision 3." */
  sentence?: ReactNode;
  /** chips after the title: Simulated */
  badges?: ReactNode;
  className?: string;
}

const TONE_ICON: Record<OutcomeTone, ReactNode> = {
  ok: <CircleCheck aria-hidden="true" className="h-7 w-7 text-ok sm:h-8 sm:w-8" strokeWidth={1.75} />,
  err: <CircleAlert aria-hidden="true" className="h-7 w-7 text-err sm:h-8 sm:w-8" strokeWidth={1.75} />,
  idle: <CircleMinus aria-hidden="true" className="h-7 w-7 text-ink-mute sm:h-8 sm:w-8" strokeWidth={1.75} />,
};

export function OutcomeHeader({ tone, title, sentence, badges, className,headingRef,headingId }: OutcomeHeaderProps) {
  return (
    <header className={cx("mb-8 min-w-0 sm:mb-12", className)}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        <span className="inline-flex shrink-0">{TONE_ICON[tone]}</span>
        <h1 ref={headingRef} id={headingId} tabIndex={headingId?-1:undefined} className="min-w-0 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus text-[26px] font-semibold leading-tight tracking-[-0.01em] text-ink sm:text-[32px]">{title}</h1>
        {badges && <span className="inline-flex flex-wrap items-center gap-2">{badges}</span>}
      </div>
      {sentence && <p className="mt-3 text-[15px] leading-6 text-ink-mute sm:mt-4">{sentence}</p>}
    </header>
  );
}

/* --------------------------------- footer --------------------------------- */

export interface OutcomeFooterProps {
  /** secondary action + Gimbal link ("Roll back", "What changed?") */
  left: ReactNode;
  /** secondary + primary ("View logs", "Back to Canvas") */
  right: ReactNode;
  className?: string;
}

export function OutcomeFooter({ left, right, className }: OutcomeFooterProps) {
  return (
    <footer
      className={cx(
        "mt-10 flex flex-col-reverse gap-4 border-t border-line pt-6 sm:mt-12 sm:flex-row sm:items-center sm:justify-between",
        className
      )}
    >
      <div className="grid grid-cols-2 items-center gap-3 sm:flex sm:flex-wrap sm:gap-6 [&>*]:justify-center sm:[&>*]:justify-start">{left}</div>
      <div className="grid grid-cols-2 items-center gap-3 sm:flex sm:flex-wrap [&>*]:w-full sm:[&>*]:w-auto">{right}</div>
    </footer>
  );
}

const LINK_BASE =
  "ui-button inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-ctl px-5 text-[14px] transition-colors duration-[var(--dur-fast)]";
const LINK_VARIANT = {
  primary: "border border-transparent bg-signal font-semibold text-on-signal hover:bg-signal-strong",
  quiet: "border border-control-line bg-bg2 font-medium text-ink hover:border-line-strong hover:bg-inset",
} as const;

export interface LinkButtonProps {
  href: string;
  variant?: keyof typeof LINK_VARIANT;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}

/** A navigation that looks like the kit's `Button` (lg) — the kit has no link button yet. */
export function LinkButton({ href, variant = "quiet", icon, children, className }: LinkButtonProps) {
  return (
    <Link href={href} className={cx(LINK_BASE, LINK_VARIANT[variant], className)}>
      {icon && <span aria-hidden="true" className="inline-flex [&_svg]:h-4 [&_svg]:w-4">{icon}</span>}
      {children}
    </Link>
  );
}

/** "∞ What changed? ›" — opens Gimbal with a seeded question. */
export function GimbalLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <Link
      href={href}
      className={cx(
        "inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-ctl px-1 text-[14px] font-medium text-ink hover:underline underline-offset-4",
        className
      )}
    >
      <GimbalMark size={22} />
      {children}
      <ChevronRight aria-hidden="true" className="h-4 w-4 text-ink-mute" />
    </Link>
  );
}

/* ------------------------------ release card ------------------------------ */

export interface ReleaseCardProps {
  /** the change: the revision message ("Add object storage") */
  title: ReactNode;
  /** one line under it ("2 created, 1 updated") */
  subtitle?: ReactNode;
  address?: ReleaseAddress | null;
  /** Offer the same-origin simulated preview; public-site verification is a separate capability. */
  showPreview?: boolean;
  /** provider display name ("Zenith", "Sandbox") */
  provider?: ReactNode;
  region?: ReactNode;
  /** the environment's monthly estimate, USD; always labelled est. */
  monthlyUsd?: number;
  /** the estimate is a sandbox/LocalStack AWS-equivalent */
  costSimulated?: boolean;
  /** the revision live before this deployment; null = this was the first */
  previous?: { number: number | undefined; live: boolean } | null;
  /** extra rows before the rule */
  children?: ReactNode;
  /** a chip after the title (Example data) */
  badge?: ReactNode;
  className?: string;
}

export function ReleaseCard({
  title,
  subtitle,
  address,
  showPreview = false,
  provider,
  region,
  monthlyUsd,
  costSimulated,
  previous,
  children,
  badge,
  className,
}: ReleaseCardProps) {
  const addressValue = address ? (
    <span className="inline-flex min-w-0 items-center justify-end gap-2">
      {showPreview && address.previewHref ? (
        <a
          href={address.previewHref}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-w-0 items-center gap-2 font-mono text-[13px] text-signal-text hover:underline underline-offset-4"
        >
          <span className="min-w-0 truncate">Open simulated preview</span>
          <ExternalLink aria-hidden="true" className="h-4 w-4 shrink-0" />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      ) : (
        <span className="min-w-0 truncate font-mono text-[13px] text-ink">{address.host}</span>
      )}
      {address.simulated && <SimulatedChip title={ADDRESS_SIMULATED} />}
    </span>
  ) : null;
  return (
    <section className={cx("min-w-0 rounded-card border border-line bg-bg2 px-5 pb-3 pt-5 sm:px-6 sm:pt-6", className)}>
      <div className="flex min-w-0 items-center gap-3.5 border-b border-line pb-5">
        <IconTile size={36}>
          <GitBranch />
        </IconTile>
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-2 text-[16px] font-semibold leading-6 text-ink [overflow-wrap:anywhere]">
            {title}
            {badge}
          </h2>
          {subtitle && <p className="text-[13.5px] text-ink-mute">{subtitle}</p>}
        </div>
      </div>
      <KeyValueList className="py-3" aria-label="Release">
        {addressValue && <KeyValueRow label={showPreview && address?.previewHref ? "Preview" : "Reported address"} value={addressValue} className="min-h-[43px]" />}
        {provider && <KeyValueRow className="hidden min-h-[43px] sm:flex" label="Provider" value={provider} />}
        {region && <KeyValueRow className="hidden min-h-[43px] sm:flex" label="Region" value={region} mono />}
        {monthlyUsd !== undefined && (
          <KeyValueRow
            className="min-h-[43px]"
            label="Monthly estimate"
            value={
              <span className="inline-flex items-center gap-2">
                <span className="text-[14px] font-semibold text-ink">
                  {money(monthlyUsd, { perMonth: true })} <span className="font-normal text-ink-mute">est.</span>
                </span>
                {costSimulated && <CostSimulatedChip />}
              </span>
            }
          />
        )}
        {children}
      </KeyValueList>
      {previous !== undefined && (
        <KeyValueList className="hidden border-t border-line py-3 sm:flex" aria-label="Previous revision">
          <KeyValueRow
            className="min-h-[43px]"
            label="Previous revision"
            value={
              previous === null
                ? "None — first deployment"
                : (
                    <span className="text-[14px] font-semibold text-ink">
                      {previous.number !== undefined ? `Revision ${previous.number}` : "Earlier revision"}
                      {previous.live && <span> · Recorded</span>}
                    </span>
                  )
            }
          />
        </KeyValueList>
      )}
    </section>
  );
}
