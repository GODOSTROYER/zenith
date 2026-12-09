/**
 * Alert semantics, as the web product defines them: an event has *fired*; it
 * stays open until it *resolves*; a person can *acknowledge* an open event,
 * which says "seen, someone has it" without closing it.
 */
import type { StatusTone } from "@/components/ui";
import type { AlertEvent, AlertRule, Risk } from "@/lib/types";

/** How many resolved events the phone lists; history lives on the web. */
export const RESOLVED_LIMIT = 20;

export const isOpen = (event: AlertEvent) => !event.resolvedAt;
export const isFiring = (event: AlertEvent) => isOpen(event) && !event.acknowledgedAt;

/** high err · medium warn · low neutral. Only a high-severity alert borrows the error tone. */
export const severityTone = (severity: Risk): StatusTone => (severity === "high" ? "err" : severity === "medium" ? "warn" : "neutral");

const RANK: Record<Risk, number> = { high: 0, medium: 1, low: 2 };
const newest = (a: string | undefined, b: string | undefined) => (b ?? "").localeCompare(a ?? "");

export interface AlertGroups {
  /** open and nobody has it yet — most severe first, then newest */
  firing: AlertEvent[];
  /** open, acknowledged */
  acknowledged: AlertEvent[];
  /** closed, newest first */
  resolved: AlertEvent[];
}

export function groupAlerts(events: AlertEvent[]): AlertGroups {
  return {
    firing: events.filter(isFiring).sort((a, b) => RANK[a.severity] - RANK[b.severity] || newest(a.firedAt, b.firedAt)),
    acknowledged: events.filter((e) => isOpen(e) && !!e.acknowledgedAt).sort((a, b) => newest(a.firedAt, b.firedAt)),
    resolved: events.filter((e) => !isOpen(e)).sort((a, b) => newest(a.resolvedAt, b.resolvedAt)),
  };
}

/** The tone an "N firing" count may carry: the worst severity nobody has acknowledged yet. */
export function firingTone(events: AlertEvent[]): StatusTone {
  const firing = events.filter(isFiring);
  if (firing.some((e) => e.severity === "high")) return "err";
  if (firing.some((e) => e.severity === "medium")) return "warn";
  return "neutral";
}

/** Environments with at least one enabled rule — what "rules are watching" counts. */
export const watchedEnvironments = (rules: AlertRule[]) => new Set(rules.filter((rule) => rule.enabled).map((rule) => rule.environmentId)).size;
