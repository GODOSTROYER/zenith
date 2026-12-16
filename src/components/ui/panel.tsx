"use client";
import Link from "next/link";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  type ReactNode,
} from "react";
import { ArrowLeft, X } from "lucide-react";
import { cx } from "@/lib/format";
import { IconTile } from "./icon-tile";

interface PanelCtx {
  headingId: string;
  onClose: () => void;
}

const PanelContext = createContext<PanelCtx | null>(null);

export interface PanelProps {
  open: boolean;
  /** ✕ in the header and Esc call this; the owner clears its URL state */
  onClose: () => void;
  /** id of an element naming the panel; defaults to the `PanelHeader` title */
  labelledBy?: string;
  /** accessible name when the panel has no `PanelHeader` */
  title?: string;
  /** `PanelHeader`, `PanelBody`, `PanelFooter` */
  children: ReactNode;
  /**
   * positioning and size from the parent. The panel never positions itself:
   * the canvas host places it (e.g. `absolute inset-0 lg:inset-auto lg:right-4 lg:top-4 lg:bottom-4`).
   */
  className?: string;
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * The right-hand panel shell (11, 14, 21, 40 …). At ≥1024px a floating card
 * 468px wide with its own scroll body and a sticky footer; below that it fills
 * its parent as a full-screen sheet. Non-modal: the canvas stays usable.
 * On open focus moves to the heading; Esc closes (unless a dialog or menu
 * above it handled Esc first); on close focus returns to where it was.
 */
export function Panel({ open, onClose, labelledBy, title, children, className }: PanelProps) {
  const headingId = `${useId()}-heading`;
  const root = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const el = root.current;
    const heading = el?.querySelector<HTMLElement>("[data-panel-heading]");
    (heading ?? el?.querySelector<HTMLElement>(FOCUSABLE) ?? el)?.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // An open select or combobox inside the panel owns its first Escape.
      if (e.target instanceof Element && e.target.closest('[aria-expanded="true"]')) return;
      e.preventDefault();
      close.current();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      const active = document.activeElement;
      const focusWasInside = !active || active === document.body || Boolean(el?.contains(active)) || !active.isConnected;
      if (focusWasInside && opener?.isConnected && !el?.contains(opener)) opener.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open) return null;
  return (
    <PanelContext.Provider value={{ headingId, onClose }}>
      <section
        ref={root}
        role="dialog"
        aria-modal="false"
        aria-labelledby={title ? undefined : (labelledBy ?? headingId)}
        aria-label={title}
        tabIndex={-1}
        className={cx(
          "flex min-h-0 w-full flex-col overflow-hidden bg-bg2 text-ink outline-none",
          "lg:w-[468px] lg:rounded-[calc(var(--r-card)+2px)] lg:border lg:border-line lg:shadow-card",
          className
        )}
      >
        {children}
      </section>
    </PanelContext.Provider>
  );
}

export type PanelHeaderVariant = "entity" | "task" | "icon" | "page";

export interface PanelHeaderProps {
  /**
   * `entity` — 46px mark + title + status + mono subtitle + right link (11);
   * `task` — ← back + title (+ breadcrumb) (21, 28, 29, 52);
   * `icon` — tinted tile + title + subtitle (40, 41);
   * `page` — large title + breadcrumb + right action (12, 14).
   */
  variant: PanelHeaderVariant;
  title: ReactNode;
  /** entity: mono address under the title; icon: plain line */
  subtitle?: ReactNode;
  /** task/page: "Atlas / Production" — crumbs as strings, or a node */
  breadcrumb?: ReactNode | readonly string[];
  /** entity/icon: the mark or icon in the tile */
  mark?: ReactNode;
  /** entity: beside the title — usually a `StatusBadge variant="soft"` */
  status?: ReactNode;
  /** entity: the link under the status ("Domains ›"); page: right end of the breadcrumb row */
  action?: ReactNode;
  /** task: back as a link … */
  backHref?: string;
  /** … or a handler */
  onBack?: () => void;
  /** accessible name of ←; "Back" */
  backLabel?: string;
  /** accessible name of ✕ */
  closeLabel?: string;
  /** hairline under the header; defaults on except for `entity` (whose tabs draw their own) */
  divider?: boolean;
  /** under the heading row, inside the header: tabs, a segmented control */
  children?: ReactNode;
  className?: string;
}

function Crumbs({ crumbs }: { crumbs: ReactNode | readonly string[] }) {
  if (!Array.isArray(crumbs)) return <>{crumbs}</>;
  return (
    <>
      {(crumbs as readonly string[]).map((c, i) => (
        <span key={`${c}-${i}`}>
          {i > 0 && <span aria-hidden="true" className="mx-1.5 text-ink-faint">/</span>}
          {c}
        </span>
      ))}
    </>
  );
}

const ICON_BUTTON =
  "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-ctl text-ink hover:bg-inset [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11";

/** The panel's header; one of four layouts. Its title is the panel's accessible name. */
export function PanelHeader({
  variant,
  title,
  subtitle,
  breadcrumb,
  mark,
  status,
  action,
  backHref,
  onBack,
  backLabel = "Back",
  closeLabel = "Close panel",
  divider,
  children,
  className,
}: PanelHeaderProps) {
  const ctx = useContext(PanelContext);
  const ruled = divider ?? variant !== "entity";
  const heading = (cls: string) => (
    <h2 id={ctx?.headingId} data-panel-heading tabIndex={-1} className={cx("min-w-0 font-semibold text-ink outline-none", cls)}>
      {title}
    </h2>
  );
  const closeBtn = ctx && (
    <button type="button" onClick={ctx.onClose} aria-label={closeLabel} className={cx(ICON_BUTTON, "-mr-1.5")}>
      <X aria-hidden="true" className="h-[18px] w-[18px]" />
    </button>
  );
  const back =
    variant === "task" &&
    (backHref ? (
      <Link href={backHref} aria-label={backLabel} className={cx(ICON_BUTTON, "-ml-1.5")}>
        <ArrowLeft aria-hidden="true" className="h-[18px] w-[18px]" />
      </Link>
    ) : onBack ? (
      <button type="button" onClick={onBack} aria-label={backLabel} className={cx(ICON_BUTTON, "-ml-1.5")}>
        <ArrowLeft aria-hidden="true" className="h-[18px] w-[18px]" />
      </button>
    ) : null);
  const crumbLine = breadcrumb != null && (
    <p className="mt-1 truncate text-[13.5px] leading-5 text-ink-mute">
      <Crumbs crumbs={breadcrumb} />
    </p>
  );

  let row: ReactNode;
  if (variant === "entity") {
    row = (
      <div className="flex min-w-0 items-start gap-3">
        {mark && (
          <IconTile tone="outline" size={46}>
            {mark}
          </IconTile>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            {heading("truncate text-[22px] leading-7 tracking-[-0.01em]")}
            {status}
          </div>
          <div className="mt-1 flex min-w-0 items-center justify-between gap-3">
            {subtitle != null && <p className="min-w-0 truncate font-mono text-[12.5px] text-ink-mute">{subtitle}</p>}
            {action && <div className="flex shrink-0 items-center text-[13.5px] font-semibold text-signal-text">{action}</div>}
          </div>
        </div>
        {closeBtn}
      </div>
    );
  } else if (variant === "icon") {
    row = (
      <div className="flex min-w-0 items-start gap-2.5">
        {mark && (
          <IconTile tone="neutral" size={40} className="text-signal-text">
            {mark}
          </IconTile>
        )}
        <div className="min-w-0 flex-1">
          {heading("truncate text-[19px] leading-6")}
          {subtitle != null && <p className="mt-0.5 truncate text-[13.5px] leading-5 text-ink-mute">{subtitle}</p>}
        </div>
        {closeBtn}
      </div>
    );
  } else if (variant === "task") {
    const compact = breadcrumb == null && subtitle == null;
    row = (
      <div className={cx("flex min-w-0 gap-2.5", compact ? "items-center" : "items-start")}>
        {back && <span className={cx("inline-flex", !compact && "mt-1.5")}>{back}</span>}
        <div className="min-w-0 flex-1">
          {heading(compact ? "truncate text-[16px] leading-6" : "truncate text-[19px] leading-7")}
          {crumbLine}
          {subtitle != null && <p className="mt-0.5 truncate text-[13.5px] leading-5 text-ink-mute">{subtitle}</p>}
        </div>
        {closeBtn}
      </div>
    );
  } else {
    row = (
      <div className="min-w-0">
        <div className="flex min-w-0 items-start justify-between gap-3">
          {heading("text-[26px] leading-8 tracking-[-0.01em]")}
          {closeBtn}
        </div>
        {(breadcrumb != null || action) && (
          <div className="mt-2 flex min-w-0 items-center justify-between gap-3">
            {crumbLine ? <div className="min-w-0 [&>p]:mt-0">{crumbLine}</div> : <span />}
            {action && <div className="flex shrink-0 items-center">{action}</div>}
          </div>
        )}
      </div>
    );
  }

  return (
    <header className={cx("shrink-0 px-5 pt-5 sm:px-7 sm:pt-6", className)}>
      <div className={cx(ruled ? "border-b border-line pb-5" : children ? "pb-3" : "pb-4")}>
        {row}
        {children && <div className="mt-4">{children}</div>}
      </div>
    </header>
  );
}

export interface PanelBodyProps {
  children: ReactNode;
  className?: string;
}

/** The scrolling middle of the panel. */
export function PanelBody({ children, className }: PanelBodyProps) {
  return (
    <div className={cx("min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-6 sm:px-7", className)}>
      {children}
    </div>
  );
}

export interface PanelSectionProps {
  /** section title; rendered as an h3 */
  title?: ReactNode;
  /** 16px icon before the title */
  icon?: ReactNode;
  /** right side of the title row */
  action?: ReactNode;
  /** help line under the title */
  description?: ReactNode;
  /** hairline above the section (sections after the first are ruled on 14) */
  divider?: boolean;
  children?: ReactNode;
  className?: string;
}

/** A titled group inside `PanelBody`. */
export function PanelSection({ title, icon, action, description, divider = false, children, className }: PanelSectionProps) {
  const id = useId();
  return (
    <section
      aria-labelledby={title != null ? id : undefined}
      className={cx("py-5", divider && "border-t border-line", className)}
    >
      {title != null && (
        <div className="mb-2 flex min-w-0 flex-col gap-1">
          <div className="flex min-h-8 min-w-0 items-center justify-between gap-3">
            <h3 id={id} className="flex min-w-0 items-center gap-2.5 text-[17px] font-semibold leading-6 text-ink">
              {icon && <span aria-hidden="true" className="inline-flex shrink-0 [&_svg]:h-4 [&_svg]:w-4">{icon}</span>}
              <span className="min-w-0 truncate">{title}</span>
            </h3>
            {action != null && <div className="flex shrink-0 items-center gap-2">{action}</div>}
          </div>
          {description != null && <p className="text-[13.5px] leading-5 text-ink-mute">{description}</p>}
        </div>
      )}
      {children}
    </section>
  );
}

export interface PanelFooterProps {
  /** left end: a quiet link such as "Ask Gimbal" or "All alerts" */
  start?: ReactNode;
  /** the quiet button(s) left of the primary: "Keep draft", "Cancel" */
  secondary?: ReactNode;
  /** the primary button: "Deploy", "Done" */
  primary?: ReactNode;
  /** split the footer into equal-width cells (11 "View logs / View metrics") — pass the buttons as children */
  equal?: boolean;
  /** with `equal`: the buttons */
  children?: ReactNode;
  className?: string;
}

/** Sticky footer of the panel: a hairline, then start / secondary / primary. */
export function PanelFooter({ start, secondary, primary, equal = false, children, className }: PanelFooterProps) {
  return (
    <footer className={cx("shrink-0 px-5 pb-5 sm:px-7", className)}>
      <div className="border-t border-line pt-5">
        {equal ? (
          <div className="grid auto-cols-fr grid-flow-col gap-3 [&>*]:w-full">{children}</div>
        ) : (
          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className="flex min-w-0 items-center">{start}</div>
            <div className="flex shrink-0 items-center gap-3">
              {secondary}
              {primary}
            </div>
          </div>
        )}
      </div>
    </footer>
  );
}
