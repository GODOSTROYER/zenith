"use client";
import { useEffect, useId, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { cx } from "@/lib/format";
import type { ServiceMarkKind } from "@/lib/view/mark-kinds";
import { ServiceMark } from "./service-mark";
import css from "./starter-stack.module.css";

/**
 * Geometry in the design file's own coordinates ("Connection preview", light
 * panel), so paths can be compared with it number for number.
 */
const VIEW = { x: 78, y: 212, w: 460, h: 204 };
const VIEW_BOX = `${VIEW.x} ${VIEW.y} ${VIEW.w} ${VIEW.h}`;
const CX = 308;
/** Half the block's width: a pulse travels until it reaches this side. */
const REACH = 63.24;

export type StarterTile = "github" | "docker" | "postgres" | "supabase";

interface Tile {
  kind: StarterTile & ServiceMarkKind;
  x: number;
  y: number;
  /** which way "in" is */
  dx: 1 | -1;
  dy: 1 | -1;
  /** place in the clockwise order the pulse follows */
  turn: number;
}

const TILES: Tile[] = [
  { kind: "github", x: 160, y: 249.6, dx: 1, dy: 1, turn: 0 },
  { kind: "docker", x: 456, y: 249.6, dx: -1, dy: 1, turn: 1 },
  { kind: "supabase", x: 160, y: 376.1, dx: 1, dy: -1, turn: 3 },
  { kind: "postgres", x: 456, y: 376.1, dx: -1, dy: -1, turn: 2 },
];

/** Every connector leaves its tile at the design's 29.9136°. */
const SLOPE = Math.tan((29.9136 * Math.PI) / 180);
const lineY = (t: Tile, x: number) => t.y + t.dy * Math.abs(x - (CX - t.dx * 146.93)) * SLOPE;

function connector(t: Tile) {
  const at = (away: number): [number, number] => {
    const x = CX - t.dx * away;
    return [x, lineY(t, x)];
  };
  return { outer: CX - t.dx * 226.9, corner: at(146.93), tile: at(123.6), block: at(REACH), centre: at(11) };
}

/** The outline of one layer's rim and of its top face, `drop` below the top one. */
const RIM = "M244.764 279.382V290.541C244.764 293.021 246.624 295.501 250.343 297.981L300.561 325.879C305.521 328.359 310.48 328.359 315.44 325.879L365.657 297.981C369.377 295.501 371.237 293.021 371.237 290.541V279.382";
const RIM_CLOSED = `${RIM}C371.237 281.552 369.377 283.722 365.657 285.891L315.44 313.79C310.48 316.27 305.521 316.27 300.561 313.79L250.343 285.891C246.624 283.722 244.764 281.552 244.764 279.382Z`;
const FACE = "M250.343 271.942L300.561 244.043C305.521 241.564 310.48 241.564 315.44 244.043L365.657 271.942C373.097 276.282 373.097 280.622 365.657 284.961L315.44 312.86C310.48 315.34 305.521 315.34 300.561 312.86L250.343 284.961C242.904 280.622 242.904 276.282 250.343 271.942Z";
const PLUS = "M285.682 278.452H330.319M308 265.433V291.471";
/** The dotted fan either side of the block, and the two dots at its points. */
const GUIDES = "M96 312.86H185.246M431.683 312.86H520M185.246 312.86L298.7 247.763C305 244.2 311 244.2 317.299 247.763L430.753 312.86M185.246 312.86L298.7 377.957C305 381.5 311 381.5 317.299 377.957L430.753 312.86";

const SIZES = { lg: 460, sm: 300 } as const;
const pct = (v: number) => `${v}%`;

export interface StarterStackIllustrationProps {
  /** `lg` for the empty states (02, 04); `sm` for an empty project card (01) */
  size?: keyof typeof SIZES;
  /** draw the faint dotted ground (off when the surface behind already has one) */
  ground?: boolean;
  /**
   * Makes the tiles links: pointing at one lights its line, and choosing it
   * lights the line briefly before the page opens. Without it the artwork is
   * decorative and hidden from assistive technology.
   */
  links?: Record<StarterTile, { href: string; label: string }>;
  /** opens a tile's page once its line has lit; without it the link is followed at once */
  onOpen?: (href: string) => void;
  className?: string;
}

/**
 * The starter illustration: an orange stack with a plus, joined to GitHub,
 * Docker, PostgreSQL and Supabase. Colours belong to the artwork and live in
 * its stylesheet, one set per theme. See `starter-stack.module.css` for motion.
 */
export function StarterStackIllustration({ size = "lg", ground = true, links, onOpen, className }: StarterStackIllustrationProps) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [lit, setLit] = useState<StarterTile>();
  const opening = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(opening.current), []);
  const url = (name: string) => `url(#${id}-${name})`;

  const open = (event: MouseEvent, tile: StarterTile, href: string) => {
    if (!onOpen) return;
    // New tab, new window and middle click keep the browser's own behaviour.
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    event.preventDefault();
    if (opening.current) return;
    setLit(tile);
    opening.current = setTimeout(() => onOpen(href), 260);
  };

  return (
    <div
      aria-hidden={links ? undefined : true}
      data-lit={lit}
      className={cx("relative max-w-full shrink-0 select-none", css.art, className)}
      style={{ width: SIZES[size], aspectRatio: `${VIEW.w} / ${VIEW.h}` }}
    >
      {ground && <div className={css.ground} />}

      <svg viewBox={VIEW_BOX} className={cx(css.layer, css.block)} fill="none" aria-hidden="true">
        <defs>
          <linearGradient id={`${id}-line`} x1="81" y1="0" x2="535" y2="0" gradientUnits="userSpaceOnUse">
            <stop stopColor="var(--s-line)" stopOpacity="0" />
            <stop offset="0.3" stopColor="var(--s-line)" />
            <stop offset="0.7" stopColor="var(--s-line)" />
            <stop offset="1" stopColor="var(--s-line)" stopOpacity="0" />
          </linearGradient>
          <Across id={`${id}-b`} stops={["var(--s-b1)", "var(--s-b2)", "var(--s-b3)"]} />
          <Across id={`${id}-m`} stops={["var(--s-m1)", "var(--s-m2)", "var(--s-m3)"]} />
          <Across id={`${id}-t`} stops={["#E84000", "#B62B02", "#E94C08"]} />
          <Down id={`${id}-bt`} stops={["var(--s-bt1)", "var(--s-bt2)"]} />
          <Down id={`${id}-mt`} stops={["var(--s-mt1)", "var(--s-mt2)"]} />
          <Down id={`${id}-tt`} stops={["#FFAE54", "#FF6726", "#F34A0A"]} />
        </defs>

        <path d={GUIDES} stroke={url("line")} strokeOpacity="var(--s-line-o)" strokeLinecap="round" strokeDasharray="1.8 9.2" />
        {TILES.map((t) => {
          const c = connector(t);
          return (
            <path
              key={t.kind}
              className={css.line}
              data-connector={t.kind}
              data-on={lit === t.kind || undefined}
              d={`M${c.outer} ${t.y}H${c.corner[0]}L${c.centre[0]} ${c.centre[1]}`}
              stroke={url("line")}
              strokeOpacity="var(--s-line-o)"
              strokeWidth="1.3"
              strokeLinejoin="round"
            />
          );
        })}
        <circle cx="209.425" cy="312.86" r="2.79" fill="var(--s-dot)" />
        <circle cx="406.575" cy="312.86" r="2.79" fill="var(--s-dot)" />

        <g strokeWidth="1.25" strokeLinejoin="round" stroke="var(--s-rim)" strokeOpacity="var(--s-rim-o)">
          {(["b", "m", "t"] as const).map((layer, i) => (
            <g key={layer} transform={`translate(0 ${52.077 - i * 26.0385})`}>
              <path d={RIM} fill={url(layer)} />
              <path d="M308 314.72V327.739" strokeOpacity="0.75" />
              <path d={FACE} fill={url(`${layer}t`)} stroke={layer === "t" ? "var(--s-rim-top)" : undefined} />
            </g>
          ))}
        </g>
        <path d={PLUS} stroke="white" strokeWidth="4.278" strokeLinecap="round" />
      </svg>

      {/* the glow of each layer, bottom to top */}
      {([[css.bottom, 52.077], [css.middle, 26.0385], [css.top, 0]] as const).map(([layer, drop]) => (
        <svg key={drop} viewBox={VIEW_BOX} className={cx(css.layer, layer)} fill="none" aria-hidden="true">
          <defs>
            <linearGradient id={`${id}-g${drop}`} x1="244.8" y1="0" x2="371.2" y2="0" gradientUnits="userSpaceOnUse">
              <stop stopColor="#FF6A15" stopOpacity="0.58" />
              <stop offset="0.43" stopColor="#FF9B32" stopOpacity="0.87" />
              <stop offset="0.55" stopColor="#FFC46F" stopOpacity="0.88" />
              <stop offset="1" stopColor="#FF651B" stopOpacity="0.72" />
            </linearGradient>
            <linearGradient id={`${id}-e${drop}`} x1="244.8" y1="0" x2="371.2" y2="0" gradientUnits="userSpaceOnUse">
              <stop stopColor="#FF7126" />
              <stop offset="0.2" stopColor="#FFBC46" />
              <stop offset="0.5" stopColor="#FFF7CC" />
              <stop offset="0.86" stopColor="#FFC153" />
              <stop offset="1" stopColor="#FF6A19" />
            </linearGradient>
            <radialGradient id={`${id}-p${drop}`}>
              <stop stopColor="#FF892A" stopOpacity="0.48" />
              <stop offset="0.6" stopColor="#FF6C14" stopOpacity="0.18" />
              <stop offset="1" stopColor="#FF5E1F" stopOpacity="0" />
            </radialGradient>
            <linearGradient id={`${id}-f${drop}`} x1="308" y1="242" x2="308" y2="315" gradientUnits="userSpaceOnUse">
              <stop stopColor="#FFDD67" stopOpacity="0.48" />
              <stop offset="0.58" stopColor="#FF921D" stopOpacity="0.09" />
              <stop offset="1" stopColor="#FF6512" stopOpacity="0.18" />
            </linearGradient>
          </defs>
          <g transform={`translate(0 ${drop})`}>
            <g className={css.glow}>
              <path d={RIM_CLOSED} fill={url(`g${drop}`)} stroke={url(`e${drop}`)} strokeWidth="1.45" />
              {drop === 0 && <path d={FACE} fill={url(`f${drop}`)} stroke={url(`e${drop}`)} strokeWidth="1.9" />}
              {drop === 0 && <path d={PLUS} stroke="white" strokeWidth="4.35" strokeLinecap="round" />}
            </g>
            <ellipse cx={CX} cy="322" rx="82" ry="25.5" fill={url(`p${drop}`)} opacity="0.59" />
          </g>
        </svg>
      ))}

      {/* the pulse on each line: a lit line, a comet riding it, and a flash where it lands */}
      {TILES.map((t) => {
        const c = connector(t);
        const angle = (Math.atan2(c.block[1] - c.tile[1], c.block[0] - c.tile[0]) * 180) / Math.PI;
        const at = { "--at": `${t.turn * 1.2 - 4.8}s` } as CSSProperties;
        const first = t.turn === 0 || undefined;
        return (
          <div key={t.kind} aria-hidden="true">
            <svg viewBox={VIEW_BOX} className={cx(css.layer, css.track)} style={at} data-first={first} data-on={lit === t.kind || undefined} fill="none">
              <path d={`M${c.tile}L${c.block}`} stroke="#FF7132" strokeWidth="1.6" strokeLinecap="round" className={css.glow} />
            </svg>
            <svg viewBox={VIEW_BOX} className={cx(css.layer, css.hit)} style={at}>
              <circle cx={c.block[0]} cy={c.block[1]} r="12.5" fill={url("spark")} />
              <circle cx={c.block[0]} cy={c.block[1]} r="2.15" fill="#FFF9CE" />
            </svg>
            <svg
              viewBox={VIEW_BOX}
              className={cx(css.layer, css.comet)}
              data-first={first}
              data-comet={t.kind}
              style={{
                ...at,
                "--dx": pct(((c.block[0] - c.tile[0]) / VIEW.w) * 100),
                "--dy": pct(((c.block[1] - c.tile[1]) / VIEW.h) * 100),
              } as CSSProperties}
            >
              <defs>
                <linearGradient id={`${id}-trail-${t.kind}`}>
                  <stop stopColor="#FF5E00" stopOpacity="0" />
                  <stop offset="0.5" stopColor="#FF6517" stopOpacity="0.63" />
                  <stop offset="0.84" stopColor="#FF9226" />
                  <stop offset="1" stopColor="#FFE395" />
                </linearGradient>
                {first && (
                  <radialGradient id={`${id}-spark`}>
                    <stop stopColor="#FF8627" stopOpacity="0.96" />
                    <stop offset="0.41" stopColor="#FF7624" stopOpacity="0.42" />
                    <stop offset="1" stopColor="#FF621F" stopOpacity="0" />
                  </radialGradient>
                )}
              </defs>
              <g transform={`translate(${c.tile[0]} ${c.tile[1]}) rotate(${angle})`}>
                <rect x="-22.4" y="-1.1" width="23" height="2.2" rx="1" fill={url(`trail-${t.kind}`)} />
                <circle r="10.5" fill={url("spark")} />
                <circle data-pulse r="2.04" fill="#FFF7DA" stroke="#FF7518" strokeWidth="0.92" />
              </g>
            </svg>
          </div>
        );
      })}

      {TILES.map((t) => {
        const link = links?.[t.kind];
        const cls = cx(css.tile, "rounded-[27%] border border-line bg-bg2 shadow-card");
        const style = { left: pct(((t.x - VIEW.x) / VIEW.w) * 100), top: pct(((t.y - VIEW.y) / VIEW.h) * 100) };
        const mark = <ServiceMark kind={t.kind} size={size === "lg" ? 28 : 18} />;
        if (!link) return <span key={t.kind} className={cls} style={style}>{mark}</span>;
        const off = () => { if (!opening.current) setLit(undefined); };
        return (
          <a
            key={t.kind}
            href={link.href}
            aria-label={link.label}
            title={link.label}
            className={cx(cls, "min-h-11 min-w-11 hover:border-line-strong")}
            style={style}
            onPointerEnter={() => { if (!opening.current) setLit(t.kind); }}
            onPointerLeave={off}
            onFocus={() => { if (!opening.current) setLit(t.kind); }}
            onBlur={off}
            onClick={(event) => open(event, t.kind, link.href)}
          >
            {mark}
          </a>
        );
      })}
    </div>
  );
}

function Across({ id, stops }: { id: string; stops: string[] }) {
  return (
    <linearGradient id={id} x1="244.8" y1="0" x2="371.2" y2="0" gradientUnits="userSpaceOnUse">
      {stops.map((color, i) => <stop key={i} offset={i / (stops.length - 1)} stopColor={color} />)}
    </linearGradient>
  );
}

function Down({ id, stops }: { id: string; stops: string[] }) {
  return (
    <linearGradient id={id} x1="244.8" y1="242.2" x2="307.4" y2="351.3" gradientUnits="userSpaceOnUse">
      {stops.map((color, i) => <stop key={i} offset={i / (stops.length - 1)} stopColor={color} />)}
    </linearGradient>
  );
}
