/**
 * 27 Alerts and health — pure selectors. No React, no store.
 *
 * What the incident card shows (a real open alert, or the calm "no open
 * alerts" card with a clearly labelled example chart), how a recent-alert row
 * reads ("09:51 · Ongoing", "Yesterday · Resolved"), the CPU bar width, the
 * threshold values and the chart's points and breach window.
 */
import type { AlertEvent } from "@/lib/domain/types";
import { formatMetric, utcClock } from "./project-views-model";

/* -------------------------------- incident -------------------------------- */

export type IncidentView =
  | {
      kind: "alert";
      alert: AlertEvent;
      /** "Started at 09:51 UTC" */
      started: string;
      /** "Acknowledged by Ana" when somebody has */
      acknowledged?: string;
    }
  | { kind: "clear" };

/**
 * The incident card follows the REAL alerts feed: the newest open alert when
 * there is one (`open` is newest first), otherwise the calm card. The example
 * chart never decides which one shows.
 */
export function selectIncident(open: readonly AlertEvent[]): IncidentView {
  const alert = open[0];
  if (!alert) return { kind: "clear" };
  const clock = utcClock(alert.firedAt);
  return {
    kind: "alert",
    alert,
    started: clock ? `Started at ${clock} UTC` : "Started recently",
    ...(alert.acknowledgedAt
      ? { acknowledged: `Acknowledged by ${alert.acknowledgedBy?.name ?? "someone"}` }
      : {}),
  };
}

/** "95% of requests finish within 1.8 s. The usual time is 96 ms." */
export function latencySentence(p95Ms: number, usualMs: number): string {
  return `95% of requests finish within ${formatMetric("latency_p95", p95Ms)}. The usual time is ${formatMetric("latency_p95", usualMs)}.`;
}

/** Where "View logs" starts: when the alert fired, else 15 minutes before `now`. */
export function logsSince(view: IncidentView, now: string): string {
  if (view.kind === "alert") return view.alert.firedAt;
  const t = Date.parse(now);
  return Number.isNaN(t) ? now : new Date(t - 15 * 60_000).toISOString();
}

/* ---------------------------------- chart --------------------------------- */

export interface ChartPoint {
  x: number;
  y: number;
}

/** Stub series points (ISO `t`) → chart points (epoch ms `x`). */
export function chartPoints(points: readonly { t: string; v: number }[]): ChartPoint[] {
  return points
    .map((p) => ({ x: Date.parse(p.t), y: p.v }))
    .filter((p) => !Number.isNaN(p.x));
}

/**
 * The shaded breach window: from the first point after which the series stays
 * above `limit` to the end. `undefined` when the latest point is within it.
 */
export function breachWindow(points: readonly ChartPoint[], limit: number | undefined): { from: number } | undefined {
  if (limit === undefined || points.length === 0) return undefined;
  let i = points.length - 1;
  if (points[i]!.y <= limit) return undefined;
  while (i > 0 && points[i - 1]!.y > limit) i--;
  // start the shading at the crossing point before it, as drawn
  return { from: points[Math.max(0, i - 1)]!.x };
}

/** "1 s limit" / "500 ms limit". */
export function limitLabel(limitMs: number): string {
  return `${formatMetric("latency_p95", limitMs)} limit`;
}

/* ------------------------------ recent alerts ----------------------------- */

const DAY_MS = 86_400_000;
const utcDay = (iso: string) => Math.floor(Date.parse(iso) / DAY_MS);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "09:51" today (UTC), "Yesterday", else "Dec 12". */
export function whenLabel(iso: string, now: string): string {
  const day = utcDay(iso);
  const today = utcDay(now);
  if (Number.isNaN(day) || Number.isNaN(today)) return "";
  if (day === today) return utcClock(iso);
  if (day === today - 1) return "Yesterday";
  const d = new Date(iso);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}

export interface AlertRowView {
  id: string;
  title: string;
  state: "ongoing" | "resolved";
  /** "09:51 · Ongoing" / "Yesterday · Resolved" */
  line: string;
  event: AlertEvent;
}

/** One row of "Recent alerts": an open alert by when it fired, a closed one by when it closed. */
export function alertRow(event: AlertEvent, now: string): AlertRowView {
  const resolved = Boolean(event.resolvedAt);
  const when = whenLabel(resolved ? event.resolvedAt! : event.firedAt, now);
  const word = resolved ? "Resolved" : "Ongoing";
  return {
    id: event.id,
    title: event.summary,
    state: resolved ? "resolved" : "ongoing",
    line: when ? `${when} · ${word}` : word,
    event,
  };
}

/** Open alerts first, then closed ones, each once. */
export function recentAlertRows(open: readonly AlertEvent[], recent: readonly AlertEvent[], now: string): AlertRowView[] {
  const seen = new Set<string>();
  const out: AlertRowView[] = [];
  for (const e of [...open, ...recent]) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    out.push(alertRow(e, now));
  }
  return out;
}

/* ------------------------------ service health ----------------------------- */

/** Width of a CPU bar, in percent of its track: 0–100, 0 for anything not a number. */
export function cpuBarWidth(pct: number | undefined): number {
  if (pct === undefined || !Number.isFinite(pct)) return 0;
  return Math.min(100, Math.max(0, pct));
}

/** The bar turns amber at or above the CPU threshold. */
export const cpuHot = (pct: number | undefined, threshold = 85): boolean => (pct ?? 0) >= threshold;

/* -------------------------------- thresholds ------------------------------- */

/** "1 second" · "1.5 seconds" · "500 ms" · "85%". */
export function thresholdValue(threshold: number, unit: "ms" | "%"): string {
  if (unit === "%") return `${threshold}%`;
  if (threshold < 1000) return `${threshold} ms`;
  const s = threshold / 1000;
  const n = Number.isInteger(s) ? String(s) : s.toFixed(1);
  return `${n} second${s === 1 ? "" : "s"}`;
}

/** "staging" → "Staging" for the breadcrumb. */
export const envTitle = (name: string): string => (name ? name[0]!.toUpperCase() + name.slice(1) : name);
