/**
 * Money as the design shows it, built only on `cost/pricing.ts`'s exports
 * (`nodeMonthlyCostUsd`, `monthlyCostUsd`) and the server-priced `Changeset`.
 * Every figure is an estimate; the UI keeps the "est." wording (PLAN D2).
 */
import { nodeMonthlyCostUsd } from "@/lib/cost/pricing";
import type { Changeset, ServiceSize } from "@/lib/domain/types";
import { asV1, type ManifestGraph } from "./manifest-shape";

/**
 * USD / month for ONE replica of a web/worker service of `size` — the "$8
 * each" on the scaling tab. `pricing.ts` keeps the per-size table private, so
 * this prices a one-replica probe through its exported `nodeMonthlyCostUsd`:
 * the same number, one source of truth. Flat table only — environment
 * (catalog) pricing comes per node in `changeset.cost.perNodeMonthlyUsd`.
 */
export function perReplicaMonthlyUsd(size: ServiceSize): number {
  const probe = asV1({
    services: [{ id: "probe", name: "probe", kind: "web", source: { type: "image", image: "probe" }, size, replicas: 1, env: [], ownership: "managed" }],
    resources: [],
    routes: [],
    bindings: [],
  });
  return nodeMonthlyCostUsd(probe, "probe");
}

/**
 * One node's monthly estimate. Reads `changeset.cost.perNodeMonthlyUsd[id]`
 * (priced for the environment's provider/region) when present, else the flat
 * table through `nodeMonthlyCostUsd`. Works for services, resources and routes.
 */
export function serviceMonthlyUsd(
  manifest: ManifestGraph,
  nodeId: string,
  changeset?: Pick<Changeset, "cost">
): number {
  return changeset?.cost?.perNodeMonthlyUsd[nodeId] ?? nodeMonthlyCostUsd(asV1(manifest), nodeId);
}

export interface EstimateDelta {
  /** est. monthly cost of what is deployed now */
  currentUsd: number;
  /** est. monthly cost after the change */
  afterUsd: number;
  /** after − current */
  deltaUsd: number;
  /** nothing is billed (Sandbox / LocalStack) — `cost.simulated` */
  simulated: boolean;
  /** pricing provenance for the footnote (`cost.label`), when priced for an environment */
  basisLabel?: string;
}

/**
 * Current → after → change, from `Changeset.{projectedMonthlyUsd,
 * totalCostDeltaUsd}` and `cost.currentMonthlyUsd`. Without `cost` (a
 * changeset priced on the flat table) "current" is after − delta.
 */
export function estimateDelta(changeset: Pick<Changeset, "projectedMonthlyUsd" | "totalCostDeltaUsd" | "cost">): EstimateDelta {
  const afterUsd = changeset.projectedMonthlyUsd;
  const currentUsd = changeset.cost?.currentMonthlyUsd ?? round2(afterUsd - changeset.totalCostDeltaUsd);
  return {
    currentUsd,
    afterUsd,
    deltaUsd: round2(afterUsd - currentUsd),
    simulated: changeset.cost?.simulated ?? false,
    ...(changeset.cost?.label ? { basisLabel: changeset.cost.label } : {}),
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

const THIN = " ";
const MINUS = "−";

/**
 * The design's compact money: whole dollars when the value is whole ("$65"),
 * cents otherwise ("$7.50"); `perMonth` appends "/mo"; `sign` prefixes "+"
 * on positive deltas. Thin-space thousands and a typographic minus, as
 * `fmtUsd`. A non-finite value renders "—": an unknown cost never reads free.
 * The "est." label is the caller's (it depends on the sentence around it).
 */
export function money(usd: number, opts: { perMonth?: boolean; sign?: boolean } = {}): string {
  if (typeof usd !== "number" || !Number.isFinite(usd)) return "—";
  const abs = Math.abs(usd);
  const zero = abs < 0.005;
  const whole = Math.abs(abs - Math.round(abs)) < 0.005;
  const [int, frac] = abs.toFixed(2).split(".");
  const grouped = (whole ? String(Math.round(abs)) : int).replace(/\B(?=(\d{3})+(?!\d))/g, THIN);
  const prefix = zero ? "" : usd < 0 ? MINUS : opts.sign ? "+" : "";
  return `${prefix}$${grouped}${whole ? "" : `.${frac}`}${opts.perMonth ? "/mo" : ""}`;
}
