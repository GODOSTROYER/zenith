/**
 * The static mini graph inside a project card (screen 01): each service and
 * resource as its mark in a small rounded tile, joined by thin orthogonal
 * lines on the dotted canvas ground. An empty graph draws the starter
 * illustration instead (01 "Meridian", 02, 04).
 *
 * Laid out by the canvas's own `layoutGraph` and scaled into the box, so the
 * thumbnail and the canvas never disagree about where a node sits. Plain HTML
 * and SVG — no React Flow — so a grid of cards stays cheap. Presentational:
 * no client hooks besides `useId`.
 *
 *   <ServiceGraphThumbnail manifest={project.workingManifest} label="Atlas" />
 *   <ServiceGraphThumbnail nodes={[{ id: "web", mark: "nextjs" }]} size="sm" />
 */
import { useId } from "react";
import { cx } from "@/lib/format";
import { serviceKind, type ManifestGraph, type ServiceMarkKind } from "@/lib/view";
import { ServiceMark, StarterStackIllustration } from "@/components/marks";
import { layoutGraph, NODE_SIZE, type Stratum } from "@/components/map/layout";

export interface ThumbnailNode {
  id: string;
  mark: ServiceMarkKind;
  /** shown in the accessible label; the id when absent */
  name?: string;
  /** the canvas column; `service` when absent */
  stratum?: Stratum;
}

export interface ThumbnailEdge {
  source: string;
  target: string;
}

export type ThumbnailSize = "sm" | "md" | { width: number; height: number };

export interface ThumbnailInput {
  manifest?: ManifestGraph;
  /** explicit graph; used when no manifest is given */
  nodes?: ThumbnailNode[];
  edges?: ThumbnailEdge[];
}

export interface ThumbnailBox {
  width: number;
  height: number;
  /** tile edge in px at full scale */
  tile: number;
  /** the largest layout → thumbnail scale (keeps a sparse graph from spreading out) */
  maxScale: number;
}

export interface PlacedThumbnailNode extends ThumbnailNode {
  stratum: Stratum;
  /** tile centre, px from the box's top-left */
  x: number;
  y: number;
}

export interface PlacedThumbnailEdge extends ThumbnailEdge {
  /** SVG path data, from the source tile's face to the target tile's face */
  path: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
}

export interface ThumbnailLayout {
  width: number;
  height: number;
  /** tile edge in px (shrinks below the box's tile when the graph is dense) */
  tile: number;
  /** mark edge in px */
  mark: number;
  nodes: PlacedThumbnailNode[];
  edges: PlacedThumbnailEdge[];
}

/** Measured from screen 01 (desktop card graph area ≈ 374 × 165, 40 px tiles). */
export const THUMBNAIL_BOX: Record<"sm" | "md", ThumbnailBox> = {
  sm: { width: 240, height: 112, tile: 28, maxScale: 0.22 },
  md: { width: 374, height: 164, tile: 40, maxScale: 0.32 },
};

export function thumbnailBox(size: ThumbnailSize = "md"): ThumbnailBox {
  if (typeof size === "string") return THUMBNAIL_BOX[size];
  const base = size.height >= 140 && size.width >= 300 ? THUMBNAIL_BOX.md : THUMBNAIL_BOX.sm;
  return { ...base, width: size.width, height: size.height };
}

/* ------------------------------ manifest → graph ------------------------------ */

/**
 * Routes the canvas folds into their service card: a route bound (`http`) to
 * exactly one service is not drawn on its own.
 */
export function foldedRouteIds(m: ManifestGraph): Set<string> {
  const services = new Set(m.services.map((s) => s.id));
  const folded = new Set<string>();
  for (const r of m.routes) {
    const targets = new Set(
      m.bindings.filter((b) => b.from === r.id && b.capability === "http" && services.has(b.to)).map((b) => b.to)
    );
    if (targets.size === 1) folded.add(r.id);
  }
  return folded;
}

/** The nodes and edges a manifest draws: services, resources, unfolded routes, deduplicated bindings. */
export function thumbnailGraph(m: ManifestGraph): { nodes: ThumbnailNode[]; edges: ThumbnailEdge[] } {
  const folded = foldedRouteIds(m);
  const nodes: ThumbnailNode[] = [
    ...m.routes
      .filter((r) => !folded.has(r.id))
      .map((r): ThumbnailNode => ({ id: r.id, mark: "web", name: r.host, stratum: "route" })),
    ...m.services.map((s): ThumbnailNode => ({ id: s.id, mark: serviceKind(s, m).mark, name: s.name, stratum: "service" })),
    ...m.resources.map((r): ThumbnailNode => ({ id: r.id, mark: serviceKind(r, m).mark, name: r.name, stratum: "resource" })),
  ];
  return { nodes, edges: m.bindings.map((b) => ({ source: b.from, target: b.to })) };
}

/* ---------------------------------- layout ---------------------------------- */

const r1 = (n: number) => Math.round(n * 10) / 10;

function edgePath(a: { x: number; y: number }, b: { x: number; y: number }, tile: number) {
  const half = tile / 2;
  // Same column (service → service): a straight vertical between the faces.
  if (Math.abs(b.x - a.x) < tile) {
    const dir = b.y >= a.y ? 1 : -1;
    const from = { x: a.x, y: r1(a.y + dir * half) };
    const to = { x: a.x, y: r1(b.y - dir * half) };
    return { from, to, path: `M${from.x} ${from.y}V${to.y}` };
  }
  // Across columns: out of the facing side, one elbow at the midpoint, into the other.
  const dir = b.x >= a.x ? 1 : -1;
  const from = { x: r1(a.x + dir * half), y: a.y };
  const to = { x: r1(b.x - dir * half), y: b.y };
  const mid = r1((from.x + to.x) / 2);
  const path = from.y === to.y ? `M${from.x} ${from.y}H${to.x}` : `M${from.x} ${from.y}H${mid}V${to.y}H${to.x}`;
  return { from, to, path };
}

/**
 * The pure part: manifest (or explicit nodes/edges) → `layoutGraph` → tile
 * centres scaled into `box` (fit and centred, aspect preserved, never larger
 * than `box.maxScale`). Edges to unknown ids, self-loops and duplicates are
 * dropped. An empty graph returns no nodes.
 */
export function thumbnailLayout(input: ThumbnailInput, box: ThumbnailBox = THUMBNAIL_BOX.md): ThumbnailLayout {
  const graph = input.manifest ? thumbnailGraph(input.manifest) : { nodes: input.nodes ?? [], edges: input.edges ?? [] };
  const nodes = graph.nodes.map((n) => ({ ...n, stratum: n.stratum ?? ("service" as Stratum) }));
  const known = new Set(nodes.map((n) => n.id));
  const seen = new Set<string>();
  const edges: ThumbnailEdge[] = [];
  for (const e of graph.edges) {
    const key = `${e.source}\u0000${e.target}`;
    if (e.source === e.target || !known.has(e.source) || !known.has(e.target) || seen.has(key)) continue;
    seen.add(key);
    edges.push({ source: e.source, target: e.target });
  }

  const empty: ThumbnailLayout = { width: box.width, height: box.height, tile: box.tile, mark: markFor(box.tile), nodes: [], edges: [] };
  if (nodes.length === 0) return empty;

  const laid = layoutGraph(
    nodes.map((n) => ({ id: n.id, stratum: n.stratum })),
    edges
  );
  const centre = (n: (typeof nodes)[number]) => {
    const p = laid[n.id] ?? { x: 0, y: 0 };
    const size = NODE_SIZE[n.stratum];
    return { x: p.x + size.width / 2, y: p.y + size.height / 2 };
  };
  const centres = nodes.map(centre);
  const minX = Math.min(...centres.map((c) => c.x));
  const maxX = Math.max(...centres.map((c) => c.x));
  const minY = Math.min(...centres.map((c) => c.y));
  const maxY = Math.max(...centres.map((c) => c.y));
  const spanX = maxX - minX;
  const spanY = maxY - minY;

  // Fit and centre; a dense graph shrinks its tiles (and with them the
  // padding) until neighbours keep a gap.
  let tile = box.tile;
  let scale = box.maxScale;
  for (let pass = 0; pass < 4; pass++) {
    const pad = tile / 2 + Math.max(8, tile / 3);
    const availX = Math.max(0, box.width - 2 * pad);
    const availY = Math.max(0, box.height - 2 * pad);
    scale = Math.min(box.maxScale, spanX > 0 ? availX / spanX : Infinity, spanY > 0 ? availY / spanY : Infinity);
    let pitch = Infinity;
    for (let i = 0; i < centres.length; i++)
      for (let j = i + 1; j < centres.length; j++) {
        const d = Math.max(Math.abs(centres[i].x - centres[j].x), Math.abs(centres[i].y - centres[j].y)) * scale;
        pitch = Math.min(pitch, d);
      }
    const next = Math.max(12, Math.min(box.tile, Math.floor(pitch - Math.max(4, box.tile / 4))));
    if (next >= tile) break;
    tile = next;
  }

  const offX = box.width / 2 - ((minX + maxX) / 2) * scale;
  const offY = box.height / 2 - ((minY + maxY) / 2) * scale;
  const placed: PlacedThumbnailNode[] = nodes.map((n, i) => ({
    ...n,
    x: r1(centres[i].x * scale + offX),
    y: r1(centres[i].y * scale + offY),
  }));
  const byId = new Map(placed.map((n) => [n.id, n]));
  return {
    width: box.width,
    height: box.height,
    tile,
    mark: markFor(tile),
    nodes: placed,
    edges: edges.map((e) => ({ ...e, ...edgePath(byId.get(e.source)!, byId.get(e.target)!, tile) })),
  };
}

function markFor(tile: number) {
  return Math.max(10, Math.round(tile * 0.55));
}

/** "Atlas: web, api, worker, pg and 1 more" */
export function thumbnailLabel(label: string | undefined, nodes: readonly ThumbnailNode[]): string {
  const head = label ?? "Service graph";
  if (nodes.length === 0) return `${head}: no services yet`;
  const names = nodes.map((n) => n.name ?? n.id);
  const shown = names.slice(0, 4).join(", ");
  return `${head}: ${shown}${names.length > 4 ? ` and ${names.length - 4} more` : ""}`;
}

/* -------------------------------- component -------------------------------- */

export interface ServiceGraphThumbnailProps extends ThumbnailInput {
  size?: ThumbnailSize;
  className?: string;
  /** the project name; the accessible label reads "<label>: web, api, Postgres…" */
  label?: string;
}

export function ServiceGraphThumbnail({ manifest, nodes, edges, size = "md", className, label }: ServiceGraphThumbnailProps) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const box = thumbnailBox(size);
  const layout = thumbnailLayout({ manifest, nodes, edges }, box);
  const { width: W, height: H } = layout;

  return (
    <div
      role="img"
      aria-label={thumbnailLabel(label, layout.nodes)}
      className={cx("relative w-full select-none overflow-hidden bg-canvas", className)}
      style={{ maxWidth: W, aspectRatio: `${W} / ${H}` }}
    >
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="xMidYMid meet"
        className="absolute inset-0 h-full w-full"
        fill="none"
        aria-hidden="true"
      >
        <defs>
          <pattern id={`${id}-dots`} width="12" height="12" patternUnits="userSpaceOnUse">
            <circle cx="6" cy="6" r="0.8" className="fill-ink-faint" />
          </pattern>
        </defs>
        <rect width={W} height={H} fill={`url(#${id}-dots)`} opacity="0.45" />
        <g className="stroke-ink-faint" strokeWidth="1" strokeLinejoin="round">
          {layout.edges.map((e) => (
            <path key={`${e.source}-${e.target}`} d={e.path} />
          ))}
        </g>
        <g className="fill-bg2 stroke-ink-faint" strokeWidth="1">
          {layout.edges.flatMap((e) => [
            <circle key={`${e.source}-${e.target}-a`} cx={e.from.x} cy={e.from.y} r="2" />,
            <circle key={`${e.source}-${e.target}-b`} cx={e.to.x} cy={e.to.y} r="2" />,
          ])}
        </g>
      </svg>

      {layout.nodes.length === 0 ? (
        <div aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
          <StarterStackIllustration size="sm" ground={false} />
        </div>
      ) : (
        layout.nodes.map((n) => (
          <span
            key={n.id}
            aria-hidden="true"
            data-node={n.id}
            className={cx(
              "absolute flex items-center justify-center border border-line bg-bg2 shadow-card",
              layout.tile >= 34 ? "rounded-[10px]" : "rounded-ctl"
            )}
            style={{
              left: `${(n.x / W) * 100}%`,
              top: `${(n.y / H) * 100}%`,
              width: layout.tile,
              height: layout.tile,
              transform: "translate(-50%, -50%)",
            }}
          >
            <ServiceMark kind={n.mark} size={layout.mark} />
          </span>
        ))
      )}
    </div>
  );
}
