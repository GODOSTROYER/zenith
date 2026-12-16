/**
 * Canvas selection ↔ URL (PLAN §4.4). Pure, so the mapping is testable and the
 * map, the panels and deep links can never disagree about what is selected.
 */
import type { PanelName, PanelParams } from "./use-panel-route";

export interface CanvasSelection {
  /** the node drawn selected (service, resource, or route) */
  nodeId: string | null;
  /** the edge drawn selected */
  bindingId: string | null;
}

/**
 * What the URL selects on the canvas. Any open panel that carries a
 * `service`, `resource`, `route` or `binding` id selects that element (domains,
 * recovery, backups, simulate… as well as the service inspector); with no
 * panel open nothing is selected.
 */
export function selectionFromRoute(
  panel: PanelName | null,
  params: Readonly<Record<string, string>>
): CanvasSelection {
  if (!panel) return { nodeId: null, bindingId: null };
  return {
    nodeId: params.service || params.resource || params.route || null,
    bindingId: params.binding || null,
  };
}

export type NodeRole = "service" | "resource" | "route";

/**
 * The panel a click on a node opens. Resources use the service inspector with
 * their own key. A route is only drawn as its own node when it does not belong
 * to exactly one service (otherwise it is folded into that service's card), and
 * opens the domains panel with `route=<id>`.
 */
export function routeForNode(nodeId: string, role: NodeRole): { panel: PanelName; params: PanelParams } {
  if (role === "resource") return { panel: "service", params: { resource: nodeId } };
  if (role === "route") return { panel: "domains", params: { route: nodeId } };
  return { panel: "service", params: { service: nodeId } };
}

/** The panel a click on an edge opens. */
export function routeForBinding(bindingId: string): { panel: PanelName; params: PanelParams } {
  return { panel: "connection", params: { binding: bindingId } };
}

/**
 * The legacy `?select=<nodeId>` link (Security findings, old bookmarks),
 * translated to the panel route. `resolve` maps an id to the node drawn for it
 * (a folded route resolves to its service). `null` when it is not on the map.
 */
export function translateLegacySelect(
  select: string | null,
  resolve: (id: string) => { role: NodeRole; id: string } | null
): { panel: PanelName; params: PanelParams } | null {
  if (!select) return null;
  const hit = resolve(select);
  return hit ? routeForNode(hit.id, hit.role) : null;
}
