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

import {coachClearanceBounds,coachElementLayout,type CoachLayout,type CoachPlacement} from "./coach-placement";
export {placeCoach} from "./coach-placement";
export type {CoachPlacement} from "./coach-placement";

export interface CoachAction {
  label: string;
  onClick: () => void;
}

export interface CoachMarkProps {
  open: boolean;
  /** Temporary close (button or Escape); explicit Skip/Finish are separate controller actions. */
  onClose: () => void;
  /** the element being explained: a ref, or a CSS selector resolved on open */
  anchor: RefObject<HTMLElement | null> | string | null;
  /** Static, registered UI hook only, never a customer- or project-specific identifier. */
  anchorId?: string;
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
  /** Capture the deliberate launcher, even when it was in a menu which then unmounted. */
  returnFocusTo?: HTMLElement | null;
  /** Ref-backed authority/route guard from the signed controller; never restore into another person's view. */
  canRestoreFocus?: () => boolean;
  /** A changed real instruction moves focus to its new heading; passive refresh never re-announces it. */
  focusStepKey?: string;
  /** Ambient, unsolicited one-shot tips may render without interrupting typing. */
  focusOnOpen?: boolean;
  className?: string;
}

const WIDTH = 352;
const MARGIN = 12;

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
  anchorId,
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
  returnFocusTo,canRestoreFocus,focusStepKey,focusOnOpen=true,
  className,
}: CoachMarkProps) {
  const id = useId();
  const titleId = `${id}-title`;
  const bodyId = `${id}-body`;
  const contextId = `${id}-context`;
  const heading=useRef<HTMLHeadingElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);
  const [layout, setLayout] = useState<CoachLayout | null>(null);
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
    const clearance = coachClearanceBounds(el,keepClear);
    setLayout(coachElementLayout(rect,cardSize,{width:vw,height:vh},placement,clearance,{x:sx,y:sy}));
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

  const latest=useRef({anchor,returnFocusTo,canRestoreFocus,focusOnOpen});
  useLayoutEffect(()=>{latest.current={anchor,returnFocusTo,canRestoreFocus,focusOnOpen};},[anchor,returnFocusTo,canRestoreFocus,focusOnOpen]);
  const ownership=useRef<{opener:HTMLElement|null;owns:boolean;lastStep?:string;sessionStarted:boolean}|null>(null);
  const positioned=!!layout;
  const stepKey=focusStepKey??(step?String(step.current):"tip");
  useLayoutEffect(()=>{
    if(!open||!mounted||!positioned||!card.current)return;
    const box=card.current,doc=box.ownerDocument,initial=doc.activeElement;
    const job={opener:latest.current.returnFocusTo??(initial instanceof HTMLElement?initial:null),owns:false,lastStep:undefined as string|undefined,sessionStarted:false};
    ownership.current=job;
    const onFocus=(e:FocusEvent)=>{if(e.target instanceof Node&&e.target!==doc.body)job.owns=box.contains(e.target);};
    const onKey=(e:KeyboardEvent)=>{
      // A non-modal hint doesn't consume Escape from an unrelated input or modal.
      if(e.key!=="Escape"||e.defaultPrevented||!(box.contains(doc.activeElement)||(doc.activeElement===doc.body&&job.owns)))return;
      e.preventDefault();close.current();
    };
    doc.addEventListener("focusin",onFocus);doc.addEventListener("keydown",onKey);
    return ()=>{
      doc.removeEventListener("focusin",onFocus);doc.removeEventListener("keydown",onKey);ownership.current=null;
      if(!job.owns||!(box.contains(doc.activeElement)||doc.activeElement===doc.body)||latest.current.canRestoreFocus?.()===false)return;
      const allowed=(el:HTMLElement|null|undefined):boolean=>{
        if(!el||!el.isConnected||el===doc.body||el===doc.documentElement||box.contains(el)||!el.matches('a[href],button,input,select,textarea,summary,[tabindex]')||el.matches(':disabled,[aria-disabled=true]')||el.closest('[hidden],[inert],[aria-hidden=true]'))return false;
        const style=doc.defaultView?.getComputedStyle(el);if(style?.visibility==="hidden"||style?.display==="none")return false;
        return !doc.body.getClientRects().length||el.getClientRects().length>0;
      };
      const current=resolve(latest.current.anchor);
      const fallback=allowed(current)?current:current?.querySelector<HTMLElement>('a[href],button:not(:disabled),[tabindex="0"],summary');
      // If the real opener and its original action vanished *within the same
      // admitted route*, use its already-focusable heading, never another view.
      const neutral=latest.current.canRestoreFocus ? doc.querySelector<HTMLElement>('main h1[tabindex="-1"],[role="main"] h1[tabindex="-1"]') : null;
      const target=allowed(job.opener)?job.opener:allowed(fallback)?fallback:allowed(neutral)?neutral:null;
      target?.focus({preventScroll:true});
      // Only an explicitly owned dismissal may bring its genuine launcher back into view.
      if(target&&doc.activeElement===target){const rect=target.getBoundingClientRect();
        if(rect.height>0&&(rect.bottom<=0||rect.top>=(doc.defaultView?.innerHeight??0)))target.scrollIntoView?.({block:"nearest",behavior:"instant"});}
    };
  },[open,mounted,positioned]);
  useLayoutEffect(()=>{
    const job=ownership.current,box=card.current,node=heading.current;if(!job||!box||!node||job.lastStep===stepKey)return;
    const first=!job.sessionStarted;job.lastStep=stepKey;job.sessionStarted=true;
    if((first&&!focusOnOpen)||(!first&&!job.owns))return;
    // The keyed heading is an actual new focus target, so there is one
    // semantic step announcement. No aria-live region repeats that instruction.
    node.focus({preventScroll:true});job.owns=box.contains(document.activeElement);
    const reveal=()=>{if(document.activeElement!==node||!box.isConnected)return;const rect=box.getBoundingClientRect();
      const titleRect=node.getBoundingClientRect();
      if(rect.height>0&&(rect.bottom<=0||rect.top>=window.innerHeight))box.scrollIntoView?.({block:"nearest",behavior:"instant"});
      else if(titleRect.height>0&&(titleRect.bottom<=0||titleRect.top>=window.innerHeight))node.scrollIntoView?.({block:"nearest",behavior:"instant"});};
    reveal();const frame=window.requestAnimationFrame?.(reveal);return ()=>{if(frame!==undefined)window.cancelAnimationFrame?.(frame);};
  },[stepKey,open,mounted,positioned,focusOnOpen]);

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
          aria-hidden="true" data-coach-ring=""
          className="pointer-events-none absolute z-[60] rounded-[calc(var(--r-ctl)+4px)] border border-dashed border-line-strong"
          style={layout.ring}
        />
      )}
      <div
        ref={card}
        data-coach-card="" data-coach-target={anchorId && /^[a-z0-9-]{1,64}$/.test(anchorId) ? `[data-tour="${anchorId}"]` : typeof anchor==="string" && /^\[data-tour="[a-z0-9-]{1,64}"\]$/.test(anchor) ? anchor : undefined} data-coach-placement={placement} data-coach-clearance={keepClear} data-coach-side={side}
        role="dialog"
        aria-modal="false"
        aria-labelledby={step&&context?contextId:titleId}
        aria-describedby={!step&&children!=null?bodyId:undefined}
        tabIndex={-1}
        className={cx(
          "absolute z-[61] max-h-[calc(100dvh-24px)] overflow-y-auto w-[352px] max-w-[calc(100vw-24px)] rounded-card border border-coach-line bg-coach px-5 pb-3.5 pt-4 text-on-coach shadow-overlay outline-none",
          !layout && "invisible",
          className
        )}
        style={layout ? { top: layout.top, left: layout.left } : { top: 0, left: 0 }}
      >
        {arrowStyle && (
          <span
            aria-hidden="true"
            data-coach-arrow="" className="absolute h-2.5 w-2.5 rotate-45 bg-coach"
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
            {context != null && <span id={contextId} data-coach-context="" className="truncate">{context}</span>}
            {context != null && step && <span aria-hidden="true" className="mx-2">·</span>}
            {step && (
              <span className="shrink-0" data-coach-count="" aria-hidden="true">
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
            <span className="hidden" data-coach-close-text="">{closeLabel}</span>
          </button>
        </div>
        {step && <span data-coach-progress="" className="hidden" aria-hidden="true">
          {Array.from({ length: step.total }, (_, i) => <i key={i} data-done={i < step.current ? "" : undefined} />)}
        </span>}
        <h2 key={stepKey} id={titleId} ref={heading} data-coach-heading="" tabIndex={-1} aria-describedby={children!=null?bodyId:undefined} className="mt-3 rounded-sm text-[16px] font-semibold leading-6 focus:outline-2 focus:outline-offset-4 focus:outline-focus">
          {step && <span className="sr-only">Step {step.current} of {step.total}: </span>}
          {title}
        </h2>
        {children != null && (
          <div id={bodyId} data-coach-body="" className="mt-1 text-[14px] leading-[21px] text-on-coach/90">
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
