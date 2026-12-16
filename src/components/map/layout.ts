import dagre from "@dagrejs/dagre";

export type Stratum = "route" | "service" | "resource";
export type NodeVariant = "full" | "compact";
export type LayoutDirection = "LR" | "TB";

/**
 * Card footprints, shared by the layout engine and the node components.
 * Measured on the reference (screen 05 at 100%): the full card is ~248×124;
 * the compact card (phone frame, sheet row 3) is ~288×78.
 */
export const CARD_SIZE: Record<NodeVariant, { width: number; height: number }> = {
  full: { width: 248, height: 124 },
  compact: { width: 288, height: 78 },
};

/** Full-card footprint per stratum (all strata draw the same card now). */
export const NODE_SIZE: Record<Stratum, { width: number; height: number }> = {
  route: CARD_SIZE.full,
  service: CARD_SIZE.full,
  resource: CARD_SIZE.full,
};

/** The footprint of one node in one variant. */
export function nodeSize(stratum: Stratum, variant: NodeVariant = "full"): { width: number; height: number } {
  return variant === "compact" ? CARD_SIZE.compact : NODE_SIZE[stratum];
}

/** The variant a direction draws: LR (desktop) uses full cards, TB (phone) compact ones. */
export const variantFor = (direction: LayoutDirection): NodeVariant => (direction === "TB" ? "compact" : "full");

/** Horizontal gap between columns (LR) — 05: ~122px between card edges. */
export const COLUMN_GAP = 120;
/** Minimum vertical gap between two cards in one column (LR). */
export const ROW_GAP = 48;
/** Vertical gap between stacked cards (TB) — 05 phone: ~32px. */
export const STACK_GAP = 32;

export interface LayoutInput {
  id: string;
  stratum: Stratum;
}

export interface LayoutOptions {
  /** "LR" (default): semantic columns left→right. "TB": one column, top→bottom (phones). */
  direction?: LayoutDirection;
}

type Edge = { source: string; target: string };

/**
 * The column each node sits in, left→right. The map is a semantic diagram,
 * not a canvas — a node's column always means the same kind of thing:
 *
 *   unfolded routes → entry services → services they call → … → data
 *
 * Services take their dependency rank among services (web → api/worker, as on
 * screen 05); every resource sits in the column after the deepest service.
 * Cycles between services are cut at the node count.
 */
export function columnsOf(nodes: LayoutInput[], edges: Edge[]): Record<string, number> {
  const stratum = new Map(nodes.map((n) => [n.id, n.stratum]));
  const services = nodes.filter((n) => n.stratum === "service").map((n) => n.id);
  const hasRoutes = nodes.some((n) => n.stratum === "route");
  const base = hasRoutes ? 1 : 0;

  const rank = new Map(services.map((id) => [id, 0]));
  const svcEdges = edges.filter(
    (e) => e.source !== e.target && stratum.get(e.source) === "service" && stratum.get(e.target) === "service"
  );
  // Longest path from any service with no service calling it; bounded passes.
  for (let pass = 0; pass < services.length; pass++) {
    let moved = false;
    for (const e of svcEdges) {
      const next = (rank.get(e.source) ?? 0) + 1;
      if (next > (rank.get(e.target) ?? 0) && next < services.length) {
        rank.set(e.target, next);
        moved = true;
      }
    }
    if (!moved) break;
  }
  const deepest = services.length ? Math.max(...services.map((id) => rank.get(id) ?? 0)) : -1;

  const out: Record<string, number> = {};
  for (const n of nodes) {
    if (n.stratum === "route") out[n.id] = 0;
    else if (n.stratum === "service") out[n.id] = base + (rank.get(n.id) ?? 0);
    else out[n.id] = base + deepest + 1;
  }
  return out;
}

/**
 * Model-computed positions (top-left corner of each card). Nobody drags:
 * the same system always draws the same picture.
 *
 * LR: columns from `columnsOf`; dagre decides only the vertical order inside
 * a column, then overlaps are pushed apart. TB: one column, in depth-first
 * order from the leftmost columns (web, api, Postgres, worker, Redis on the
 * 05 phone frame), compact cards.
 */
export function layoutGraph(
  nodes: LayoutInput[],
  edges: Edge[],
  options: LayoutOptions = {}
): Record<string, { x: number; y: number }> {
  const known = new Set(nodes.map((n) => n.id));
  const kept = edges.filter((e) => known.has(e.source) && known.has(e.target));
  const column = columnsOf(nodes, kept);
  return options.direction === "TB" ? stack(nodes, kept, column) : columns(nodes, kept, column);
}

function columns(nodes: LayoutInput[], edges: Edge[], column: Record<string, number>) {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: "LR", nodesep: 96, ranksep: COLUMN_GAP, marginx: 32, marginy: 32 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of nodes) g.setNode(n.id, { ...NODE_SIZE[n.stratum] });
  for (const e of edges) g.setEdge(e.source, e.target);
  dagre.layout(g);

  const out: Record<string, { x: number; y: number }> = {};
  for (const n of nodes) {
    const laid = g.node(n.id) as { y?: number } | undefined;
    const { width, height } = NODE_SIZE[n.stratum];
    out[n.id] = {
      x: column[n.id] * (width + COLUMN_GAP),
      y: Math.round((laid?.y ?? 0) - height / 2),
    };
  }

  // Snapping every node to its column can collide nodes dagre put in
  // different ranks — an unconnected resource, most often. Keep dagre's
  // vertical order and push the overlaps apart.
  const byColumn = new Map<number, LayoutInput[]>();
  for (const n of nodes) byColumn.set(column[n.id], [...(byColumn.get(column[n.id]) ?? []), n]);
  for (const col of byColumn.values()) {
    col.sort((a, b) => out[a.id].y - out[b.id].y);
    let floor = -Infinity;
    for (const n of col) {
      out[n.id].y = Math.max(out[n.id].y, floor);
      floor = out[n.id].y + NODE_SIZE[n.stratum].height + ROW_GAP;
    }
  }
  return out;
}

function stack(nodes: LayoutInput[], edges: Edge[], column: Record<string, number>) {
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const byDrawing = (a: string, b: string) => column[a] - column[b] || index.get(a)! - index.get(b)!;
  const children = new Map<string, string[]>();
  const incoming = new Set<string>();
  for (const e of edges) {
    if (e.source === e.target) continue;
    children.set(e.source, [...(children.get(e.source) ?? []), e.target]);
    incoming.add(e.target);
  }
  for (const list of children.values()) list.sort(byDrawing);

  const order: string[] = [];
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    order.push(id);
    for (const c of children.get(id) ?? []) visit(c);
  };
  const ids = nodes.map((n) => n.id).sort(byDrawing);
  for (const id of ids) if (!incoming.has(id)) visit(id);
  for (const id of ids) visit(id); // cycles with no root

  const { height } = CARD_SIZE.compact;
  const out: Record<string, { x: number; y: number }> = {};
  order.forEach((id, i) => {
    out[id] = { x: 0, y: i * (height + STACK_GAP) };
  });
  return out;
}

/* --------------------------------- handles --------------------------------- */

/** React Flow `Position` values, spelled out so this module stays React-free. */
type Side = "left" | "right" | "top" | "bottom";

export interface HandleSpec {
  id?: string;
  type: "source" | "target";
  position: Side;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Ids of the extra right-side handles a TB stack uses for non-adjacent edges. */
export const SIDE_SOURCE = "side-source";
export const SIDE_TARGET = "side-target";

/**
 * Handle geometry for a node of `size`, so edges have real anchors on the
 * first paint. LR: target left, source right. TB: target top, source bottom,
 * plus a pair on the right side (ids `SIDE_SOURCE` / `SIDE_TARGET`) for edges
 * that skip over cards — drawn as a bracket, as on the 05 phone frame.
 * Cast `position` to React Flow's `Position` when handing these over.
 */
export function nodeHandles(
  direction: LayoutDirection,
  size: { width: number; height: number },
  r = 3
): HandleSpec[] {
  const d = r * 2;
  const { width: w, height: h } = size;
  if (direction === "TB") {
    return [
      { type: "target", position: "top", x: w / 2 - r, y: -r, width: d, height: d },
      { type: "source", position: "bottom", x: w / 2 - r, y: h - r, width: d, height: d },
      { id: SIDE_TARGET, type: "target", position: "right", x: w - r, y: h / 2 - r, width: d, height: d },
      { id: SIDE_SOURCE, type: "source", position: "right", x: w - r, y: h / 2 - r, width: d, height: d },
    ];
  }
  return [
    { type: "target", position: "left", x: -r, y: h / 2 - r, width: d, height: d },
    { type: "source", position: "right", x: w - r, y: h / 2 - r, width: d, height: d },
  ];
}

/**
 * Which handles an edge uses. In TB, an edge between two cards that are not
 * directly stacked (or that points upward) leaves and enters on the right, so
 * it brackets the cards between instead of running through them. LR uses the
 * default handles (undefined).
 */
export function edgeHandles(
  direction: LayoutDirection,
  source: { y: number } | undefined,
  target: { y: number } | undefined
): { sourceHandle?: string; targetHandle?: string } {
  if (direction !== "TB" || !source || !target) return {};
  const step = CARD_SIZE.compact.height + STACK_GAP;
  const adjacent = Math.abs(target.y - source.y - step) < 1;
  return adjacent ? {} : { sourceHandle: SIDE_SOURCE, targetHandle: SIDE_TARGET };
}
