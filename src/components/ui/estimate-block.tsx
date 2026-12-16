import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { cx } from "@/lib/format";

export type EstimateChangeTone = "increase" | "decrease" | "neutral";

export interface EstimateBlockProps {
  /** formatted current value: "$65/mo" */
  current: ReactNode;
  /** formatted value after the change: "$71/mo" */
  after: ReactNode;
  currentLabel?: ReactNode;
  afterLabel?: ReactNode;
  /** formatted difference: "+$6/mo"; omit to hide the change line */
  change?: ReactNode;
  changeLabel?: ReactNode;
  /** `increase` uses the accent text, `decrease` the ok colour, `neutral` ink */
  changeTone?: EstimateChangeTone;
  /**
   * provenance under the block — the honest "est." / example-data label (PLAN D2).
   * Required in spirit: every price in the product says it is an estimate.
   */
  note?: ReactNode;
  className?: string;
}

const CHANGE: Record<EstimateChangeTone, string> = {
  increase: "text-signal-text",
  decrease: "text-ok",
  neutral: "text-ink",
};

/** "Current $65/mo → After $71/mo" card with a "Change +$6/mo" line (14, 19, 35b, 48, 49). */
export function EstimateBlock({
  current,
  after,
  currentLabel = "Current",
  afterLabel = "After deployment",
  change,
  changeLabel = "Change",
  changeTone = "increase",
  note,
  className,
}: EstimateBlockProps) {
  return (
    <div className={cx("flex min-w-0 flex-col gap-3", className)}>
      <dl className="grid min-h-[84px] grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-card border border-line bg-bg2 px-4 py-3.5">
        <div className="min-w-0">
          <dt className="text-[13px] text-ink-mute">{currentLabel}</dt>
          <dd className="mt-1.5 truncate text-[19px] font-semibold leading-6 text-ink">{current}</dd>
        </div>
        <ArrowRight aria-hidden="true" className="h-4 w-4 text-ink-mute" />
        <div className="min-w-0">
          <dt className="text-[13px] text-ink-mute">{afterLabel}</dt>
          <dd className="mt-1.5 truncate text-[19px] font-semibold leading-6 text-ink">{after}</dd>
        </div>
      </dl>
      {change != null && (
        <dl className="flex items-center justify-between gap-4 text-[14px]">
          <dt className="text-ink-mute">{changeLabel}</dt>
          <dd className={cx("font-semibold", CHANGE[changeTone])}>{change}</dd>
        </dl>
      )}
      {note != null && <div className="text-[12.5px] leading-5 text-ink-mute">{note}</div>}
    </div>
  );
}
