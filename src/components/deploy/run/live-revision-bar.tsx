/**
 * "● Revision 2 is live · Traffic switches after the health checks pass." with
 * the address on the right (15, 50 state 3). True by construction: the
 * engine moves `Environment.deployedRevisionId` only when a deployment
 * succeeds, so while one runs the revision that was live stays live.
 *
 * `action` is the page's quiet control ("Cancel deployment"): below the bar
 * on the right on wide screens, on the right of the live line on phones.
 */
import type { ReactNode } from "react";
import { StatusDot } from "@/components/ui/status-dot";
import { SimulatedChip } from "@/components/screens/badges";
import type { ReleaseAddress } from "@/lib/view/deploys-run";
import { cx } from "@/lib/format";

/** tooltip of the Simulated chip beside a sandbox address */
export const ADDRESS_SIMULATED =
  "Nothing real answers at this address: the Sandbox provider made it up. Its preview opens the simulated service.";

export interface LiveRevisionBarProps {
  /** the revision live in the environment right now; null when nothing is live yet */
  liveRevisionNumber: number | null | undefined;
  /** defaults to "Traffic switches after the health checks pass." */
  sentence?: ReactNode;
  /** the address (mono), from url outputs or the manifest route host */
  address?: ReleaseAddress | null;
  /** replaces the address on the right */
  right?: ReactNode;
  action?: ReactNode;
  className?: string;
}

export function LiveRevisionBar({ liveRevisionNumber, sentence, address, right, action, className }: LiveRevisionBarProps) {
  const live = liveRevisionNumber != null;
  const said =
    sentence ?? (live ? "Traffic switches after the health checks pass." : "Traffic starts after the health checks pass.");
  const trailing =
    right ??
    (address ? (
      <span className="inline-flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate font-mono text-[13px] text-ink-mute">{address.host}</span>
        {address.simulated && <SimulatedChip title={ADDRESS_SIMULATED} />}
      </span>
    ) : null);
  return (
    <div className={cx("border-t border-line pt-6 sm:pt-7", className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 sm:items-center">
        <p className="flex min-w-0 flex-[1_1_auto] flex-col gap-1 text-[14px] sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3">
          <span className="inline-flex items-center gap-2.5 font-semibold text-ink">
            <StatusDot status={live ? "ok" : "idle"} size={6} label={live ? "Live" : "Nothing live"} />
            {live ? `Revision ${liveRevisionNumber} is live` : "Nothing is live yet"}
          </span>
          <span className="pl-[16px] text-ink-mute sm:pl-0">{said}</span>
        </p>
        {action && <div className="shrink-0 sm:hidden">{action}</div>}
        {trailing && <div className="hidden min-w-0 shrink sm:block">{trailing}</div>}
      </div>
      {trailing && <div className="mt-2 pl-[16px] sm:hidden">{trailing}</div>}
      {action && <div className="mt-6 hidden justify-end sm:flex">{action}</div>}
    </div>
  );
}
