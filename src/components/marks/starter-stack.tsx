import { useId, type CSSProperties } from "react";
import { cx } from "@/lib/format";
import type { ServiceMarkKind } from "@/lib/view/mark-kinds";
import { ServiceMark } from "./service-mark";

/**
 * Geometry in one 400 × 180 drawing space (measured from screen 02). Tiles are
 * HTML over the SVG so their marks stay crisp at whole-pixel sizes.
 */
const W = 400;
const H = 180;
const CX = 200;

const TILES: { kind: ServiceMarkKind; x: number; y: number; side: -1 | 1 }[] = [
  { kind: "github", x: 72, y: 36, side: -1 },
  { kind: "docker", x: 328, y: 36, side: 1 },
  { kind: "supabase", x: 72, y: 142, side: -1 },
  { kind: "postgres", x: 328, y: 142, side: 1 },
];

/** Where each tile's connector meets the block (the block's side faces). */
const JOIN: [number, number][] = [
  [158, 74],
  [242, 74],
  [160, 104],
  [240, 104],
];

type Line = { from: [number, number]; to: [number, number] };

/** Tile connectors, every one drawn left to right: into the block on the left, out of it on the right. */
const CONNECTORS: Line[] = TILES.map((t, i) => {
  const tile: [number, number] = [t.x - t.side * 22, t.y + (t.y < 90 ? 10 : -10)];
  return t.side < 0 ? { from: tile, to: JOIN[i] } : { from: JOIN[i], to: tile };
});

/** The dotted guides either side of the block. */
const GUIDES: Line[] = [
  { from: [34, 89], to: [146, 89] },
  { from: [254, 89], to: [366, 89] },
];

/**
 * A dot that rides one line. It rests on the line's midpoint and travels half
 * the line each way, so it is on the line at every moment and with motion off.
 */
function Rider({ line, delay, glow }: { line: Line; delay: number; glow?: boolean }) {
  const [x1, y1] = line.from;
  const [x2, y2] = line.to;
  const style = { "--ride-x": `${(x2 - x1) / 2}px`, "--ride-y": `${(y2 - y1) / 2}px`, animationDelay: `${delay}s` } as CSSProperties;
  return (
    <g className="starter-rider" style={style}>
      {glow && <circle cx={(x1 + x2) / 2} cy={(y1 + y2) / 2} r="6" opacity="0.18" />}
      <circle cx={(x1 + x2) / 2} cy={(y1 + y2) / 2} r="2.4" />
    </g>
  );
}

/** One isometric plate: top face, left face, right face. */
function plate(top: number, w = 108, h = 54, t = 13) {
  const l = CX - w / 2;
  const r = CX + w / 2;
  const mid = top + h / 2;
  const bottom = top + h;
  return {
    top: `${CX},${top} ${r},${mid} ${CX},${bottom} ${l},${mid}`,
    left: `${l},${mid} ${CX},${bottom} ${CX},${bottom + t} ${l},${mid + t}`,
    right: `${r},${mid} ${CX},${bottom} ${CX},${bottom + t} ${r},${mid + t}`,
  };
}

const LAYERS = [
  { top: 58, opacity: 0.35 },
  { top: 42, opacity: 0.6 },
  { top: 26, opacity: 1 },
];

const SIZES = {
  lg: { width: 400, tile: 46, mark: 24 },
  sm: { width: 300, tile: 34, mark: 18 },
} as const;

export interface StarterStackIllustrationProps {
  /** `lg` for the empty states (02, 04); `sm` for an empty project card (01, "Meridian") */
  size?: keyof typeof SIZES;
  /** draw the faint dotted ground (off when the surface behind already has one) */
  ground?: boolean;
  className?: string;
}

/**
 * The starter illustration: an orange stack of layers with a plus, joined to
 * GitHub, Docker, Supabase and Postgres tiles. Decorative — the heading beside
 * it carries the meaning — so it is hidden from assistive technology.
 * Colours: `signal` for the block and connectors, `ink-faint` for the ground,
 * `bg2` + `line` for the tiles; the plus is a fixed white highlight and the
 * side faces a black shade, both theme-invariant on the orange.
 */
export function StarterStackIllustration({ size = "lg", ground = true, className }: StarterStackIllustrationProps) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const s = SIZES[size];
  const top = plate(LAYERS[2].top);
  const plusY = LAYERS[2].top + 27;
  return (
    <div
      aria-hidden="true"
      className={cx("relative max-w-full shrink-0 select-none", className)}
      style={{ width: s.width, aspectRatio: `${W} / ${H}` }}
    >
      <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 h-full w-full overflow-visible" fill="none">
        <defs>
          <pattern id={`${id}-dots`} width="12" height="12" patternUnits="userSpaceOnUse">
            <circle cx="6" cy="6" r="0.9" className="fill-ink-faint" />
          </pattern>
          <radialGradient id={`${id}-glow`} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--signal)" stopOpacity="0.32" />
            <stop offset="100%" stopColor="var(--signal)" stopOpacity="0" />
          </radialGradient>
        </defs>

        {ground && <rect width={W} height={H} fill={`url(#${id}-dots)`} opacity="0.18" />}

        {/* outward hairlines and the dotted guides between tiles and block */}
        <g className="stroke-signal" strokeWidth="1">
          {TILES.map((t) => (
            <line key={`out-${t.kind}`} x1={t.side < 0 ? 0 : W} y1={t.y} x2={t.x - t.side * 26} y2={t.y} strokeOpacity="0.22" />
          ))}
          {CONNECTORS.map((l, i) => (
            <line key={TILES[i].kind} x1={l.from[0]} y1={l.from[1]} x2={l.to[0]} y2={l.to[1]} strokeOpacity="0.6" />
          ))}
        </g>
        <g className="stroke-ink-faint" strokeWidth="1.4" strokeLinecap="round" strokeDasharray="0 6" strokeOpacity="0.55">
          {GUIDES.map((l) => <line key={l.from[0]} className="starter-guide" x1={l.from[0]} y1={l.from[1]} x2={l.to[0]} y2={l.to[1]} />)}
        </g>
        <g className="fill-signal">
          {CONNECTORS.map((l, i) => <Rider key={TILES[i].kind} line={l} delay={[-0.4, -2, -1.6, -3.2][i]} glow />)}
          {GUIDES.map((l, i) => <Rider key={l.from[0]} line={l} delay={i ? -2.8 : -1.2} />)}
        </g>

        <ellipse cx={CX} cy="100" rx="96" ry="56" fill={`url(#${id}-glow)`} />

        {LAYERS.map((layer, i) => {
          const p = plate(layer.top);
          const lead = i === LAYERS.length - 1;
          return (
            <g key={layer.top} opacity={layer.opacity} strokeLinejoin="round" strokeWidth="6">
              <polygon points={p.left} className="fill-signal stroke-signal" />
              <polygon points={p.right} className="fill-signal stroke-signal" />
              {/* the lead plate's sides are shaded; the layers under it read as lit glass */}
              <polygon points={p.left} className={lead ? "fill-black" : "fill-white"} fillOpacity={lead ? 0.14 : 0.22} />
              <polygon points={p.right} className={lead ? "fill-black" : "fill-white"} fillOpacity={lead ? 0.26 : 0.1} />
              <polygon points={p.top} className="fill-signal stroke-signal" />
              {!lead && <polygon points={p.top} className="fill-white" fillOpacity="0.28" />}
              {/* the lit rim the design draws round each glass layer */}
              {!lead && (
                <polyline
                  points={`${p.left.split(" ")[0]} ${p.left.split(" ")[3]} ${p.left.split(" ")[2]} ${p.right.split(" ")[3]} ${p.right.split(" ")[0]}`}
                  className="stroke-white"
                  strokeOpacity="0.55"
                  strokeWidth="1.2"
                  fill="none"
                />
              )}
            </g>
          );
        })}
        <polygon points={top.top} className="fill-white" fillOpacity="0.08" />
        <g className="fill-white">
          <rect x={CX - 17} y={plusY - 2} width="34" height="4" rx="2" />
          <rect x={CX - 2} y={plusY - 17} width="4" height="34" rx="2" />
        </g>
      </svg>

      {TILES.map((t) => (
        <span
          key={t.kind}
          className="absolute flex items-center justify-center rounded-[10px] border border-line bg-bg2 shadow-card"
          style={{
            left: `${(t.x / W) * 100}%`,
            top: `${(t.y / H) * 100}%`,
            width: s.tile,
            height: s.tile,
            transform: "translate(-50%, -50%)",
          }}
        >
          <ServiceMark kind={t.kind} size={s.mark} />
        </span>
      ))}
    </div>
  );
}
