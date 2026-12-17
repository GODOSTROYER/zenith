"use client";
/**
 * The canvas zoom tools (05, dashboard-components sheet).
 *
 *   CanvasControls       the desktop floating column, bottom-left of the canvas
 *   CanvasControlsPhone  the phone bottom bar's "🔍 100% ▾" menu button
 *
 * Both are wired to a viewport API the caller passes in, never to React Flow
 * directly, so the map owns its viewport and these stay presentational. Undo
 * and redo restore visual state only; they never undo staged or deployed work.
 * Neither component positions itself; the canvas page places them.
 */
import { useState, type ReactNode } from "react";
import { ChevronDown, Layers, Maximize, Minus, Network, Plus, Redo2, RotateCcw, Search, Undo2 } from "lucide-react";
import { Popover, MenuItem } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { cx } from "@/lib/format";

export interface CanvasLayer {
  /** "Routes", "Services", "Resources" */
  label: string;
  hidden: boolean;
  onToggle(): void;
}

export interface CanvasControlsProps {
  /** current zoom factor, 1 = 100% */
  zoom: number;
  onZoomIn(): void;
  onZoomOut(): void;
  /** back to 100% */
  onZoomReset(): void;
  onFit(): void;
  onAutoLayout?(): void;
  onUndo?(): void;
  onRedo?(): void;
  /** strata the map can hide; the layers button is omitted when undefined */
  layers?: CanvasLayer[];
  className?: string;
}

/** "100%" — the live zoom as the column prints it. Non-finite reads "—". */
export function zoomLabel(zoom: number): string {
  if (typeof zoom !== "number" || !Number.isFinite(zoom) || zoom <= 0) return "—";
  return `${Math.round(zoom * 100)}%`;
}

/* -------------------------------- desktop -------------------------------- */

const TOOL =
  "inline-flex h-8 w-8 items-center justify-center rounded-ctl text-ink-mute outline-none " +
  "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)] " +
  "hover:bg-inset hover:text-ink focus-visible:ring-2 focus-visible:ring-focus " +
  "[@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11";

function Tool({
  label,
  hint,
  onClick,
  children,
  expanded, disabled,
}: {
  label: string;
  hint?: string;
  onClick(): void;
  children: ReactNode;
  expanded?: boolean;
  disabled?: boolean;
}) {
  return (
    <Tooltip label={hint ?? label} side="right">
      <button type="button" aria-label={label} aria-expanded={expanded} disabled={disabled} onClick={onClick} className={cx(TOOL, "disabled:opacity-45 disabled:cursor-not-allowed")}>
        {children}
      </button>
    </Tooltip>
  );
}

const ICON = "h-4 w-4";

/** The floating zoom column: zoom in, live %, zoom out, fit, layers. */
export function CanvasControls({
  zoom,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onFit, onAutoLayout, onUndo, onRedo,
  layers,
  className,
}: CanvasControlsProps) {
  const [layersOpen, setLayersOpen] = useState(false);
  const pct = zoomLabel(zoom);
  return (
    <div
      role="toolbar"
      aria-orientation="vertical"
      aria-label="Canvas view"
      data-tour="canvas-tools"
      className={cx(
        "flex w-max flex-col items-center gap-0.5 rounded-card border border-line bg-bg2 p-1 shadow-card",
        className
      )}
    >
      {onAutoLayout && <Tool label="Auto layout" hint="Show all layers and fit the graph" onClick={onAutoLayout}>
        <Network className={ICON} aria-hidden="true" />
      </Tool>}
      <Tool label="Zoom in" onClick={onZoomIn}>
        <Plus className={ICON} aria-hidden="true" />
      </Tool>
      <Tooltip label="Reset to 100%" side="right">
        <button
          type="button"
          onClick={onZoomReset}
          aria-label={`Zoom ${pct}, reset to 100%`}
          className={cx(
            TOOL,
            "w-auto min-w-8 px-1 font-mono text-[11px] tnum text-ink [@media(pointer:coarse)]:w-auto [@media(pointer:coarse)]:min-w-11"
          )}
        >
          {pct}
        </button>
      </Tooltip>
      <Tool label="Zoom out" onClick={onZoomOut}>
        <Minus className={ICON} aria-hidden="true" />
      </Tool>
      <span aria-hidden="true" className="my-0.5 h-px w-5 bg-line" />
      <Tool label="Fit to screen" hint="Fit the whole system in view" onClick={onFit}>
        <Maximize className={ICON} aria-hidden="true" />
      </Tool>
      {onAutoLayout && <>
        <span aria-hidden="true" className="my-0.5 h-px w-5 bg-line" />
        <Tool label="Undo view change" disabled={!onUndo} onClick={() => onUndo?.()}><Undo2 className={ICON} aria-hidden="true" /></Tool>
        <Tool label="Redo view change" disabled={!onRedo} onClick={() => onRedo?.()}><Redo2 className={ICON} aria-hidden="true" /></Tool>
      </>}
      {layers && (
        <>
          <span aria-hidden="true" className="my-0.5 h-px w-5 bg-line" />
          <Popover
            open={layersOpen}
            onClose={() => setLayersOpen(false)}
            label="Layers"
            align="start"
            width={220}
            trigger={
              <Tool label="Layers" hint="Show or hide layers" expanded={layersOpen} onClick={() => setLayersOpen((o) => !o)}>
                <Layers className={ICON} aria-hidden="true" />
              </Tool>
            }
          >
            <LayerItems layers={layers} />
          </Popover>
        </>
      )}
    </div>
  );
}

function LayerItems({ layers }: { layers: CanvasLayer[] }) {
  return (
    <>
      <p className="px-3.5 pb-1 pt-2 text-[12px] font-medium text-ink-mute">Show on canvas</p>
      {layers.map((l) => (
        <LayerRow key={l.label} layer={l} />
      ))}
    </>
  );
}

/** A checkable row; menuitemcheckbox, since layers are independent toggles. */
function LayerRow({ layer }: { layer: CanvasLayer }) {
  const shown = !layer.hidden;
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={shown}
      onClick={layer.onToggle}
      className={cx(
        "ui-menu-item flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[14px] text-ink outline-none",
        "hover:bg-inset focus-visible:bg-inset [@media(pointer:coarse)]:min-h-11"
      )}
    >
      <span
        aria-hidden="true"
        className={cx(
          "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border",
          shown ? "border-transparent bg-signal text-on-signal" : "border-control-line bg-bg2"
        )}
      >
        {shown && (
          <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={2}>
            <path d="M2.5 6.2 5 8.5l4.5-5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </span>
      <span className="flex-1">{layer.label}</span>
    </button>
  );
}

/* --------------------------------- phone --------------------------------- */

/** The phone bottom bar's left button: "🔍 100% ▾", opening the zoom menu. */
export function CanvasControlsPhone({
  zoom,
  onZoomIn,
  onZoomOut,
  onZoomReset,
  onFit, onAutoLayout, onUndo, onRedo,
  layers,
  className,
}: CanvasControlsProps) {
  const [open, setOpen] = useState(false);
  const pct = zoomLabel(zoom);
  // Zoom steps keep the menu open so a person can tap twice; fit/reset close it.
  const then = (fn: () => void, close: boolean) => () => {
    fn();
    if (close) setOpen(false);
  };
  return (
    <Popover
      open={open}
      onClose={() => setOpen(false)}
      label="Canvas view"
      align="start"
      width={232}
      trigger={
        <button
          type="button"
          data-tour="canvas-tools"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={`Zoom ${pct}, canvas view options`}
          onClick={() => setOpen((o) => !o)}
          className={cx(
            "inline-flex h-11 items-center gap-2 rounded-card border border-line bg-bg2 px-3.5 text-ink shadow-card outline-none",
            "hover:bg-inset focus-visible:ring-2 focus-visible:ring-focus",
            className
          )}
        >
          <Search className="h-4 w-4 text-ink-mute" aria-hidden="true" />
          <span className="font-mono text-[12.5px] tnum">{pct}</span>
          <ChevronDown className="h-4 w-4 text-ink-mute" aria-hidden="true" />
        </button>
      }
    >
      {onAutoLayout && <MenuItem icon={<Network className={ICON} aria-hidden="true" />} onClick={then(onAutoLayout, true)}>Auto layout</MenuItem>}
      <MenuItem icon={<Plus className={ICON} aria-hidden="true" />} onClick={then(onZoomIn, false)}>
        Zoom in
      </MenuItem>
      <MenuItem icon={<Minus className={ICON} aria-hidden="true" />} onClick={then(onZoomOut, false)}>
        Zoom out
      </MenuItem>
      <MenuItem icon={<Maximize className={ICON} aria-hidden="true" />} onClick={then(onFit, true)}>
        Fit to screen
      </MenuItem>
      <MenuItem
        icon={<RotateCcw className={ICON} aria-hidden="true" />}
        hint={<span className="font-mono tnum">{pct}</span>}
        onClick={then(onZoomReset, true)}
      >
        Reset to 100%
      </MenuItem>
      {onAutoLayout && <>
        <MenuItem icon={<Undo2 className={ICON} aria-hidden="true" />} disabled={!onUndo} disabledReason="No earlier view" onClick={onUndo}>Undo view change</MenuItem>
        <MenuItem icon={<Redo2 className={ICON} aria-hidden="true" />} disabled={!onRedo} disabledReason="No later view" onClick={onRedo}>Redo view change</MenuItem>
      </>}
      {layers && layers.length > 0 && (
        <div className="mt-1 border-t border-line">
          <LayerItems layers={layers} />
        </div>
      )}
    </Popover>
  );
}
