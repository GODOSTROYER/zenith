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
 * Bindings are routed the way a circuit board is, not just drawn:
 *  - the space between two rows is a channel. Every binding that has to move
 *    sideways in it gets a horizontal track of its own, so no two bindings ever
 *    share a line they do not share an end with, and the channel grows as tall
 *    as its tracks need;
 *  - bindings that reach the same node for the same capability join into one
 *    line and carry one label, which sits directly above that node — never on a
 *    tier caption, never on another label;
 *  - a binding that has to pass a row of tiles goes through a gap in that row
 *    (never behind a tile, where it would read as ending there).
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
}

export interface LayoutEdge {
  id: string;
  from: string;
  to: string;
  /** the capability word shown on the line; bindings into one node with the same word share a line */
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
  /** least space between the last row of a tier and the caption of the next */
  tierGap: number;
  captionHeight: number;
  /** between a tier caption and its first row */
  captionGap: number;
  tile: Record<Tier, { min: number; max: number; height: number; maxColumns: number }>;
  /** least spacing between two ports on one side of a tile */
  port: number;
  /** widest spacing between two lines passing a row through the same gap */
  lane: number;
  /** spacing between two horizontal tracks in the channel between two rows */
  track: number;
  /** corner radius of a routed line */
  radius: number;
  /** breathing room between a line or label and anything it must not touch */
  clearance: number;
  /** the visible piece of line between a label and the tile under it */
  stub: number;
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
}

/** One capability label. Bindings that join into one line share it. */
export interface PlacedLabel extends Rect {
  id: string;
  text: string;
  /** ids of the bindings it names */
  edges: string[];
}

export interface MapLayout {
  width: number;
  height: number;
  /** reading order: top to bottom, left to right */
  nodes: PlacedNode[];
  byId: Record<string, PlacedNode>;
  tiers: TierBand[];
  edges: PlacedEdge[];
  labels: PlacedLabel[];
}

interface Row {
  tier: Tier;
  /** first row of its tier: the tier caption sits above it */
  first: boolean;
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

/** A binding between two rows, read top to bottom whichever way it points. */
interface Wire {
  edge: LayoutEdge;
  upper: PlacedNode;
  lower: PlacedNode;
  /** the binding points downward: `upper` is its source */
  down: boolean;
  /** wires of one bundle join on their way to `lower` and share a label */
  bundle: string;
  /** x at the upper port, in every row passed, and at the lower port */
  xs: number[];
}

/** A binding between two nodes of one row: it dips under the row. */
interface Dip {
  edge: LayoutEdge;
  a: PlacedNode;
  b: PlacedNode;
  depth: number;
}

/** What one bundle does in one channel: where its wires come in, and the one place they leave. */
interface Net {
  bundle: string;
  /** entry points that are not already above the exit */
  ins: number[];
  out: number;
  from: number;
  to: number;
}

interface Port {
  key: string;
  toward: number[];
  labelWidth: number;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const round = (value: number) => Math.round(value * 2) / 2;
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const centreX = (rect: Rect) => rect.x + rect.width / 2;
const xy = (p: Point) => `${round(p.x)} ${round(p.y)}`;

/** Sort by key, ties in the order given. */
function sortedBy<T>(items: T[], key: (item: T) => number): T[] {
  return items
    .map((item, position) => ({ item, position, k: key(item) }))
    .sort((p, q) => p.k - q.k || p.position - q.position)
    .map((entry) => entry.item);
}

/** Do the open segments p–q and r–s cross? Shared endpoints do not count. */
function crosses(p: Point, q: Point, r: Point, s: Point): boolean {
  const side = (a: Point, b: Point, c: Point) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
  return side(p, q, r) * side(p, q, s) < 0 && side(r, s, p) * side(r, s, q) < 0;
}

/** A polyline of vertical and horizontal runs, drawn with its corners rounded. */
function roundedPath(points: Point[], radius: number): string {
  const last = points.length - 1;
  let d = `M${xy(points[0])}`;
  for (let i = 1; i < last; i++) {
    const corner = points[i];
    const before = Math.hypot(corner.x - points[i - 1].x, corner.y - points[i - 1].y);
    const after = Math.hypot(points[i + 1].x - corner.x, points[i + 1].y - corner.y);
    // A run between two corners is shared by both; a run to an end belongs to its one corner.
    const r = Math.min(radius, i - 1 === 0 ? before : before / 2, i + 1 === last ? after : after / 2);
    const back = (from: Point, length: number) => ({ x: corner.x + ((from.x - corner.x) / length) * r, y: corner.y + ((from.y - corner.y) / length) * r });
    d += ` L${xy(back(points[i - 1], before || 1))} Q${xy(corner)} ${xy(back(points[i + 1], after || 1))}`;
  }
  return `${d} L${xy(points[last])}`;
}

/**
 * The order of the tracks in one channel, top to bottom: the one with the
 * fewest crossings, and with no line leaving the channel on top of a line
 * entering it.
 */
function orderTracks(nets: Net[], near: number): Net[] {
  const EDGE = 0.5;
  const OVERLAP = 8;
  const within = (x: number, net: Net) => x > net.from + EDGE && x < net.to - EDGE;
  /** The cost of `a` running above `b`. */
  const above = (a: Net, b: Net) => {
    let cost = within(a.out, b) ? 1 : 0;
    for (const x of b.ins) {
      if (within(x, a)) cost += 1;
      if (Math.abs(x - a.out) < near) cost += OVERLAP;
    }
    return cost;
  };
  const total = (order: Net[]) => {
    let sum = 0;
    for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) sum += above(order[i], order[j]);
    return sum;
  };

  let order = sortedBy(nets, (net) => net.out);
  let score = total(order);
  for (let pass = 0; pass < 8 && score > 0; pass++) {
    let improved = false;
    for (const net of nets) {
      const rest = order.filter((other) => other !== net);
      for (let slot = 0; slot <= rest.length; slot++) {
        const candidate = [...rest.slice(0, slot), net, ...rest.slice(slot)];
        const candidateScore = total(candidate);
        if (candidateScore < score) {
          order = candidate;
          score = candidateScore;
          improved = true;
        }
      }
    }
    if (!improved) break;
  }
  return order;
}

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

  // Rows first, heights later: how tall a channel is depends on what is routed through it.
  const rows: Row[] = [];
  const counts = new Map<Tier, number>();
  for (const tier of TIERS) {
    const members = [...known.values()].filter((node) => node.tier === tier);
    if (members.length === 0) continue;
    counts.set(tier, members.length);
    const spec = m.tile[tier];
    const inner = Math.max(spec.min, width - 2 * m.margin);
    const columns = clamp(Math.floor((inner + m.columnGap) / (spec.min + m.columnGap)), 1, spec.maxColumns);
    const tileWidth = Math.min(spec.max, Math.floor((inner - (columns - 1) * m.columnGap) / columns));
    const rowCount = Math.ceil(members.length / columns);
    // Balanced rows: four tiles in a three-wide tier read better as 2·2 than 3·1.
    const perRow = Math.ceil(members.length / rowCount);
    const ranked = sortedBy(members, rank);
    for (let r = 0; r < rowCount; r++) {
      rows.push({ tier, first: r === 0, ids: ranked.slice(r * perRow, (r + 1) * perRow).map((node) => node.id), y: 0, height: spec.height, tileWidth });
    }
  }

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

  // Only the order of the rows matters for counting crossings, not their final heights.
  const spot = (id: string): Point => ({ x: cx.get(id)!, y: rowOf.get(id)! });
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

  // Tiles know their column now; `y` is filled in once the channels are sized.
  const placed: PlacedNode[] = [];
  const byId: Record<string, PlacedNode> = {};
  rows.forEach((row, r) =>
    row.ids.forEach((id, slot) => {
      const node: PlacedNode = { id, tier: row.tier, row: r, x: round(slotCentre(row, slot) - row.tileWidth / 2), y: 0, width: row.tileWidth, height: row.height };
      placed.push(node);
      byId[id] = node;
    }),
  );

  /* ----------------------------- wires and bundles --------------------------- */

  const labelWidth = (text: string | undefined) => (text ? Math.ceil(text.length * m.label.char + 2 * m.label.pad) : 0);

  const wires: Wire[] = [];
  const dips: Dip[] = [];
  const bundles = new Map<string, Wire[]>();
  for (const edge of links) {
    const a = byId[edge.from];
    const b = byId[edge.to];
    if (a.row === b.row) {
      dips.push({ edge, a, b, depth: 0 });
      continue;
    }
    const down = a.row < b.row;
    const upper = down ? a : b;
    const lower = down ? b : a;
    // Same lower node, same capability, same direction: one line into the node, one label.
    const bundle = edge.label ? `${lower.id}|${edge.label}|${down ? "down" : "up"}` : `#${edge.id}`;
    const wire: Wire = { edge, upper, lower, down, bundle, xs: [] };
    wires.push(wire);
    bundles.set(bundle, [...(bundles.get(bundle) ?? []), wire]);
  }

  /** The free ways through a row: both margins and every space between two tiles. */
  const gapsOf = (r: number): Gap[] => {
    const tiles = rows[r].ids.map((id) => byId[id]);
    const bounds = [0, ...tiles.flatMap((tile) => [tile.x, tile.x + tile.width]), width];
    const gaps: Gap[] = [];
    for (let i = 0; i < bounds.length; i += 2) {
      if (bounds[i + 1] - bounds[i] >= 2 * m.clearance) gaps.push({ index: i / 2, from: bounds[i], to: bounds[i + 1] });
    }
    return gaps;
  };

  // A bundle passes each row in its way through one gap, the one nearest its
  // straight line, and as near that line inside the gap as the tiles allow.
  const passX = new Map<string, number>();
  const passKey = (bundle: string, row: number) => `${bundle}@${row}`;
  const lanes = new Map<string, { gap: Gap; users: { bundle: string; row: number; ideal: number }[] }>();
  for (const [bundle, members] of bundles) {
    const lower = members[0].lower;
    for (let r = Math.min(...members.map((wire) => wire.upper.row)) + 1; r < lower.row; r++) {
      const passing = members.filter((wire) => wire.upper.row < r);
      const ideal = mean(passing.map((wire) => centreX(wire.upper) + ((centreX(lower) - centreX(wire.upper)) * (r - wire.upper.row)) / (lower.row - wire.upper.row)));
      passX.set(passKey(bundle, r), ideal);
      const gaps = gapsOf(r);
      if (gaps.length === 0) continue;
      const away = (gap: Gap) => Math.max(0, gap.from - ideal, ideal - gap.to);
      const mid = (gap: Gap) => (gap.from + gap.to) / 2;
      // On a tie, the inner gap.
      const gap = gaps.reduce((chosen, candidate) => {
        const d = away(candidate) - away(chosen);
        if (Math.abs(d) > 1) return d < 0 ? candidate : chosen;
        return Math.abs(mid(candidate) - width / 2) < Math.abs(mid(chosen) - width / 2) ? candidate : chosen;
      });
      const key = `${r}:${gap.index}`;
      const lane = lanes.get(key) ?? { gap, users: [] };
      lane.users.push({ bundle, row: r, ideal });
      lanes.set(key, lane);
    }
  }
  // Bundles sharing a gap run side by side in it, a lane apart, never against a tile.
  for (const { gap, users } of lanes.values()) {
    const ordered = sortedBy(users, (user) => user.ideal);
    const inset = Math.min((gap.to - gap.from) / 2, m.port);
    const low = gap.from + inset;
    const high = gap.to - inset;
    const xs = ordered.map((user) => clamp(user.ideal, low, high));
    if ((ordered.length - 1) * m.lane <= high - low) {
      for (let i = 1; i < xs.length; i++) xs[i] = Math.max(xs[i], xs[i - 1] + m.lane);
      xs[xs.length - 1] = Math.min(xs[xs.length - 1], high);
      for (let i = xs.length - 2; i >= 0; i--) xs[i] = Math.min(xs[i], xs[i + 1] - m.lane);
    } else {
      const spacing = Math.min(m.lane, (gap.to - gap.from - 2 * m.clearance) / ordered.length);
      xs.forEach((_, lane) => (xs[lane] = (gap.from + gap.to) / 2 + (lane - (ordered.length - 1) / 2) * spacing));
    }
    ordered.forEach((user, lane) => passX.set(passKey(user.bundle, user.row), xs[lane]));
  }

  /* ---------------------------------- ports ---------------------------------- */

  // Lines sharing a side of a tile fan out along it, ordered by where they are heading.
  const sides = new Map<string, Port[]>();
  const attach = (node: PlacedNode, side: "top" | "bottom", key: string, toward: number, reserve = 0) => {
    const id = `${node.id}:${side}`;
    const ports = sides.get(id) ?? [];
    sides.set(id, ports);
    let port = ports.find((candidate) => candidate.key === key);
    if (!port) {
      port = { key, toward: [], labelWidth: reserve };
      ports.push(port);
    }
    port.toward.push(toward);
  };
  for (const wire of wires) {
    const { upper, lower, bundle } = wire;
    const passes = lower.row - upper.row > 1;
    attach(upper, "bottom", bundle, passes ? passX.get(passKey(bundle, upper.row + 1))! : centreX(lower));
    attach(lower, "top", bundle, passes ? passX.get(passKey(bundle, lower.row - 1))! : centreX(upper), labelWidth(wire.edge.label));
  }
  for (const dip of dips) {
    attach(dip.a, "bottom", `dip:${dip.edge.id}`, centreX(dip.b));
    attach(dip.b, "bottom", `dip:${dip.edge.id}`, centreX(dip.a));
  }

  const portX = new Map<string, number>();
  const portAt = (node: PlacedNode, side: "top" | "bottom", key: string) => portX.get(`${node.id}:${side}:${key}`)!;
  /** The x a wire arrives from, just above its lower node. Needs the bottom ports. */
  const arrival = (wire: Wire) => (wire.lower.row - wire.upper.row > 1 ? passX.get(passKey(wire.bundle, wire.lower.row - 1))! : portAt(wire.upper, "bottom", wire.bundle));

  /**
   * Once the lines know where they leave their tiles: a lane that is only a
   * step away from the line feeding it moves under that line, so the line runs
   * straight instead of making a small jog. Rows top to bottom, so it carries on down.
   */
  const straighten = () => {
    const keys = sortedBy([...lanes.keys()], (key) => Number(key.slice(0, key.indexOf(":"))));
    for (const key of keys) {
      const { gap, users } = lanes.get(key)!;
      for (const user of users) {
        const current = passX.get(passKey(user.bundle, user.row))!;
        const others = users.filter((other) => other !== user).map((other) => passX.get(passKey(other.bundle, other.row))!);
        const feeds = bundles
          .get(user.bundle)!
          .filter((wire) => wire.upper.row < user.row)
          .map((wire) => (wire.upper.row === user.row - 1 ? portAt(wire.upper, "bottom", wire.bundle) : passX.get(passKey(wire.bundle, user.row - 1))!));
        const fits = (x: number) => Math.abs(x - current) <= m.port && x >= gap.from + m.clearance && x <= gap.to - m.clearance && others.every((other) => Math.abs(other - x) >= m.lane);
        const target = sortedBy(feeds.filter(fits), (x) => Math.abs(x - current))[0];
        if (target !== undefined) passX.set(passKey(user.bundle, user.row), target);
      }
    }
  };

  for (const side of ["bottom", "top"] as const) {
    if (side === "top") straighten();
    for (const [id, ports] of sides) {
      if (!id.endsWith(`:${side}`)) continue;
      const node = byId[id.slice(0, id.lastIndexOf(":"))];
      const ordered = sortedBy(ports, (port) => mean(port.toward));
      const first = ordered[0];
      const lastPort = ordered[ordered.length - 1];

      if (side === "top" && ordered.length === 1) {
        // A lone port moves under a line that is already coming straight down, so that line stays straight.
        const reach = node.width / 2 - m.port - first.labelWidth / 2;
        const straight = sortedBy(
          (bundles.get(first.key) ?? []).map(arrival).filter((x) => Math.abs(x - centreX(node)) <= reach),
          (x) => Math.abs(x - centreX(node)),
        );
        portX.set(`${id}:${first.key}`, straight[0] ?? centreX(node));
        continue;
      }

      // Neighbouring ports keep their labels apart; the whole fan stays on the tile.
      const steps = ordered.slice(1).map((port, i) => Math.max(m.port, (ordered[i].labelWidth + port.labelWidth) / 2 + m.clearance));
      const span = steps.reduce((sum, step) => sum + step, 0);
      const room = Math.max(0, node.width - 2 * m.port - Math.max(first.labelWidth, lastPort.labelWidth));
      const squeeze = span > room ? room / span : 1;
      let x = centreX(node) - (span * squeeze) / 2;
      ordered.forEach((port, i) => {
        if (i > 0) x += steps[i - 1] * squeeze;
        portX.set(`${id}:${port.key}`, x);
      });
    }
  }

  for (const wire of wires) {
    const { upper, lower, bundle } = wire;
    wire.xs = [portAt(upper, "bottom", bundle)];
    for (let r = upper.row + 1; r < lower.row; r++) wire.xs.push(passX.get(passKey(bundle, r))!);
    wire.xs.push(portAt(lower, "top", bundle));
  }

  /* --------------------------------- channels -------------------------------- */

  // Channel `g` is the space between row `g` and row `g + 1`. A bundle that has
  // to move sideways in it gets one horizontal track, shared by all its wires.
  const tracks: Map<string, number>[] = [];
  for (let g = 0; g < rows.length - 1; g++) {
    const nets = new Map<string, Net>();
    for (const wire of wires) {
      if (wire.upper.row > g || wire.lower.row <= g) continue;
      const enter = wire.xs[g - wire.upper.row];
      const leave = wire.xs[g - wire.upper.row + 1];
      const net = nets.get(wire.bundle) ?? { bundle: wire.bundle, ins: [], out: leave, from: leave, to: leave };
      nets.set(wire.bundle, net);
      if (Math.abs(enter - leave) > 0.5 && !net.ins.includes(enter)) {
        net.ins.push(enter);
        net.from = Math.min(net.from, enter);
        net.to = Math.max(net.to, enter);
      }
    }
    const moving = [...nets.values()].filter((net) => net.ins.length > 0);
    tracks.push(new Map(orderTracks(moving, m.port / 2).map((net, index) => [net.bundle, index])));
  }

  // Same-row bindings dip under their row, the widest deepest, so their labels stack instead of colliding.
  const dipsOf = rows.map((_, r) => sortedBy(dips.filter((dip) => dip.a.row === r), (dip) => Math.abs(centreX(dip.a) - centreX(dip.b))));
  for (const group of dipsOf) group.forEach((dip, level) => (dip.depth = m.dip + level * (m.label.height + m.clearance)));
  const dipZone = (r: number) => (dipsOf[r].length > 0 ? dipsOf[r][dipsOf[r].length - 1].depth + m.label.height / 2 + m.clearance : 0);

  const labelled = [...bundles.values()].filter((members) => members[0].edge.label);
  const labelsAbove = (r: number) => labelled.some((members) => members[0].lower.row === r);

  /* ------------------------------ vertical placing --------------------------- */

  // Between two rows, top to bottom: room for dips, the tracks, the labels of
  // the row below, then that row's tier caption. Captions and labels each get a
  // band nothing else is placed in; lines only ever cross them going straight down.
  const tiers: TierBand[] = [];
  const trackTop: number[] = [];
  const labelTop: number[] = [];
  let y = m.top;
  rows.forEach((row, r) => {
    const caption = row.first ? m.captionHeight + m.captionGap : 0;
    if (r > 0) {
      const g = r - 1;
      const count = tracks[g].size;
      const trackZone = count > 0 ? 2 * (m.radius + m.clearance) + (count - 1) * m.track : 0;
      const labelZone = labelsAbove(r) ? m.clearance + m.label.height + (row.first ? 2 * m.clearance : m.stub) : 0;
      const needed = dipZone(g) + trackZone + labelZone;
      const slack = Math.max(0, (row.first ? m.tierGap : m.rowGap) - needed);
      y += dipZone(g);
      // Tracks sit in the middle of whatever room is left over.
      trackTop[g] = y + slack / 2 + m.radius + m.clearance;
      y += trackZone + slack;
      labelTop[g] = y + m.clearance;
      y += labelZone;
    }
    if (row.first) tiers.push({ tier: row.tier, count: counts.get(row.tier)!, y, height: m.captionHeight });
    y += caption;
    row.y = y;
    for (const id of row.ids) byId[id].y = y;
    y += row.height;
  });
  const height = y + (rows.length > 0 ? dipZone(rows.length - 1) : 0) + m.bottom;

  /* ----------------------------- paths and labels ---------------------------- */

  const placedById = new Map<string, PlacedEdge>();
  const labels: PlacedLabel[] = [];
  const labelBox = (centre: number, top: number, text: string): Rect => {
    const boxWidth = labelWidth(text);
    return { x: round(clamp(centre - boxWidth / 2, m.clearance, Math.max(m.clearance, width - boxWidth - m.clearance))), y: round(top), width: boxWidth, height: m.label.height };
  };

  for (const wire of wires) {
    const { upper, lower, edge } = wire;
    const points: Point[] = [{ x: wire.xs[0], y: upper.y + upper.height }];
    for (let g = upper.row; g < lower.row; g++) {
      const enter = wire.xs[g - upper.row];
      const leave = wire.xs[g - upper.row + 1];
      if (Math.abs(enter - leave) <= 0.5) continue;
      const trackY = trackTop[g] + tracks[g].get(wire.bundle)! * m.track;
      points.push({ x: enter, y: trackY }, { x: leave, y: trackY });
    }
    points.push({ x: wire.xs[wire.xs.length - 1], y: lower.y });
    if (!wire.down) points.reverse();
    const end = points[points.length - 1];
    placedById.set(edge.id, { id: edge.id, from: edge.from, to: edge.to, d: roundedPath(points, m.radius), end: { x: round(end.x), y: round(end.y) } });
  }
  for (const [bundle, members] of bundles) {
    const { edge, lower } = members[0];
    if (!edge.label) continue;
    labels.push({ id: bundle, text: edge.label, edges: members.map((wire) => wire.edge.id), ...labelBox(portAt(lower, "top", bundle), labelTop[lower.row - 1], edge.label) });
  }

  for (const dip of dips) {
    const { a, b, edge } = dip;
    const start = { x: portAt(a, "bottom", `dip:${edge.id}`), y: a.y + a.height };
    const end = { x: portAt(b, "bottom", `dip:${edge.id}`), y: b.y + b.height };
    // Handles 4/3 of the depth below the row put the lowest point exactly `depth` under it.
    const reach = (dip.depth * 4) / 3;
    const d = `M${xy(start)} C${xy({ x: start.x, y: start.y + reach })} ${xy({ x: end.x, y: end.y + reach })} ${xy(end)}`;
    placedById.set(edge.id, { id: edge.id, from: edge.from, to: edge.to, d, end: { x: round(end.x), y: round(end.y) } });
    if (edge.label) labels.push({ id: `#${edge.id}`, text: edge.label, edges: [edge.id], ...labelBox((start.x + end.x) / 2, start.y + dip.depth - m.label.height / 2, edge.label) });
  }

  // Bindings in the order they were given, whatever order they were routed in.
  const placedEdges = links.map((edge) => placedById.get(edge.id)!);

  return { width, height, nodes: placed, byId, tiers, edges: placedEdges, labels };
}
