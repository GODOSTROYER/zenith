"use client";
/**
 * React Flow node wrappers around `ServiceNodeCard`. The card draws; this
 * file owns the map's interaction contract: the roving tab stop, keyboard
 * walking, the context menu, bind-mode affordances and the accessible name.
 */
import { useEffect, useRef } from "react";
import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import type { DotStatus } from "@/components/ui/status-dot";
import { cx } from "@/lib/format";
import { addressStateLabel, type AddressState } from "@/lib/view/serving-address";
import type { Ownership } from "@/lib/domain/types";
import type { DriftItem } from "@/lib/drift";
import type { ServiceStatusView } from "@/lib/view";
import type { ServiceMarkKind } from "@/lib/view/mark-kinds";
import { SIDE_SOURCE, SIDE_TARGET, nodeSize, type LayoutDirection, type NodeVariant, type Stratum } from "./layout";
import { ServiceNodeCard, metaText, type NodeMeta } from "./service-node-card";

export type { NodeMeta } from "./service-node-card";

export interface MapNodeData extends Record<string, unknown> {
  name: string;
  stratum: Stratum;
  /** service kind, resource kind, or "route" */
  kind: string;
  /** the mark drawn beside the name (`serviceKind().mark`); generic glyph when absent */
  mark?: ServiceMarkKind;
  /** role in the design's words ("Website", "Database") — `serviceKind().label` */
  roleLabel?: string;
  /** mono sub-line: primary host, connection address or source path (`nodeAddress`) */
  address?: string;
  /** the address was invented by the sandbox provider */
  addressSimulated?: boolean;
  addressState?: AddressState;
  /** right-hand meta: replicas, provider, Direct, cost, version… */
  meta?: NodeMeta;
  /** status word for the footer (`serviceStatus`) */
  status?: ServiceStatusView;
  /** a staged or simulated change: orange border + this line ("Scaling 3 → 4 replicas") */
  changed?: string;
  /** with `changed`: status word to show instead ("Scaling") */
  changedStatus?: string;
  /** routes folded into this service card (bound to it alone) */
  routeIds?: string[];
  /** card variant; defaults to `full` (`compact` for the TB/phone layout) */
  variant?: NodeVariant;
  /** layout direction, which decides where the edge handles sit */
  direction?: LayoutDirection;
  /** `data-tour` hook placed on the card root */
  tour?: string;
  /** the older one-line detail (size × replicas, schedule…), kept for the accessible name */
  sub?: string;
  costUsd: number;
  /** legacy dot status, derived from `status` */
  health?: DotStatus;
  healthLabel?: string;
  /** how this node differs from what the selected environment runs */
  diff?: "create" | "update" | "delete";
  /**
   * How this node differs from what the provider actually FOUND — the other
   * direction entirely from `diff`, which is about what has not been deployed
   * yet. Absent when nothing is deployed, when the provider cannot observe, or
   * when the node matches.
   */
  drift?: Pick<DriftItem, "kind" | "severity" | "detail">;
  ownership?: Ownership;
  /** a deployment is touching this node right now */
  live?: boolean;
  tls?: boolean;
  bindState?: "source" | "candidate";
  selected?: boolean;
  /** this node holds the graph's single tab stop (roving tabIndex) */
  focused?: boolean;
  /** "3 of 7" — where this node sits in the keyboard order */
  posLabel?: string;
  /** names of everything bound to or from this node, for the accessible name */
  connections?: string[];
  /** a filter is running and this node is not one of the matches */
  dimmed?: boolean;
  onActivate?: () => void;
  /** the graph took focus here — usually via Tab or an arrow key */
  onFocus?: () => void;
  /** arrow keys walk the keyboard order: -1 back, +1 forward */
  onNav?: (delta: -1 | 1) => void;
  /** right-click, the context-menu key or the ⋯ button, in viewport coordinates */
  onMenu?: (x: number, y: number) => void;
}

export type MapNode = Node<MapNodeData, "route" | "service" | "resource">;

const KIND_LABEL: Record<string, string> = {
  web: "web service",
  worker: "worker",
  cron: "scheduled job",
  static: "static site",
  postgres: "postgres",
  redis: "redis",
  object_store: "object store",
  queue: "queue",
  email: "email",
};

const FALLBACK_MARK: Record<Stratum, ServiceMarkKind> = { route: "web", service: "unknown", resource: "unknown" };

/**
 * Edge anchors. Invisible: the edge draws its own endpoint dots, so a node
 * with no connections shows no ports. Never a drag target.
 */
const HANDLE: React.CSSProperties = {
  width: 6,
  height: 6,
  border: "none",
  background: "transparent",
  minWidth: 0,
  minHeight: 0,
  opacity: 0,
};

const DIFF_TITLE: Record<NonNullable<MapNodeData["diff"]>, string> = {
  create: "Not deployed yet — the next deploy to this environment creates it.",
  update: "Changed since the last deploy to this environment.",
  delete: "Still running — the next deploy to this environment removes it.",
};

const DRIFT_TITLE: Record<DriftItem["kind"], string> = {
  missing: "drift: deployed here, but the provider cannot find it",
  changed: "drift: does not match the revision deployed here",
  extra: "drift: present here, and nothing deployed owns it",
};

const BIND_LABEL: Record<NonNullable<MapNodeData["bindState"]>, string> = {
  source: "picked as the source of the new connection",
  candidate: "can be the target of the new connection",
};

/**
 * What a screen reader says for a node: what it is, then how it differs from
 * the deployed system, then its state — the same order the node reads visually.
 */
export function accessibleName(data: MapNodeData): string {
  const parts = [
    data.name,
    data.stratum === "route" ? "route" : (data.roleLabel ?? KIND_LABEL[data.kind] ?? data.kind),
  ];
  if (data.stratum === "route") parts.push(data.tls ? "TLS on" : "no TLS");
  if (data.address) parts.push(`${data.address}${data.addressState ? ` (${addressStateLabel[data.addressState]})` : data.addressSimulated ? " (simulated address)" : ""}`);
  if (data.sub) parts.push(data.sub);
  if (data.diff) parts.push(DIFF_TITLE[data.diff]);
  if (data.changed) parts.push(data.changed);
  if (data.drift) parts.push(DRIFT_TITLE[data.drift.kind]);
  if (data.healthLabel) parts.push(data.healthLabel);
  const meta = metaText(data.meta);
  if (meta) parts.push(meta);
  // The bindings are the point of the map, and a screen reader could not hear
  // them at all: edges have no accessible presence of their own.
  parts.push(
    data.connections?.length
      ? `connected to ${data.connections.join(", ")}`
      : "not connected to anything"
  );
  if (data.bindState) parts.push(BIND_LABEL[data.bindState]);
  if (data.selected) parts.push("open in the inspector");
  if (data.dimmed) parts.push("does not match the current filter");
  if (data.posLabel) parts.push(data.posLabel);
  return parts.join(", ");
}

/** One node: the card plus the map's interaction contract. */
function MapNodeView({ id, data }: NodeProps<MapNode>) {
  const variant = data.variant ?? (data.direction === "TB" ? "compact" : "full");
  const size = nodeSize(data.stratum, variant);
  const ref = useRef<HTMLDivElement>(null);
  const tb = data.direction === "TB";

  // Roving focus: only the node the graph considers current is tabbable, so
  // the whole map is one tab stop. When an arrow key moves that flag, the DOM
  // focus has to follow it — but only if focus was already inside the graph,
  // otherwise a background poll would steal it from wherever the user is.
  useEffect(() => {
    if (!data.focused) return;
    const active = document.activeElement;
    if (active === ref.current) return;
    if (active instanceof HTMLElement && active.dataset.mapNode) ref.current?.focus();
  }, [data.focused]);

  return (
    // Filtered-out nodes fade rather than disappear: the map must keep showing
    // the whole system, or it stops agreeing with the Changes panel.
    <div
      className="relative transition-opacity duration-[var(--dur-base)] [transition-timing-function:var(--ease-swift)]"
      style={{ width: size.width, height: size.height, opacity: data.dimmed ? 0.28 : undefined }}
    >
      <Handle type="target" position={tb ? Position.Top : Position.Left} isConnectable={false} style={HANDLE} />
      {tb && <Handle id={SIDE_TARGET} type="target" position={Position.Right} isConnectable={false} style={HANDLE} />}
      <ServiceNodeCard
        ref={ref}
        data-map-node="true"
        data-node-id={id}
        role={data.onActivate ? "button" : "group"}
        tabIndex={data.focused ? 0 : -1}
        aria-label={accessibleName(data)}
        cardTitle={data.diff ? DIFF_TITLE[data.diff] : undefined}
        tour={data.tour}
        variant={variant}
        name={data.name}
        mark={data.mark ?? FALLBACK_MARK[data.stratum]}
        address={data.address}
        addressSimulated={data.addressSimulated}
        addressState={data.addressState}
        roleLabel={data.roleLabel ?? data.sub}
        status={data.diff === "delete" ? null : data.status}
        meta={data.meta}
        selected={Boolean(data.selected)}
        changed={data.changed}
        changedStatus={data.changedStatus}
        diff={data.diff}
        drift={data.drift}
        live={data.live}
        onMenu={data.onMenu}
        onClick={() => data.onActivate?.()}
        onFocus={() => data.onFocus?.()}
        onContextMenu={(e) => {
          if (!data.onMenu) return;
          e.preventDefault();
          data.onMenu(e.clientX, e.clientY);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            data.onActivate?.();
          } else if (e.key === "ArrowDown" || e.key === "ArrowRight") {
            e.preventDefault();
            data.onNav?.(1);
          } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
            e.preventDefault();
            data.onNav?.(-1);
          } else if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
            // The same menu the mouse gets, opened at the node's own corner.
            e.preventDefault();
            const box = ref.current?.getBoundingClientRect();
            if (box) data.onMenu?.(box.left + 12, box.bottom - 6);
          }
        }}
        className={cx(
          "outline-none focus-visible:ring-2 focus-visible:ring-focus",
          data.bindState === "source" && "ring-2 ring-signal",
          data.bindState === "candidate" && "cursor-crosshair hover:border-signal",
          !data.bindState && !data.selected && !data.changed && !data.diff && "hover:border-line-strong",
          !data.bindState && data.onActivate && "cursor-pointer"
        )}
      />
      <Handle type="source" position={tb ? Position.Bottom : Position.Right} isConnectable={false} style={HANDLE} />
      {tb && <Handle id={SIDE_SOURCE} type="source" position={Position.Right} isConnectable={false} style={HANDLE} />}
    </div>
  );
}

export const RouteNode = MapNodeView;
export const ServiceNode = MapNodeView;
export const ResourceNode = MapNodeView;

export const nodeTypes = {
  route: RouteNode,
  service: ServiceNode,
  resource: ResourceNode,
};
