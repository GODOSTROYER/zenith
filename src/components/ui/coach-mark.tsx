"use client";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { ArrowRight, X } from "lucide-react";
import { cx } from "@/lib/format";

export type CoachPlacement = "right" | "left" | "bottom" | "top";

export interface CoachAction {
  label: string;
  onClick: () => void;
}

export interface CoachMarkProps {
  open: boolean;
  /** ✕, Esc, and usually the secondary action ("Skip tour") */
  onClose: () => void;
  /** the element being explained: a ref, or a CSS selector resolved on open */
  anchor: RefObject<HTMLElement | null> | string | null;
  /** "Start your first project" */
  title: ReactNode;
  /** one or two sentences */
  children?: ReactNode;
  /** leading mark in the overline (the Gimbal mark on 54) */
  mark?: ReactNode;
  /** overline context: "Workspace" */
  context?: ReactNode;
  /** step count, rendered "1 of 4" */
  step?: { current: number; total: number };
  /** the forward action: "Show me around", "Next" */
  primary?: CoachAction;
  /** the quiet action: "Skip tour", "Back" */
  secondary?: CoachAction;
  /** preferred side of the anchor; flips when it does not fit */
  placement?: CoachPlacement;
  /** Keep a visible ancestor clear as well as the anchor. A display:contents ancestor has no box. */
  keepClear?: string;
  /** draw the accent ring around the anchor */
  highlight?: boolean;
  /** accessible name of ✕ */
  closeLabel?: string;
  className?: string;
}

const WIDTH = 352;
const GAP = 14;
const MARGIN = 12;
const RING = 4;

interface Layout {
  top: number;
  left: number;
  side: CoachPlacement;
  arrow: number;
  ring: { top: number; left: number; width: number; height: number } | null;
}

const ORDER: Record<CoachPlacement, CoachPlacement[]> = {
  right: ["right", "left", "bottom", "top"],
  left: ["left", "right", "bottom", "top"],
  bottom: ["bottom", "top", "right", "left"],
  top: ["top", "bottom", "right", "left"],
};

/**
 * Where the card goes: the first side in preference order where it fits,
 * clamped into the viewport, plus the arrow offset along the touching edge.
 * Pure — exported for tests.
 */
export function placeCoach(
  anchor: { top: number; left: number; width: number; height: number },
  card: { width: number; height: number },
  viewport: { width: number; height: number },
  prefer: CoachPlacement = "right",
  clearance?: { top: number; left: number; width: number; height: number }
): Omit<Layout, "ring"> {
  const area = clearance ?? anchor;
  const fits = (side: CoachPlacement) => {
    if (side === "right") return area.left + area.width + GAP + card.width <= viewport.width - MARGIN;
    if (side === "left") return area.left - GAP - card.width >= MARGIN;
    if (side === "bottom") return area.top + area.height + GAP + card.height <= viewport.height - MARGIN;
    return area.top - GAP - card.height >= MARGIN;
  };
  const freeSide = ORDER[prefer].find(fits);
  // If no side clears a large group (short or zoomed viewport), prioritise
  // the actual control instead of clamping a distant card over it.
  if (!freeSide && clearance) return placeCoach(anchor, card, viewport, prefer);
  const side = freeSide ?? "bottom";
  const cx0 = anchor.left + anchor.width / 2;
  const cy0 = anchor.top + anchor.height / 2;
  let top: number;
  let left: number;
  if (side === "right" || side === "left") {
    left = side === "right" ? area.left + area.width + GAP : area.left - GAP - card.width;
    top = cy0 - card.height / 2;
  } else {
    top = side === "bottom" ? area.top + area.height + GAP : area.top - GAP - card.height;
    left = cx0 - card.width / 2;
  }
  const maxLeft = Math.max(MARGIN, viewport.width - MARGIN - card.width);
  const maxTop = Math.max(MARGIN, viewport.height - MARGIN - card.height);
  left = Math.min(maxLeft, Math.max(MARGIN, left));
  // Clamp into the viewport only while the anchor is on screen: an anchor
  // scrolled out of view keeps its card beside it instead of pinning the card
  // to the viewport edge, far from what it explains.
  const anchorVisible = anchor.top + anchor.height > 0 && anchor.top < viewport.height;
  if (anchorVisible) top = Math.min(maxTop, Math.max(MARGIN, top));
  const arrow =
    side === "right" || side === "left"
      ? Math.min(card.height - 18, Math.max(18, cy0 - top))
      : Math.min(card.width - 18, Math.max(18, cx0 - left));
  return { top, left, side, arrow };
}

function resolve(anchor: CoachMarkProps["anchor"]): HTMLElement | null {
  if (!anchor) return null;
  if (typeof anchor === "string") {
    // Shells may render a desktop and a phone copy of one control. The
    // first DOM match can have no box; never position a coach mark at (0,0).
    return Array.from(document.querySelectorAll<HTMLElement>(anchor))
      .find((el) => el.getClientRects().length > 0) ?? null;
  }
  return anchor.current;
}

/**
 * A dark popover anchored to an element, with an accent ring around the
 * element (54, 55, 56). Portals to body (document coordinates), flips and clamps to the
 * viewport while the anchor is in view, follows scroll and resize. Non-modal: focus moves to it on open and returns
 * on close; Esc closes.
 */
export function CoachMark({
  open,
  onClose,
  anchor,
  title,
  children,
  mark,
  context,
  step,
  primary,
  secondary,
  placement = "right",
  keepClear,
  highlight = true,
  closeLabel = "Close tip",
  className,
}: CoachMarkProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const bodyId = `${id}-body`;
  const card = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const [layout, setLayout] = useState<Layout | null>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => setMounted(true), []);

  const measure = useCallback(() => {
    const el = resolve(anchor);
    const box = card.current;
    if (!box) return;
    const vw = window.visualViewport?.width ?? window.innerWidth;
    const vh = window.visualViewport?.height ?? window.innerHeight;
    const cardSize = { width: box.offsetWidth || WIDTH, height: box.offsetHeight || 200 };
    if (!el) {
      setLayout({
        top: Math.max(MARGIN, (vh - cardSize.height) / 2) + window.scrollY,
        left: Math.max(MARGIN, (vw - cardSize.width) / 2) + window.scrollX,
        side: "bottom",
        arrow: -1,
        ring: null,
      });
      return;
    }
    const r = el.getBoundingClientRect();
    const rect = { top: r.top, left: r.left, width: r.width, height: r.height };
    // Placed in viewport coordinates, then drawn in document coordinates
    // (position: absolute on body), so card and ring travel with the page —
    // between scroll events and in full-page captures — instead of staying
    // fixed to the viewport while the anchor moves.
    const sx = window.scrollX;
    const sy = window.scrollY;
    // The ring and arrow always aim at the actionable control. On a spacious
    // first-run layout, keep the surrounding instructions and links visible too.
    const group = keepClear ? el.closest(keepClear)?.getBoundingClientRect() : undefined;
    const clearance = group && group.width > 0 && group.height > 0 ? group : undefined;
    const at = placeCoach(rect, cardSize, { width: vw, height: vh }, clearance ? "bottom" : placement, clearance);
    setLayout({
      ...at,
      top: at.top + sy,
      left: at.left + sx,
      ring: { top: r.top - RING + sy, left: r.left - RING + sx, width: r.width + RING * 2, height: r.height + RING * 2 },
    });
  }, [anchor, placement, keepClear]);

  useLayoutEffect(() => {
    if (!open || !mounted) return;
    measure();
    const onMove = () => measure();
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    window.visualViewport?.addEventListener("resize", onMove);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(onMove) : null;
    const el = resolve(anchor);
    if (el) ro?.observe(el);
    if (card.current) ro?.observe(card.current);
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
      window.visualViewport?.removeEventListener("resize", onMove);
      ro?.disconnect();
    };
  }, [open, mounted, measure, anchor]);

  // Focus in on open, back out on close; Esc closes.
  useEffect(() => {
    if (!open || !mounted) return;
    const opener = document.activeElement as HTMLElement | null;
    const box = card.current;
    box?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      const focusInside = !box || box.contains(document.activeElement) || document.activeElement === document.body;
      if (focusInside && opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open, mounted]);

  if (!open || !mounted) return null;

  const side = layout?.side ?? "right";
  const arrowStyle =
    layout && layout.arrow >= 0
      ? side === "right"
        ? { left: -5, top: layout.arrow - 5 }
        : side === "left"
          ? { right: -5, top: layout.arrow - 5 }
          : side === "bottom"
            ? { top: -5, left: layout.arrow - 5 }
            : { bottom: -5, left: layout.arrow - 5 }
      : null;

  return createPortal(
    <>
      {highlight && layout?.ring && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-[60] rounded-[calc(var(--r-ctl)+4px)] border-[1.5px] border-signal motion-safe:transition-all motion-safe:duration-[var(--dur-fast)]"
          style={layout.ring}
        />
      )}
      <div
        ref={card}
        role="dialog"
        aria-modal="false"
        aria-labelledby={titleId}
        aria-describedby={children != null ? bodyId : undefined}
        tabIndex={-1}
        className={cx(
          "absolute z-[61] w-[352px] max-w-[calc(100vw-24px)] rounded-card border border-coach-line bg-coach px-5 pb-3.5 pt-4 text-on-coach shadow-overlay outline-none",
          !layout && "invisible",
          className
        )}
        style={layout ? { top: layout.top, left: layout.left } : { top: 0, left: 0 }}
      >
        {arrowStyle && (
          <span
            aria-hidden="true"
            className="absolute h-2.5 w-2.5 rotate-45 bg-coach"
            style={arrowStyle}
          />
        )}
        <div data-coach-top="" className="flex items-start justify-between gap-3">
          <p className="flex min-w-0 items-center gap-2 font-mono text-[12px] leading-5 text-on-coach/70">
            {mark && (
              <span data-coach-mark="" aria-hidden="true" className="-my-[3px] -ml-px inline-flex shrink-0 [&_svg]:h-[26px] [&_svg]:w-[26px]">
                {mark}
              </span>
            )}
            {context != null && <span className="truncate">{context}</span>}
            {context != null && step && <span aria-hidden="true" className="mx-2">·</span>}
            {step && (
              <span className="shrink-0" data-coach-count="">
                {step.current} of {step.total}
              </span>
            )}
          </p>
          <button
            type="button"
            onClick={onClose}
            data-coach-close=""
            aria-label={closeLabel}
            className="-m-1.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-ctl text-on-coach/80 hover:text-on-coach [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
        {step && <span data-coach-progress="" className="hidden" aria-hidden="true">
          {Array.from({ length: step.total }, (_, i) => <i key={i} data-done={i < step.current ? "" : undefined} />)}
        </span>}
        <h2 id={titleId} className="mt-3 text-[16px] font-semibold leading-6">
          {title}
        </h2>
        {children != null && (
          <div id={bodyId} className="mt-1 text-[14px] leading-[21px] text-on-coach/90">
            {children}
          </div>
        )}
        {(primary || secondary) && (
          <div data-coach-actions="" className="mt-5 flex items-center justify-between gap-3">
            {secondary ? (
              <button
                type="button"
                onClick={secondary.onClick}
                className="inline-flex h-11 items-center rounded-ctl px-3 text-[14px] font-medium text-on-coach hover:bg-coach-line/40"
              >
                {secondary.label}
              </button>
            ) : (
              <span />
            )}
            {primary && (
              <button
                type="button"
                data-coach-next=""
                onClick={primary.onClick}
                className="inline-flex h-11 items-center rounded-ctl bg-signal px-[18px] text-[14px] font-semibold text-on-signal hover:bg-signal-strong"
              >
                {primary.label}
                <ArrowRight aria-hidden="true" data-coach-next-arrow="" className="hidden h-3.5 w-3.5" />
              </button>
            )}
          </div>
        )}
      </div>
    </>,
    document.body
  );
}
