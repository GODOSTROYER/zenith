"use client";
/**
 * The map's keyboard behaviour, kept out of the component that draws it:
 * where focus goes when a panel closes, and what Escape does.
 *
 * The roving tab stop itself lives on the nodes (see nodes.tsx) — these two
 * hooks are the parts that need the React Flow instance or a document listener.
 * "/" belongs to Gimbal on the canvas (PLAN D14, `canvas/gimbal-pill.tsx`) and
 * Escape on an open panel belongs to the panel (`ui/panel.tsx`).
 */
import { useCallback, useEffect } from "react";
import type { useReactFlow } from "@xyflow/react";

type FlowApi = ReturnType<typeof useReactFlow>;

export interface NodeFocus {
  /** Bring a node into view without changing the zoom the user chose. */
  centerOn: (id: string) => void;
  /** Closing a panel puts the caret back on the node it came from. */
  focusNode: (id: string) => void;
}

export function useNodeFocus(rf: FlowApi): NodeFocus {
  const centerOn = useCallback(
    (id: string) => {
      const n = rf.getNode(id);
      if (!n) return;
      const w = n.width ?? n.measured?.width ?? 200;
      const h = n.height ?? n.measured?.height ?? 80;
      rf.setCenter(n.position.x + w / 2, n.position.y + h / 2, {
        zoom: rf.getZoom(),
        // Read at activation so a changed OS preference takes effect without
        // remounting the graph or resetting its selection and viewport.
        duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 220,
      });
    },
    [rf]
  );

  const focusNode = useCallback((id: string) => {
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>(`[data-map-node][data-node-id="${CSS.escape(id)}"]`)
        ?.focus();
    });
  }, []);

  return { centerOn, focusNode };
}

export interface MapKeyboardOptions {
  /** the node whose context menu is open, or null */
  menuNodeId: string | null;
  binding: boolean;
  focusNode: (id: string) => void;
  closeMenu: () => void;
  exitBind: () => void;
}

/**
 * Escape unwinds the map's own layers — the node menu, then connect mode —
 * before an open panel sees it. Captured on the document so the panel's
 * bubbling listener finds `defaultPrevented` and stays open.
 */
export function useMapKeyboard({ menuNodeId, binding, focusNode, closeMenu, exitBind }: MapKeyboardOptions): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (menuNodeId) {
        e.preventDefault();
        closeMenu();
        focusNode(menuNodeId);
      } else if (binding) {
        e.preventDefault();
        exitBind();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [menuNodeId, binding, focusNode, closeMenu, exitBind]);
}
