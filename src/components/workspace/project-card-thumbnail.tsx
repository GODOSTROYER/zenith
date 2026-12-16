/**
 * The project card's picture of its service graph (01): each service and
 * resource as its mark in a small tile on the dotted canvas ground, joined by
 * the bindings between them.
 *
 * Static and deterministic — a left-to-right layering of the manifest, no
 * React Flow and no measuring. Positions are percentages of the box, the
 * connectors an SVG stretched over it with non-scaling strokes, so one layout
 * serves the wide desktop card and the narrow phone card alike.
 *
 * Interim: replace with the canvas foundation's `GraphThumbnail` once it
 * ships (shared request filed by S1).
 */
import { cx } from "@/lib/format";
import { ServiceMark } from "@/components/marks/service-mark";
import type { ManifestGraph } from "@/lib/view/manifest-shape";
import { serviceKind } from "@/lib/view/service-kind";
import type { ServiceMarkKind } from "@/lib/view/mark-kinds";

/** At most this many columns; deeper nodes share the last one. */
export const MAX_LAYERS = 4;
/** At most this many tiles per column; the rest fold into a "+N" tile. */
export const MAX_ROWS = 3;

export interface ThumbnailTile {
  id: string;
  /** null for the "+N" overflow tile */
  mark: ServiceMarkKind | null;
  /** the node's name, or "+2" for the overflow tile */
  label: string;
  /** centre, in percent of the box */
  x: number;
  y: number;
}

export interface ThumbnailLayout {
  tiles: ThumbnailTile[];
  /** SVG path data in a 0–100 box */
  edges: string[];
}

const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Columns by longest path along the bindings (a node sits one column right of
 * everything that binds to it), rows by the order of their callers. Routes are
 * not drawn: the design shows the services and what they use.
 */
export function thumbnailLayout(graph: ManifestGraph): ThumbnailLayout {
  const nodes = [
    ...graph.services.map((s) => ({ id: s.id, name: s.name, mark: serviceKind(s, graph).mark })),
    ...graph.resources.map((r) => ({ id: r.id, name: r.name, mark: serviceKind(r, graph).mark })),
  ];
  if (nodes.length === 0) return { tiles: [], edges: [] };
  const ids = new Set(nodes.map((n) => n.id));
  const links = graph.bindings.filter((b) => b.from !== b.to && ids.has(b.from) && ids.has(b.to));

  // Longest-path layering; bounded passes so a cycle cannot loop forever.
  const depth = new Map(nodes.map((n) => [n.id, 0]));
  for (let pass = 0; pass < nodes.length; pass++) {
    let moved = false;
    for (const l of links) {
      const next = Math.min(depth.get(l.from)! + 1, MAX_LAYERS - 1);
      if (next > depth.get(l.to)!) {
        depth.set(l.to, next);
        moved = true;
      }
    }
    if (!moved) break;
  }

  const order = new Map(nodes.map((n, i) => [n.id, i]));
  const layerCount = Math.max(...depth.values()) + 1;
  const layers: (typeof nodes)[] = Array.from({ length: layerCount }, () => []);
  for (const n of nodes) layers[depth.get(n.id)!].push(n);

  // One barycentre pass: a node sits level with the callers that reach it.
  const rowOf = new Map<string, number>();
  layers.forEach((layer, li) => {
    if (li > 0) {
      const weight = (id: string) => {
        const from = links.filter((l) => l.to === id && rowOf.has(l.from)).map((l) => rowOf.get(l.from)!);
        return from.length ? from.reduce((a, b) => a + b, 0) / from.length : Number.MAX_SAFE_INTEGER;
      };
      layer.sort((a, b) => weight(a.id) - weight(b.id) || order.get(a.id)! - order.get(b.id)!);
    }
    layer.forEach((n, ri) => rowOf.set(n.id, ri));
  });

  const xGap = layerCount > 1 ? Math.min(26, 68 / (layerCount - 1)) : 0;
  const tiles: ThumbnailTile[] = [];
  const at = new Map<string, { x: number; y: number }>();
  layers.forEach((layer, li) => {
    const shown = layer.length > MAX_ROWS ? layer.slice(0, MAX_ROWS - 1) : layer;
    const rows = layer.length > MAX_ROWS ? MAX_ROWS : layer.length;
    const yGap = rows > 1 ? Math.min(46, 64 / (rows - 1)) : 0;
    const x = round(50 + (li - (layerCount - 1) / 2) * xGap);
    const yAt = (ri: number) => round(50 + (ri - (rows - 1) / 2) * yGap);
    shown.forEach((n, ri) => {
      const p = { x, y: yAt(ri) };
      at.set(n.id, p);
      tiles.push({ id: n.id, mark: n.mark, label: n.name, ...p });
    });
    if (layer.length > MAX_ROWS) {
      tiles.push({ id: `more-${li}`, mark: null, label: `+${layer.length - shown.length}`, x, y: yAt(MAX_ROWS - 1) });
    }
  });

  const edges = links
    .filter((l) => at.has(l.from) && at.has(l.to))
    .map((l) => {
      const a = at.get(l.from)!;
      const b = at.get(l.to)!;
      if (a.y === b.y || a.x === b.x) return `M${a.x} ${a.y}L${b.x} ${b.y}`;
      const mid = round((a.x + b.x) / 2);
      return `M${a.x} ${a.y}H${mid}V${b.y}H${b.x}`;
    });

  return { tiles, edges: [...new Set(edges)] };
}

/** The dotted canvas ground every thumbnail sits on. */
export const CANVAS_GROUND = {
  backgroundImage: "radial-gradient(color-mix(in srgb, var(--ink-faint) 40%, transparent) 1px, transparent 1.3px)",
  backgroundSize: "14px 14px",
} as const;

export function ProjectCardThumbnail({ graph, className }: { graph: ManifestGraph; className?: string }) {
  const { tiles, edges } = thumbnailLayout(graph);
  return (
    <div aria-hidden="true" className={cx("relative overflow-hidden bg-canvas", className)} style={CANVAS_GROUND}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" fill="none">
        {edges.map((d) => (
          <path key={d} d={d} className="stroke-line-strong" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        ))}
      </svg>
      {tiles.map((t) => (
        <span
          key={t.id}
          title={t.mark ? t.label : undefined}
          className="absolute flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[9px] border border-line bg-bg2 shadow-card sm:h-10 sm:w-10 sm:rounded-[10px]"
          style={{ left: `${t.x}%`, top: `${t.y}%` }}
        >
          {t.mark ? (
            <ServiceMark kind={t.mark} size={20} />
          ) : (
            <span className="text-[12px] font-medium text-ink-mute">{t.label}</span>
          )}
        </span>
      ))}
    </div>
  );
}
