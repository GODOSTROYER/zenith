"use client";
import { useState } from "react";
import {
  EdgeLabelRenderer,
  getSmoothStepPath,
  type Edge,
  type EdgeProps,
} from "@xyflow/react";
import { Chip } from "@/components/ui/chip";
import { cx } from "@/lib/format";

export interface BindingEdgeData extends Record<string, unknown> {
  capability: string;
  note?: string;
  /** a deployment is releasing this edge's target right now */
  live?: boolean;
  diff?: "create" | "delete";
  /** a filter is running and neither end of this edge matches */
  dimmed?: boolean;
  /** either end is selected or changed: draw in the signal orange */
  highlighted?: boolean;
}

export type BindingEdge = Edge<BindingEdgeData, "binding">;

/** Same words the node chips use, so create/delete never reads as colour alone. */
const DIFF_CHIP = {
  create: { tone: "signal" as const, text: "new" },
  delete: { tone: "err" as const, text: "removing" },
};

/** Endpoint dot radius (the small hollow ports on screen 05). */
const DOT_R = 3;

/**
 * A binding, drawn as the design draws it: a thin neutral orthogonal
 * connector with a small dot at each end. Orange when either end is selected
 * or changed; dashed while staged; marching only during a real deployment.
 * The full explanation lives in the panel — clicking the edge opens it.
 */
export function BindingEdgeView({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}: EdgeProps<BindingEdge>) {
  const [hover, setHover] = useState(false);

  const [path, labelX, labelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
    borderRadius: 8,
    offset: 24,
  });

  const hot = Boolean(data?.highlighted || selected);
  const stroke =
    data?.diff === "delete"
      ? "var(--err)"
      : data?.diff === "create" || hot
        ? "var(--signal)"
        : hover
          ? "var(--ink-faint)"
          : "var(--line-strong)";

  const chip = data?.diff ? DIFF_CHIP[data.diff] : undefined;
  // Dense graphs can put unrelated edge midpoints at precisely the same
  // coordinate. Reveal one inspected binding, leaving all topology visible.
  const showCapability = Boolean(data?.capability) && (hover || Boolean(selected));
  const opacity = data?.dimmed ? 0.2 : data?.diff === "delete" ? 0.5 : 1;

  return (
    <>
      <path
        d={path}
        fill="none"
        stroke={stroke}
        strokeWidth={hot || hover ? 1.75 : 1.25}
        strokeDasharray={data?.diff ? "5 5" : undefined}
        strokeOpacity={opacity}
        className={cx(data?.live && "edge-live")}
        style={{ transition: "stroke var(--dur-fast) var(--ease-swift)" }}
      />
      {[
        [sourceX, sourceY],
        [targetX, targetY],
      ].map(([x, y], i) => (
        <circle
          key={i}
          cx={x}
          cy={y}
          r={DOT_R}
          fill="var(--bg2)"
          stroke={stroke}
          strokeWidth={1.25}
          opacity={opacity}
          pointerEvents="none"
        />
      ))}
      <path
        d={path}
        fill="none"
        stroke="transparent"
        strokeWidth={18}
        style={{ cursor: "pointer" }}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
      />
      {showCapability && (
        <EdgeLabelRenderer>
          <div
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              opacity: data?.dimmed ? 0.3 : undefined,
            }}
            className="pointer-events-none absolute z-10 flex items-center gap-1"
          >
            {/* Pending state stays explicit when inspecting a binding. */}
            {chip && <Chip tone={chip.tone}>{chip.text}</Chip>}
            <span className="rounded-ctl border border-line bg-bg3 px-2 py-1 font-mono text-[12px] text-ink shadow-card">
              {data?.capability}
            </span>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const edgeTypes = { binding: BindingEdgeView };
