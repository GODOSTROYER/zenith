/**
 * 38 Restore a revision — the pure parts: which releases can be restored to an
 * environment, which one is selected, how capacity changes between the live
 * revision and the target, and what the real `deploy.rollback` plan says about
 * cost and data.
 *
 * Nothing here invents a fact. A release is restorable only when it reached
 * the environment successfully: `Revision.deployedTo` (appended by the engine
 * on success) or a succeeded deployment of that revision in that environment
 * (the seed's history predates `deployedTo`). Cost comes from the plan, never
 * from a client-side guess.
 */

/** The revision list row as `GET /api/projects/:id/revisions` sends it (it carries `deployedTo`). */
export interface ReleaseRow {
  id: string;
  number: number;
  message: string;
  author: { name: string };
  createdAt: string;
  /** environments this revision deployed to successfully, as recorded */
  deployedTo?: string[];
}

export interface RestorableQuery {
  environmentId: string;
  /** `Environment.deployedRevisionId` — never offered as a restore target */
  liveRevisionId: string | undefined;
  /** revision ids of the environment's succeeded deployments */
  succeededRevisionIds?: Iterable<string>;
}

/** Earlier successful releases of one environment, newest first, without the live one. */
export function restorableReleases<R extends ReleaseRow>(rows: readonly R[], query: RestorableQuery): R[] {
  const succeeded = new Set(query.succeededRevisionIds ?? []);
  const seen = new Set<string>();
  return rows
    .filter((r) => {
      if (seen.has(r.id)) return false;
      seen.add(r.id);
      if (r.id === query.liveRevisionId) return false;
      return Boolean(r.deployedTo?.includes(query.environmentId)) || succeeded.has(r.id);
    })
    .sort((a, b) => b.number - a.number);
}

export interface RestoreSelection<R> {
  target: R | undefined;
  /** `?to=` named a revision that is not restorable here (unknown, live, or never succeeded) */
  requestedUnavailable: boolean;
}

/** The `?to=` revision when it is restorable, else the newest earlier release. */
export function pickRestoreTarget<R extends { id: string }>(
  releases: readonly R[],
  requestedId: string | null | undefined
): RestoreSelection<R> {
  const requested = requestedId ? releases.find((r) => r.id === requestedId) : undefined;
  return {
    target: requested ?? releases[0],
    requestedUnavailable: Boolean(requestedId) && !requested,
  };
}

/* ------------------------------- capacity -------------------------------- */

interface ServiceLike {
  id: string;
  name: string;
  replicas?: number;
}

export interface CapacityRow {
  serviceId: string;
  /** "Api capacity" — the service name, sentence case */
  label: string;
  /** instances in the live revision; null when the service is not in it */
  from: number | null;
  /** instances in the target revision; null when the target drops the service */
  to: number | null;
  changed: boolean;
}

const sentence = (name: string) => (name ? name.charAt(0).toUpperCase() + name.slice(1) : name);

/**
 * One row per service in either revision: live instances → target instances.
 * Services the live revision runs come first in its order, then the ones only
 * the target has. Changed rows are flagged so the view can lead with them.
 */
export function capacityRows(
  current: { services?: readonly ServiceLike[] } | undefined,
  target: { services?: readonly ServiceLike[] } | undefined
): CapacityRow[] {
  const from = current?.services ?? [];
  const to = target?.services ?? [];
  const toById = new Map(to.map((s) => [s.id, s]));
  const fromIds = new Set(from.map((s) => s.id));
  const replicas = (s: ServiceLike | undefined) => (s ? (s.replicas ?? 1) : null);
  const row = (id: string, name: string, a: number | null, b: number | null): CapacityRow => ({
    serviceId: id,
    label: `${sentence(name)} capacity`,
    from: a,
    to: b,
    changed: a !== b,
  });
  return [
    ...from.map((s) => row(s.id, s.name, replicas(s), replicas(toById.get(s.id)))),
    ...to.filter((s) => !fromIds.has(s.id)).map((s) => row(s.id, s.name, null, replicas(s))),
  ];
}

/** "3 → 3 instances", "2 → none", "none → 1 instance". */
export function capacityText(row: Pick<CapacityRow, "from" | "to">): string {
  const n = (v: number | null) => (v === null ? "none" : String(v));
  const unit = row.to === null ? "" : row.to === 1 ? " instance" : " instances";
  return `${n(row.from)} → ${n(row.to)}${unit}`;
}

/* ------------------------------- the plan -------------------------------- */

interface PlanLike {
  details: string[];
  warnings: string[];
  costDeltaUsd: number;
}

export interface MonthlyEstimate {
  /** est. monthly USD of what runs now (after − delta) */
  before: number;
  /** est. monthly USD after the restore, as the plan prices it */
  after: number;
  delta: number;
}

const PROJECTED = /Projected monthly cost after rollback:\s*([−-]?)\$([\d\s  ,]+(?:\.\d+)?)/;

/**
 * Before → after from the rollback plan: the plan states the projected monthly
 * cost in a detail line and the delta in `costDeltaUsd`. Null when the plan
 * does not state the projection (a refused plan, or a changed wording) — the
 * view then shows the delta alone rather than a guessed total.
 */
export function monthlyEstimate(plan: PlanLike | undefined): MonthlyEstimate | null {
  if (!plan) return null;
  for (const line of plan.details) {
    const m = PROJECTED.exec(line);
    if (!m) continue;
    const after = Number(m[2]!.replace(/[^\d.]/g, "")) * (m[1] ? -1 : 1);
    if (!Number.isFinite(after)) return null;
    const delta = Number.isFinite(plan.costDeltaUsd) ? plan.costDeltaUsd : 0;
    return { before: round2(after - delta), after, delta };
  }
  return null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** True when the estimate does not move (to the cent). */
export function estimateUnchanged(plan: Pick<PlanLike, "costDeltaUsd"> | undefined): boolean {
  return Boolean(plan) && Math.abs(plan!.costDeltaUsd) < 0.005;
}

/**
 * The plan's own sentence about data ("Rollback restores the system
 * definition, not data written since the last deploy."), and the rest of its
 * warnings. The view shows the data sentence under "Your data stays in place";
 * it never adds a claim the plan does not make (no "No migrations are required").
 */
export function planDataNotes(plan: Pick<PlanLike, "warnings"> | undefined): { data?: string; other: string[] } {
  const warnings = plan?.warnings ?? [];
  const data =
    warnings.find((w) => /^rollback restores\b/i.test(w)) ?? warnings.find((w) => /\bnot data\b/i.test(w));
  return { data, other: warnings.filter((w) => w !== data) };
}

/* -------------------------------- labels --------------------------------- */

/** "09:41" in the viewer's time zone. */
export function clockTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** "Today", "Yesterday", or "4 Dec" (with the year when it differs), in the viewer's time zone. */
export function dayLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}
