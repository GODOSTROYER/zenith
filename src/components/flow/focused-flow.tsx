import type { ReactNode } from "react";
import { cx } from "@/lib/format";
import { BackLink } from "./back-link";
import styles from "./focused-flow.module.css";

export type FocusedFlowWidth = "narrow" | "wide";
export type FocusedFlowAlign = "start" | "center";
export type FocusedFlowPlacement = "top" | "center";
export type FocusedFlowGround = "plain" | "canvas" | "dots";

export interface FocusedFlowProps {
  /** the flow's one H1: "New project", "Add your first service", "Connect GitHub" */
  title: ReactNode;
  /** one line under the title: "Choose what you want to run or connect." */
  subtitle?: ReactNode;
  /** top-left of the page area, outside the column: "← Projects" (04), "← Back" (33) */
  back?: { href: string; label: string };
  /** top-right of the page area, level with `back`: "Simulate changes", "Explain" (04b) */
  topActions?: ReactNode;
  /** above the title: an `IconTile` (03), the first-service artwork (04), paired marks (33) */
  illustration?: ReactNode;
  /** `narrow` 480px (03 New project); `wide` 520px (04, 04b, 33, 34) */
  width?: FocusedFlowWidth;
  /** `start` left-aligns the heading (03); `center` centres it (04, 04b–e, 33, 34) */
  align?: FocusedFlowAlign;
  /** `center` sits the column in the middle of the page area (04c–04e status screens) */
  placement?: FocusedFlowPlacement;
  /** `plain` page ground (03, 04); `canvas` grey ground (34); `dots` the dotted canvas (04b–04e, 33) */
  ground?: FocusedFlowGround;
  /** under the body: usually `FlowActions` */
  footer?: ReactNode;
  /** the flow's content: a field, a `ChoiceList`, a `DetailCard`, a `StatusCard` */
  children?: ReactNode;
  /** id of the H1, for `aria-labelledby` on a form inside the flow */
  titleId?: string;
  className?: string;
}

const WIDTHS: Record<FocusedFlowWidth, string> = {
  narrow: "max-w-[480px]",
  wide: "max-w-[520px]",
};

const GROUNDS: Record<FocusedFlowGround, string | undefined> = {
  plain: undefined,
  canvas: styles.canvas,
  dots: styles.dots,
};

/**
 * The centred single-column page of a focused flow (03, 04, 04b–04e, 33, 34).
 * Renders inside the page area only — the minimal top bar is the shell's.
 */
export function FocusedFlow({
  title,
  subtitle,
  back,
  topActions,
  illustration,
  width = "wide",
  align = "center",
  placement = "top",
  ground = "plain",
  footer,
  children,
  titleId,
  className,
}: FocusedFlowProps) {
  const hasTopRow = Boolean(back || topActions);
  const centered = align === "center";
  return (
    <div className={cx("flex min-h-full flex-col", GROUNDS[ground], className)}>
      {hasTopRow && (
        <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 pt-3 sm:px-10 sm:pt-6">
          {back ? <BackLink href={back.href} label={back.label} /> : <span aria-hidden="true" />}
          {topActions && <div className="flex flex-wrap items-center justify-end gap-2">{topActions}</div>}
        </div>
      )}
      <div
        className={cx(
          "flex w-full flex-1 flex-col px-5 pb-16 sm:px-8",
          placement === "center" ? "justify-center py-10" : hasTopRow ? "pt-10 sm:pt-16" : "pt-12 sm:pt-24"
        )}
      >
        <div className={cx("mx-auto flex w-full flex-col", WIDTHS[width], centered && "items-center text-center")}>
          {illustration && <div className="mb-6">{illustration}</div>}
          <h1 id={titleId} className="app-page-title">
            {title}
          </h1>
          {subtitle && <p className="mt-3 text-[15px] leading-relaxed text-ink-mute">{subtitle}</p>}
          {children && <div className="mt-8 w-full text-left">{children}</div>}
          {footer && <div className="mt-8 w-full">{footer}</div>}
        </div>
      </div>
    </div>
  );
}

export type FlowActionsLayout = "fill" | "spread" | "end" | "center";

export interface FlowActionsProps {
  /** the way out or the lesser choice: "Cancel", "Edit draft", "Review draft" */
  secondary?: ReactNode;
  /** the one primary button: "Create project", "Deploy service", "Authorize GitHub" */
  primary?: ReactNode;
  /**
   * `fill` — both stretch, primary takes the larger share (04b, 04e, 33);
   * `spread` — natural widths at opposite ends (03);
   * `end` — natural widths, right-aligned (42 project costs);
   * `center` — natural widths, centred (04d "Back to projects").
   */
  layout?: FlowActionsLayout;
  className?: string;
}

/** Secondary on the left, primary on the right; same order on phones (as drawn on 03 and 04b). */
export function FlowActions({ secondary, primary, layout = "fill", className }: FlowActionsProps) {
  if (layout === "fill") {
    return (
      <div
        className={cx(
          "grid w-full gap-3 [&>*>*]:w-full",
          secondary && primary ? "grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)]" : "grid-cols-1",
          className
        )}
      >
        {secondary && <div className="min-w-0">{secondary}</div>}
        {primary && <div className="min-w-0">{primary}</div>}
      </div>
    );
  }
  return (
    <div
      className={cx(
        "flex w-full flex-wrap items-center gap-3",
        layout === "spread" && "justify-between",
        layout === "end" && "justify-end",
        layout === "center" && "justify-center",
        className
      )}
    >
      {secondary}
      {primary}
    </div>
  );
}
