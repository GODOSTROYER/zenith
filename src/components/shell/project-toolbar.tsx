"use client";
/**
 * The row under the project bar (05, 07–10): hosting on the left, the view
 * tabs in the centre, and on the right either what a page put in
 * `<ToolbarRight>` or the default "Est. $65/mo · Add service".
 *
 * Phones (05, 07): the tabs take the full width first; on the canvas a second
 * row carries hosting and "$65/mo · Add service".
 */
import { useCallback, useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { FLAT_FALLBACK_LABEL, NO_BILLING_DISCLAIMER } from "@/components/cost/cost-provenance";
import { pendingChangeCount } from "@/components/cost/running-cost-model";
import { Popover } from "@/components/ui/popover";
import { money } from "@/lib/view/cost";
import { cx } from "@/lib/format";
import { useChromeSlots } from "./chrome-slot";
import { HostingSelector } from "./hosting-selector";
import { useProjectData } from "./project-context";
import { useProjectHref } from "./use-project-href";
import { ViewTabs } from "./view-tabs";
import { TOOLBAR_GROUP } from "./chrome-styles";

/** "Est. $65/mo" — the working configuration's projected estimate, with its provenance one press away. */
export function CostPill() {
  const { selectedEnv, selectedEnvId, changesets } = useProjectData();
  const href = useProjectHref();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const changeset = changesets[selectedEnvId];
  const pricing = changeset?.cost;
  const amount = money(changeset ? changeset.projectedMonthlyUsd : NaN, { perMonth: true });
  const pending = pendingChangeCount(changeset);
  const where = selectedEnv?.name ?? "this environment";

  return (
    <Popover
      open={open}
      onClose={close}
      label="Estimated monthly cost"
      role="dialog"
      width={300}
      trigger={
        <button
          type="button"
          data-tour="cost"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`Estimated ${amount} for ${where}${pricing?.simulated ? ", simulated" : ""}${pending ? `, ${pending} pending change${pending === 1 ? "" : "s"}` : ""}`}
          onClick={() => setOpen((o) => !o)}
          className="inline-flex h-full shrink-0 items-center gap-1.5 rounded-[5px] px-2 text-[14px] text-ink lg:px-3 outline-none hover:bg-inset focus-visible:ring-2 focus-visible:ring-focus"
        >
          <span className="text-[13px] text-ink-mute">Est.</span>
          <span className="font-semibold tnum">{amount}</span>
          {pricing?.simulated && <span className="hidden text-[12px] text-ink-faint lg:inline">Simulated</span>}
          {pending > 0 && (
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-signal" title={`${pending} pending`} />
          )}
        </button>
      }
    >
      <div className="px-4 py-3 text-[13px] leading-relaxed text-ink-mute">
        <p>
          <span className="font-semibold text-ink tnum">{amount}</span> est. — the monthly list-price estimate of the
          working configuration in {where}.
        </p>
        {pricing?.label && <p className="mt-1.5">{pricing.label}</p>}
        {pricing?.simulated && <p className="mt-1.5">Simulated: nothing is billed.</p>}
        {pricing?.basis === "flat_fallback" && <p className="mt-1.5 text-warn">{FLAT_FALLBACK_LABEL}.</p>}
        <p className="mt-1.5 text-ink-faint">{NO_BILLING_DISCLAIMER}</p>
      </div>
      <div className="border-t border-line px-4 py-2.5 text-[13px]">
        {pending > 0 ? (
          <Link
            href={href("", { panel: "review" })}
            onClick={close}
            className="font-semibold text-signal-text underline-offset-4 hover:underline"
          >
            Review {pending} pending change{pending === 1 ? "" : "s"} →
          </Link>
        ) : (
          <span className="text-ink-mute">Nothing is waiting to deploy to {where}.</span>
        )}
      </div>
    </Popover>
  );
}

function AddService() {
  const href = useProjectHref();
  return (
    <Link
      href={href("", { panel: "add-service" })}
      data-tour="add-service"
      className={cx(
        "inline-flex h-full shrink-0 items-center gap-1.5 rounded-[5px] bg-signal px-2.5 text-[14px] font-semibold lg:px-3.5 text-on-signal outline-none",
        "transition-colors duration-[var(--dur-fast)] hover:bg-signal-strong focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-1"
      )}
    >
      <Plus className="h-4 w-4" strokeWidth={2.25} aria-hidden="true" />
      Add service
    </Link>
  );
}

/** The default right side: "Est. $65/mo" and Add service in one frame. */
function DefaultRight() {
  return (
    <div className={cx(TOOLBAR_GROUP, "shrink-0 gap-1 p-1 [@media(pointer:coarse)]:h-12")}>
      <CostPill />
      <AddService />
    </div>
  );
}

export function ProjectToolbar({ slot }: { slot: (node: HTMLDivElement | null) => void }) {
  const pathname = usePathname() ?? "";
  const { toolbarRightClaims } = useChromeSlots();
  const claimed = toolbarRightClaims > 0;
  const panel = useSearchParams()?.get("panel");
  const onCanvas = /^\/p\/[^/]+\/?$/.test(pathname);

  const simulation = onCanvas && panel === "simulate";

  return (
    <div
      role="region"
      aria-label="Project toolbar"
      className={cx("relative z-10 shrink-0 px-3 pt-2 pb-1 lg:px-7 lg:pt-5 lg:pb-2", onCanvas ? "bg-canvas" : "bg-bg0")}
    >
      {/*
        Desktop: hosting · tabs · right side, the tabs centred on the page.
        Phones and narrow windows: the tabs take the first row; hosting and
        the right side share the second, which only the canvas shows unless a
        page put something in <ToolbarRight>.
      */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] lg:gap-4">
        <ViewTabs className="order-1 col-span-2 w-full lg:order-2 lg:col-span-1 lg:w-auto" />
        <div className={cx("order-2 min-w-0 justify-start *:min-w-0 *:flex-1 lg:order-1 lg:flex lg:*:flex-none", onCanvas && !simulation ? "flex" : "hidden")}>
          <HostingSelector className="max-w-full min-w-0 flex-1 lg:flex-none" />
        </div>
        <div
          className={cx(
            "order-3 min-w-0 items-center justify-end gap-2 lg:flex",
            simulation ? "hidden" : onCanvas ? "flex" : claimed ? "col-span-2 flex lg:col-span-1" : "hidden"
          )}
        >
          <div ref={slot} className="flex items-center gap-2 empty:hidden" />
          {!claimed && <DefaultRight />}
        </div>
      </div>
    </div>
  );
}
