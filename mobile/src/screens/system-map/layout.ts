/**
 * System-map layout — a pure function of the manifest graph and the width.
 *
 * The web workbench lays the map out left-to-right with dagre in three fixed
 * columns. A portrait phone has no room for columns, so the same idea is turned
 * on its side: three tiers top-to-bottom (routes → services → resources), each
 * wrapped into rows that fit the width. A node's vertical band always means the
 * same thing; only the order inside a row is decided here, by barycentre
 * sweeps that pull a node under the things it is bound to.
 *
 * Bindings are routed, not just drawn: an edge that has to pass a row of tiles
 * goes through a gap in that row (never behind a tile, where it would read as
 * ending there), edges sharing a gap get their own lanes, and edges sharing a
 * node get their own ports.
 *
 * No React, no theme, no clock, no randomness: the same input always gives the
 * same map. Positions are never stored and nothing can be dragged.
 */

export type Tier = "route" | "service" | "resource";

/** Top to bottom. */
export const TIERS: readonly Tier[] = ["route", "service", "resource"];

export interface LayoutNode {
  id: string;
  tier: Tier;
  /** the tile carries an extra line (the ownership marker) */
  tall?: boolean;
}

export interface LayoutEdge {
  id: string;
  from: string;
  to: string;
  /** text of the mid-edge label; only its length is used, to reserve room */
  label?: string;
}

/** Every measurement the layout needs. Built from theme tokens in `metrics.ts`. */
export interface MapMetrics {
  /** left and right canvas margin; also the outer routing channel */
  margin: number;
  top: number;
  bottom: number;
  columnGap: number;
  /** between wrapped rows of one tier */
  rowGap: number;
  /** between the last row of a tier and the caption of the next */
  tierGap: number;
  captionHeight: number;
  /** between a tier caption and its first row */
  captionGap: number;
  tile: Record<Tier, { min: number; max: number; height: number; maxColumns: number }>;
  /** added to a row that holds a `tall` tile */
  tallExtra: number;
  /** widest spacing between two ports on one side of a tile */
  port: number;
  /** widest spacing between two edges sharing a gap */
  lane: number;
  /** how far past a row an edge runs straight before it bends */
  clearance: number;
  /** how deep a same-row binding dips below its row */
  dip: number;
  label: { char: number; pad: number; height: number };
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect extends Point {
  width: number;
  height: number;
}

export interface PlacedNode extends Rect {
  id: string;
  tier: Tier;
  /** index of the node's row, counted from the top across all tiers */
  row: number;
}

export interface TierBand {
  tier: Tier;
  count: number;
  /** top of the caption line */
  y: number;
  height: number;
}

export interface PlacedEdge {
  id: string;
  from: string;
  to: string;
  /** SVG path, drawn from `from` to `to` */
  d: string;
  /** where the edge meets its target */
  end: Point;
  /** box of the mid-edge label, when the edge has one */
  label?: Rect;
}

export interface MapLayout {
  width: number;
  height: number;
  /** reading order: top to bottom, left to right */
  nodes: PlacedNode[];
  byId: Record<string, PlacedNode>;
  tiers: TierBand[];
  edges: PlacedEdge[];
}

interface Row {
  tier: Tier;
  ids: string[];
  y: number;
  height: number;
  tileWidth: number;
}

interface Gap {
  index: number;
  from: number;
  to: number;
}

interface Via {
  row: number;
  gap: Gap;
  x: number;
}

interface Routed {
  edge: LayoutEdge;
  order: number;
  a: PlacedNode;
  b: PlacedNode;
  /** both ends sit in the same row: the edge dips under it */
  under: boolean;
  via: Via[];
  ax: number;
  bx: number;
}

/** A cubic segment; straight runs are cubics whose handles lie on the line. */
interface Segment {
  p0: Point;
  p1: Point;
  p2: Point;
  p3: Point;
  straight: boolean;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const round = (value: number) => Math.round(value * 2) / 2;
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const centreX = (rect: Rect) => rect.x + rect.width / 2;

/** Sort by key, ties in the order given. */
function sortedBy<T>(items: T[], key: (item: T) => number): T[] {
  return items
    .map((item, position) => ({ item, position, k: key(item) }))
    .sort((p, q) => p.k - q.k || p.position - q.position)
    .map((entry) => entry.item);
}

const overlaps = (p: Rect, q: Rect) => p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height;
const inflate = (rect: Rect, by: number): Rect => ({ x: rect.x - by, y: rect.y - by, width: rect.width + 2 * by, height: rect.height + 2 * by });

/** Do the open segments p–q and r–s cross? Shared endpoints do not count. */
function crosses(p: Point, q: Point, r: Point, s: Point): boolean {
  const side = (a: Point, b: Point, c: Point) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  return side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0;
}

const bend = (p: Point, q: Point): Segment => {
  const half = (q.y - p.y) / 2;
  return { p0: p, p1: { x: p.x, y: p.y + half }, p2: { x: q.x, y: q.y - half }, p3: q, straight: false };
};
const run = (p: Point, q: Point): Segment => ({ p0: p, p1: p, p2: q, p3: q, straight: true });

function at(segment: Segment, t: number): Point {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return {
    x: a * segment.p0.x + b * segment.p1.x + c * segment.p2.x + d * segment.p3.x,
    y: a * segment.p0.y + b * segment.p1.y + c * segment.p2.y + d * segment.p3.y,
  };
}

/** The path as a polyline with running length, so a label can sit a fraction of the way along it. */
function measure(segments: Segment[]): (fraction: number) => Point {
  const STEPS = 12;
  const points: Point[] = [segments[0].p0];
  for (const segment of segments) {
    if (segment.straight) points.push(segment.p3);
    else for (let step = 1; step <= STEPS; step++) points.push(at(segment, step / STEPS));
  }
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  const total = lengths[lengths.length - 1];
  return (fraction) => {
    const target = total * fraction;
    let i = 1;
    while (i < points.length - 1 && lengths[i] < target) i++;
    const span = lengths[i] - lengths[i - 1] || 1;
    const t = clamp((target - lengths[i - 1]) / span, 0, 1);
    return { x: points[i - 1].x + (points[i].x - points[i - 1].x) * t, y: points[i - 1].y + (points[i].y - points[i - 1].y) * t };
  };
}

function pathOf(segments: Segment[]): string {
  const xy = (p: Point) => `${round(p.x)} ${round(p.y)}`;
  let d = `M${xy(segments[0].p0)}`;
  for (const segment of segments) d += segment.straight ? ` L${xy(segment.p3)}` : ` C${xy(segment.p1)} ${xy(segment.p2)} ${xy(segment.p3)}`;
  return d;
}

/** Where along an edge a label may sit, in order of preference. */
const LABEL_FRACTIONS = [0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78];

export function layoutSystemMap(nodes: LayoutNode[], edges: LayoutEdge[], width: number, m: MapMetrics): MapLayout {
  const known = new Map<string, LayoutNode>();
  for (const node of nodes) if (!known.has(node.id)) known.set(node.id, node);
  const links = edges.filter((edge) => edge.from !== edge.to && known.has(edge.from) && known.has(edge.to));
  const peers = new Map<string, string[]>();
  for (const id of known.keys()) peers.set(id, []);
  for (const link of links) {
    peers.get(link.from)!.push(link.to);
    peers.get(link.to)!.push(link.from);
  }

  /* ------------------------------ tiers and rows ----------------------------- */

  /**
   * Which row of its tier a node prefers. Services a route reaches sit nearest
   * the routes; the most-used resources sit nearest the services, so the
   * busiest bindings are the shortest.
   */
  const rank = (node: LayoutNode): number => {
    const bound = peers.get(node.id)!;
    if (node.tier === "service") return bound.some((id) => known.get(id)!.tier === "route") ? 0 : 1;
    if (node.tier === "resource") return -bound.length;
    return 0;
  };

  const rows: Row[] = [];
  const tiers: TierBand[] = [];
  let y = m.top;
  for (const tier of TIERS) {
    const members = [...known.values()].filter((node) => node.tier === tier);
    if (members.length === 0) continue;
    const spec = m.tile[tier];
    const inner = Math.max(spec.min, width - 2 * m.margin);
    const columns = clamp(Math.floor((inner + m.columnGap) / (spec.min + m.columnGap)), 1, spec.maxColumns);
    const tileWidth = Math.min(spec.max, Math.floor((inner - (columns - 1) * m.columnGap) / columns));
    const rowCount = Math.ceil(members.length / columns);
    // Balanced rows: four tiles in a three-wide tier read better as 2·2 than 3·1.
    const perRow = Math.ceil(members.length / rowCount);
    const ranked = sortedBy(members, rank);

    if (tiers.length > 0) y += m.tierGap;
    tiers.push({ tier, count: members.length, y, height: m.captionHeight });
    y += m.captionHeight + m.captionGap;
    for (let r = 0; r < rowCount; r++) {
      const slice = ranked.slice(r * perRow, (r + 1) * perRow);
      if (r > 0) y += m.rowGap;
      const height = spec.height + (slice.some((node) => node.tall) ? m.tallExtra : 0);
      rows.push({ tier, ids: slice.map((node) => node.id), y, height, tileWidth });
      y += height;
    }
  }
  const height = y + m.bottom;

  /* --------------------------- order within a row ---------------------------- */

  const rowOf = new Map<string, number>();
  rows.forEach((row, r) => row.ids.forEach((id) => rowOf.set(id, r)));

  /** Rows are centred, so a lone route sits over the middle of what it feeds. */
  const slotCentre = (row: Row, slot: number) => {
    const span = row.ids.length * row.tileWidth + (row.ids.length - 1) * m.columnGap;
    return (width - span) / 2 + slot * (row.tileWidth + m.columnGap) + row.tileWidth / 2;
  };
  const cx = new Map<string, number>();
  const settle = (row: Row) => row.ids.forEach((id, slot) => cx.set(id, slotCentre(row, slot)));
  rows.forEach(settle);

  const spot = (id: string): Point => {
    const row = rows[rowOf.get(id)!];
    return { x: cx.get(id)!, y: row.y + row.height / 2 };
  };
  const countCrossings = () => {
    let count = 0;
    for (let i = 0; i < links.length; i++) {
      for (let j = i + 1; j < links.length; j++) {
        const p = links[i];
        const q = links[j];
        if (p.from === q.from || p.from === q.to || p.to === q.from || p.to === q.to) continue;
        if (crosses(spot(p.from), spot(p.to), spot(q.from), spot(q.to))) count++;
      }
    }
    return count;
  };

  // Barycentre sweeps, down then up, keeping the best order seen. Ties keep
  // their current place, so the manifest's own order wins when nothing argues.
  let best = rows.map((row) => row.ids.slice());
  let bestScore = countCrossings();
  for (let pass = 0; pass < 6 && bestScore > 0; pass++) {
    const down = pass % 2 === 0;
    const sequence = rows.map((_, r) => (down ? r : rows.length - 1 - r));
    for (const r of sequence) {
      const row = rows[r];
      const pull = new Map<string, number>();
      for (const id of row.ids) {
        const elsewhere = peers.get(id)!.filter((peer) => rowOf.get(peer) !== r);
        const facing = elsewhere.filter((peer) => (down ? rowOf.get(peer)! < r : rowOf.get(peer)! > r));
        const pool = facing.length > 0 ? facing : elsewhere;
        pull.set(id, pool.length > 0 ? mean(pool.map((peer) => cx.get(peer)!)) : cx.get(id)!);
      }
      row.ids = sortedBy(row.ids, (id) => pull.get(id)!);
      settle(row);
    }
    const score = countCrossings();
    if (score < bestScore) {
      bestScore = score;
      best = rows.map((row) => row.ids.slice());
    }
  }
  rows.forEach((row, r) => {
    row.ids = best[r];
    settle(row);
  });

  const placed: PlacedNode[] = [];
  const byId: Record<string, PlacedNode> = {};
  rows.forEach((row, r) =>
    row.ids.forEach((id, slot) => {
      const node: PlacedNode = { id, tier: row.tier, row: r, x: round(slotCentre(row, slot) - row.tileWidth / 2), y: row.y, width: row.tileWidth, height: row.height };
      placed.push(node);
      byId[id] = node;
    }),
  );

  /* --------------------------------- routing --------------------------------- */

  /** The free channels of a row: both margins and every space between two tiles. */
  const gapsOf = (r: number): Gap[] => {
    const tiles = rows[r].ids.map((id) => byId[id]);
    const edgesOfGaps = [0, ...tiles.flatMap((tile) => [tile.x, tile.x + tile.width]), width];
    const gaps: Gap[] = [];
    for (let i = 0; i < edgesOfGaps.length; i += 2) {
      if (edgesOfGaps[i + 1] - edgesOfGaps[i] >= 2 * m.clearance) gaps.push({ index: i / 2, from: edgesOfGaps[i], to: edgesOfGaps[i + 1] });
    }
    return gaps;
  };

  const routed: Routed[] = links.map((edge, order) => {
    const a = byId[edge.from];
    const b = byId[edge.to];
    const route: Routed = { edge, order, a, b, under: a.row === b.row, via: [], ax: centreX(a), bx: centreX(b) };
    if (route.under) return route;
    const step = a.row < b.row ? 1 : -1;
    const startY = step > 0 ? a.y + a.height : a.y;
    const endY = step > 0 ? b.y : b.y + b.height;
    for (let r = a.row + step; r !== b.row; r += step) {
      const row = rows[r];
      const progress = (row.y + row.height / 2 - startY) / (endY - startY);
      const ideal = centreX(a) + (centreX(b) - centreX(a)) * progress;
      const gaps = gapsOf(r);
      if (gaps.length === 0) continue;
      const mid = (gap: Gap) => (gap.from + gap.to) / 2;
      // Nearest channel to the straight line; on a tie, the inner one.
      const gap = gaps.reduce((chosen, candidate) => {
        const d = Math.abs(mid(candidate) - ideal) - Math.abs(mid(chosen) - ideal);
        if (Math.abs(d) > 1) return d < 0 ? candidate : chosen;
        return Math.abs(mid(candidate) - width / 2) < Math.abs(mid(chosen) - width / 2) ? candidate : chosen;
      });
      route.via.push({ row: r, gap, x: mid(gap) });
    }
    return route;
  });

  // Lanes: edges sharing a channel run side by side instead of on top of each other.
  const channels = new Map<string, { route: Routed; via: Via }[]>();
  for (const route of routed) {
    for (const via of route.via) {
      const key = `${via.row}:${via.gap.index}`;
      channels.set(key, [...(channels.get(key) ?? []), { route, via }]);
    }
  }
  for (const users of channels.values()) {
    const ordered = sortedBy(users, (user) => centreX(user.route.a) + centreX(user.route.b));
    const gap = ordered[0].via.gap;
    const spacing = Math.min(m.lane, (gap.to - gap.from - 2 * m.clearance) / ordered.length);
    ordered.forEach((user, lane) => {
      user.via.x = (gap.from + gap.to) / 2 + (lane - (ordered.length - 1) / 2) * spacing;
    });
  }

  // Ports: edges sharing a side of a tile fan out along it, ordered by where they are heading.
  const sides = new Map<string, { route: Routed; end: "a" | "b"; toward: number }[]>();
  const attach = (node: PlacedNode, side: "top" | "bottom", entry: { route: Routed; end: "a" | "b"; toward: number }) => {
    const key = `${node.id}:${side}`;
    sides.set(key, [...(sides.get(key) ?? []), entry]);
  };
  for (const route of routed) {
    const { a, b, via } = route;
    if (route.under) {
      attach(a, "bottom", { route, end: "a", toward: centreX(b) });
      attach(b, "bottom", { route, end: "b", toward: centreX(a) });
    } else {
      const downward = a.row < b.row;
      attach(a, downward ? "bottom" : "top", { route, end: "a", toward: via[0]?.x ?? centreX(b) });
      attach(b, downward ? "top" : "bottom", { route, end: "b", toward: via[via.length - 1]?.x ?? centreX(a) });
    }
  }
  for (const [key, entries] of sides) {
    const node = byId[key.slice(0, key.lastIndexOf(":"))];
    const ordered = sortedBy(entries, (entry) => entry.toward);
    const spacing = ordered.length > 1 ? Math.min(m.port, (node.width * 0.5) / (ordered.length - 1)) : 0;
    ordered.forEach((entry, slot) => {
      const x = centreX(node) + (slot - (ordered.length - 1) / 2) * spacing;
      if (entry.end === "a") entry.route.ax = x;
      else entry.route.bx = x;
    });
  }

  /* ----------------------------- paths and labels ---------------------------- */

  const tileBoxes = placed.map((node) => inflate(node, 2));
  const captionBoxes = tiers.map((band): Rect => ({ x: 0, y: band.y, width, height: band.height }));
  const labelBoxes: Rect[] = [];

  const placedEdges: PlacedEdge[] = routed.map((route) => {
    const { a, b, edge } = route;
    const segments: Segment[] = [];
    let end: Point;
    if (route.under) {
      const start = { x: route.ax, y: a.y + a.height };
      end = { x: route.bx, y: b.y + b.height };
      // Handles 4/3 of the dip below the row put the lowest point exactly `dip` under it.
      const reach = (m.dip * 4) / 3;
      segments.push({ p0: start, p1: { x: start.x, y: start.y + reach }, p2: { x: end.x, y: end.y + reach }, p3: end, straight: false });
    } else {
      const downward = a.row < b.row;
      let cursor: Point = { x: route.ax, y: downward ? a.y + a.height : a.y };
      end = { x: route.bx, y: downward ? b.y : b.y + b.height };
      for (const via of route.via) {
        const row = rows[via.row];
        const above = { x: via.x, y: row.y - m.clearance };
        const below = { x: via.x, y: row.y + row.height + m.clearance };
        const enter = downward ? above : below;
        const leave = downward ? below : above;
        segments.push(bend(cursor, enter), run(enter, leave));
        cursor = leave;
      }
      segments.push(bend(cursor, end));
    }

    const result: PlacedEdge = { id: edge.id, from: edge.from, to: edge.to, d: pathOf(segments), end: { x: round(end.x), y: round(end.y) } };
    if (edge.label) {
      const along = measure(segments);
      const boxWidth = Math.ceil(edge.label.length * m.label.char + 2 * m.label.pad);
      const boxAt = (fraction: number): Rect => {
        const point = along(fraction);
        return { x: round(clamp(point.x - boxWidth / 2, 2, Math.max(2, width - boxWidth - 2))), y: round(point.y - m.label.height / 2), width: boxWidth, height: m.label.height };
      };
      const candidates = LABEL_FRACTIONS.map(boxAt);
      const taken = labelBoxes.map((box) => inflate(box, 2));
      const clear = (box: Rect, obstacles: Rect[]) => !obstacles.some((obstacle) => overlaps(box, obstacle));
      // First choice: clear of tiles, captions and other labels. Then give up the captions, then just sit mid-edge.
      const box =
        candidates.find((candidate) => clear(candidate, [...tileBoxes, ...captionBoxes, ...taken])) ??
        candidates.find((candidate) => clear(candidate, [...tileBoxes, ...taken])) ??
        candidates[0];
      labelBoxes.push(box);
      result.label = box;
    }
    return result;
  });

  return { width, height, nodes: placed, byId, tiers, edges: placedEdges };
}
