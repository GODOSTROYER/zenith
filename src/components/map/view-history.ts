import type { Stratum } from "./layout";

export type CanvasViewport = { x: number; y: number; zoom: number };
/** Presentation state only. Never contains a manifest or an infrastructure action. */
export type CanvasView = { viewport: CanvasViewport; hidden: Stratum[] };
export interface ViewHistory { past: CanvasView[]; future: CanvasView[] }
export const emptyViewHistory = (): ViewHistory => ({ past: [], future: [] });
const LIMIT = 32;

function same(a: CanvasView, b: CanvasView): boolean {
  return Math.abs(a.viewport.x - b.viewport.x) < 0.1 &&
    Math.abs(a.viewport.y - b.viewport.y) < 0.1 &&
    Math.abs(a.viewport.zoom - b.viewport.zoom) < 0.0001 &&
    a.hidden.length === b.hidden.length && a.hidden.every((s) => b.hidden.includes(s));
}

function append(views: CanvasView[], view: CanvasView): CanvasView[] {
  const last = views.at(-1);
  return last && same(last, view) ? views : [...views.slice(-(LIMIT - 1)), view];
}

/** Remember the state before an actual gesture, layer toggle or view command. */
export function recordView(history: ViewHistory, before: CanvasView): ViewHistory {
  return { past: append(history.past, before), future: [] };
}

export function travelView(history: ViewHistory, current: CanvasView, where: "undo" | "redo"):
  { view: CanvasView; history: ViewHistory } | null {
  const from = where === "undo" ? history.past : history.future;
  let i = from.length - 1;
  // A click at the zoom boundary may have had no effect.
  while (i >= 0 && same(from[i], current)) i -= 1;
  if (i < 0) return null;
  return {
    view: from[i],
    history: where === "undo"
      ? { past: from.slice(0, i), future: append(history.future, current) }
      : { past: append(history.past, current), future: from.slice(0, i) },
  };
}
