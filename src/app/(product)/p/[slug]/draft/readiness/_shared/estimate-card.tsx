"use client";
import type { ReactNode } from "react";
import { Wallet } from "lucide-react";
import { DetailCard } from "@/components/flow/detail-card";
import { SimulatedChip } from "@/components/screens/badges";
import { Tooltip } from "@/components/ui/tooltip";
import { cx } from "@/lib/format";
import type { ReleaseEstimate } from "@/lib/view/plan-release-readiness";

const CHANGE_TONE = { increase: "text-signal-text", decrease: "text-ok", neutral: "text-ink" } as const;

/**
 * 49 "Monthly estimate" card: Current / This draft / After deployment as drawn
 * (a vertical list — the kit's `EstimateBlock` draws Current → After side by
 * side), the honest "est." provenance line, and a slot for the card's actions.
 */
export function MonthlyEstimateCard({ estimate, children }: { estimate: ReleaseEstimate; children?: ReactNode }) {
  return (
    <DetailCard icon={<Wallet aria-hidden="true" className="h-[18px] w-[18px]" strokeWidth={1.75} />} title="Monthly estimate" divided={false}>
      <dl className="flex flex-col text-[14px]">
        <div className="flex items-center justify-between gap-4 py-2">
          <dt className="text-ink-mute">Current</dt>
          <dd className="font-medium text-ink tabular-nums">{estimate.current}</dd>
        </div>
        <div className="flex items-center justify-between gap-4 py-2">
          <dt className="text-ink-mute">This draft</dt>
          <dd className={cx("font-medium tabular-nums", CHANGE_TONE[estimate.changeTone])}>{estimate.change}</dd>
        </div>
        <div className="mt-2 flex items-center justify-between gap-4 border-t border-line pt-4 text-[16px]">
          <dt className="font-semibold text-ink">After deployment</dt>
          <dd className="font-semibold text-ink tabular-nums">{estimate.after}</dd>
        </div>
      </dl>
      <p className="mt-3 flex flex-wrap items-center gap-2 text-[12.5px] leading-5 text-ink-mute">
        <span>
          Estimates{" "}
          {estimate.basisLabel ? (
            <Tooltip label={estimate.basisLabel}>
              <span tabIndex={0} className="underline decoration-dotted underline-offset-2">
                (est.)
              </span>
            </Tooltip>
          ) : (
            "(est.)"
          )}
        </span>
        {estimate.simulated && <SimulatedChip title="Sandbox runs nothing billable; prices are the cloud equivalent." />}
      </p>
      {children && <div className="mt-5 flex flex-col gap-3">{children}</div>}
    </DetailCard>
  );
}
