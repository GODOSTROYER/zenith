/**
 * Shapes more than one stub domain returns or accepts. Kept small: a stub's own
 * return type lives beside it in its domain file.
 */
import type { Actor } from "@/lib/domain/types";
import { nameKey, round, seeded } from "./example";

/**
 * A manifest node a screen already has in hand (service or resource), passed to
 * stubs whose example data must name it. A real implementation reads names
 * from the manifest and may ignore these.
 */
export interface NodeRef {
  /** `Service.id` / `Resource.id` */
  id: string;
  name: string;
  /** `ServiceKind` or `ResourceKind` when known ("web", "worker", "postgres"…) */
  kind?: string;
}

/** A workspace member a screen already has in hand (from `GET /api/workspace/sharing`). */
export interface MemberRef {
  id: string;
  name: string;
  email?: string;
}

/** Who did something. `Actor` with an optional id, for records reconstructed from audit. */
export type ActorRef = Pick<Actor, "type" | "name"> & { id?: string };

/** One sample of a time series. `t` is ISO, `v` is in the series unit. */
export interface SeriesPoint {
  t: string;
  v: number;
}

/**
 * Where a runtime figure came from. `simulated` is true for the Sandbox log
 * simulator; `source` names the generator or the observability source
 * ("logsim", "cloudwatch", "prometheus").
 */
export interface RuntimeProvenance {
  simulated: boolean;
  source: string;
}

/** A step in a short progress list (restart, test, restore, verify). */
export interface ProgressStep<K extends string = string> {
  key: K;
  label: string;
  detail?: string;
  status: "done" | "running" | "pending" | "failed" | "skipped";
}

/** One "label: before → after" row of an impact table. */
export interface BeforeAfter<V = string> {
  label: string;
  before: V;
  after: V;
}

/* --------------------------- runtime example data -------------------------- */

/** Runtime figures one node shows in the design (07, 10, 11, 19, 27, 28). */
export interface ExampleRuntime {
  rps: number;
  p95Ms: number;
  usualP95Ms: number;
  cpuPct: number;
  memoryMiB: number;
  memoryLimitMiB: number;
  errorRatePct: number;
}

/** The design's numbers for Atlas (api is the slow one). Keyed by `nameKey(node.name)`. */
const DESIGN_RUNTIME: Record<string, ExampleRuntime> = {
  api: { rps: 1800, p95Ms: 1800, usualP95Ms: 96, cpuPct: 94, memoryMiB: 430, memoryLimitMiB: 512, errorRatePct: 1.2 },
  web: { rps: 620, p95Ms: 140, usualP95Ms: 120, cpuPct: 22, memoryMiB: 312, memoryLimitMiB: 512, errorRatePct: 0.1 },
  worker: { rps: 0, p95Ms: 0, usualP95Ms: 0, cpuPct: 38, memoryMiB: 240, memoryLimitMiB: 512, errorRatePct: 0 },
  postgres: { rps: 0, p95Ms: 4, usualP95Ms: 3, cpuPct: 27, memoryMiB: 1229, memoryLimitMiB: 2048, errorRatePct: 0 },
  redis: { rps: 0, p95Ms: 1, usualP95Ms: 1, cpuPct: 9, memoryMiB: 96, memoryLimitMiB: 256, errorRatePct: 0 },
};

/** Design figures for a known Atlas node, otherwise a stable figure seeded from the node. */
export function exampleRuntime(environmentId: string, node: Pick<NodeRef, "id" | "name">): ExampleRuntime {
  const known = DESIGN_RUNTIME[nameKey(node.name)];
  if (known) return known;
  const r = seeded("runtime", environmentId, node.id);
  const p95Ms = r.int(60, 420);
  return {
    rps: r.int(20, 900),
    p95Ms,
    usualP95Ms: round(p95Ms * r.float(0.6, 0.95, 2)),
    cpuPct: r.int(8, 64),
    memoryMiB: r.int(90, 400),
    memoryLimitMiB: 512,
    errorRatePct: r.float(0, 0.8, 1),
  };
}

/** Is this node the design's slow one? (Atlas api) — drives "Slow", incidents and alerts examples. */
export const isDesignHotspot = (node: Pick<NodeRef, "name">): boolean => nameKey(node.name) === "api";
