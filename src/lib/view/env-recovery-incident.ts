/**
 * 28 Incident details — what the panel shows for an `alert=` param.
 *
 * A real `AlertEvent` (GET /api/projects/:id/alerts/events) wins for the
 * record itself: summary, fired/resolved times, severity, simulated flag. An
 * alert event names no node and has no plain impact sentence, so those come
 * from the `incidents.get` stub (labelled as example). With no matching event
 * — the normal case in the seed — the whole record is the stub's.
 * Pure: no React, no store.
 */
import type { AlertEvent, Environment } from "@/lib/domain/types";
import type { ManifestGraph } from "./manifest-shape";
import { findRecoveryNode, type RecoveryNode } from "./env-recovery-options";

/** The part of an `incidents.get` record this view reads (structural, so the view layer stays free of stubs). */
export interface IncidentRecord {
  title: string;
  impact: string;
  status: "ongoing" | "resolved";
  since: string;
  resolvedAt?: string;
  serviceId?: string;
  simulated: boolean;
}

export interface IncidentView {
  /** `alert`: the record is a real alert event; `example`: it is the stub's */
  source: "alert" | "example";
  id: string;
  title: string;
  /** ISO time the incident started */
  since: string;
  status: "ongoing" | "resolved";
  resolvedAt?: string;
  severity?: AlertEvent["severity"];
  /** the alert's own technical detail (real events only) */
  detail?: string;
  /** plain impact sentence; always example data today */
  impact?: string;
  /** the alert condition read generated or estimated data */
  simulated: boolean;
}

/** The alert event whose id is `alertId`, if the feed has one. */
export function findAlertEvent(events: readonly AlertEvent[] | undefined, alertId: string | undefined): AlertEvent | undefined {
  if (!alertId || !events) return undefined;
  return events.find((e) => e.id === alertId);
}

/** Real event first; the stub fills only what an event cannot say. */
export function incidentView(alertId: string, event: AlertEvent | undefined, stub: IncidentRecord | undefined): IncidentView | undefined {
  if (event)
    return {
      source: "alert",
      id: event.id,
      title: event.summary,
      since: event.firedAt,
      status: event.resolvedAt ? "resolved" : "ongoing",
      ...(event.resolvedAt ? { resolvedAt: event.resolvedAt } : {}),
      severity: event.severity,
      detail: event.detail,
      ...(stub?.impact ? { impact: stub.impact } : {}),
      simulated: event.simulated,
    };
  if (!stub) return undefined;
  return {
    source: "example",
    id: alertId,
    title: stub.title,
    since: stub.since,
    status: stub.status,
    ...(stub.resolvedAt ? { resolvedAt: stub.resolvedAt } : {}),
    impact: stub.impact,
    simulated: stub.simulated,
  };
}

/**
 * The node the incident concerns: the `service=` param when it names a
 * manifest node, else the node the stub names. Unknown ids resolve to nothing.
 */
export function incidentNode(
  manifest: ManifestGraph,
  serviceParam: string | undefined,
  stubServiceId?: string
): RecoveryNode | undefined {
  return findRecoveryNode(manifest, serviceParam) ?? findRecoveryNode(manifest, stubServiceId);
}

/** "09:51" — UTC wall clock of an ISO time; "" when unparseable. */
export function utcClock(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** "Production" from "production" — environment names as the design writes them. */
export function envTitle(env: Pick<Environment, "name"> | undefined): string {
  const name = env?.name ?? "";
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : "";
}

/** "Since 09:51 UTC · Atlas / Production" */
export function incidentSinceLine(since: string, projectName: string, env: Pick<Environment, "name"> | undefined): string {
  const clock = utcClock(since);
  const where = [projectName, envTitle(env)].filter(Boolean).join(" / ");
  return [clock ? `Since ${clock} UTC` : "", where].filter(Boolean).join(" · ");
}

/** `/p/<slug>/logs?service=<id>&env=<env>` (and `metrics`) — the observe pages keep the environment. */
export function observeHref(slug: string, page: "logs" | "metrics", serviceId: string | undefined, envId: string | undefined): string {
  const q = new URLSearchParams();
  if (serviceId) q.set("service", serviceId);
  if (envId) q.set("env", envId);
  const s = q.toString();
  return `/p/${encodeURIComponent(slug)}/${page}${s ? `?${s}` : ""}`;
}

/** `/p/<slug>/overview/alerts?env=<env>` */
export function allAlertsHref(slug: string, envId: string | undefined): string {
  return `/p/${encodeURIComponent(slug)}/overview/alerts${envId ? `?env=${encodeURIComponent(envId)}` : ""}`;
}

/** Index of the first point above `limit`, or -1. The breach window starts there. */
export function breachStart(points: readonly { v: number }[], limit: number | undefined): number {
  if (limit === undefined) return -1;
  return points.findIndex((p) => p.v > limit);
}

/** "1.8 s" / "420 ms" for a latency in ms. */
export function formatLatency(ms: number): string {
  if (!Number.isFinite(ms)) return "—";
  if (ms >= 1000) {
    const s = ms / 1000;
    return `${s >= 10 ? Math.round(s) : Math.round(s * 10) / 10} s`;
  }
  return `${Math.round(ms)} ms`;
}
