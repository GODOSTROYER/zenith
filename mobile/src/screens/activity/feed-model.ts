/**
 * The audit feed as pure functions: who-filter, day grouping, and where one
 * event leads. Free of React so each can be read (and tested) on its own.
 */
import type { Href } from "expo-router";

import { dayLabel } from "@/lib/format";
import { routes } from "@/lib/routes";
import type { AuditEvent } from "@/lib/types";

export type ActivityFilter = "all" | "people" | "navigator" | "system" | "failed";

export const FILTER_LABEL: Record<ActivityFilter, string> = {
  all: "All",
  people: "People",
  navigator: "Navigator",
  system: "System",
  failed: "Failed",
};

/** "Failed" is anything that did not work: an error, or a denial. */
export const didFail = (event: AuditEvent) => event.result !== "ok";

export function matchesFilter(event: AuditEvent, filter: ActivityFilter): boolean {
  switch (filter) {
    case "people":
      return event.actor.type === "user";
    case "navigator":
      return event.actor.type === "navigator";
    case "system":
      return event.actor.type === "system";
    case "failed":
      return didFail(event);
    default:
      return true;
  }
}

export type FeedItem =
  | { kind: "day"; key: string; label: string; count: number }
  | { kind: "event"; key: string; event: AuditEvent; first: boolean; last: boolean };

/** Newest first, cut into days. `first`/`last` tell a row where the day's rail starts and ends. */
export function buildFeed(events: AuditEvent[], now = new Date()): FeedItem[] {
  const sorted = [...events].sort((a, b) => b.ts.localeCompare(a.ts));
  const days: { label: string; events: AuditEvent[] }[] = [];
  for (const event of sorted) {
    const label = dayLabel(event.ts, now);
    const day = days.at(-1);
    if (day && day.label === label) day.events.push(event);
    else days.push({ label, events: [event] });
  }
  return days.flatMap((day) => [
    { kind: "day" as const, key: `day:${day.label}`, label: day.label, count: day.events.length },
    ...day.events.map((event, index) => ({
      kind: "event" as const,
      key: event.id,
      event,
      first: index === 0,
      last: index === day.events.length - 1,
    })),
  ]);
}

export interface TargetContext {
  /** the event's project is one this caller can open (it is in the bootstrap) */
  projectKnown: boolean;
  /** the event's environment still exists */
  environmentKnown: boolean;
  /** set when the feed is already inside this project */
  scopedProjectId?: string;
}

/**
 * Where one event leads — decided per event, never guessed. An event about a
 * project that is gone (or not loaded yet) is a plain row. Inside a project's
 * own feed, "open the project" would lead nowhere new, so only events with a
 * more specific destination are tappable.
 */
export function eventTarget(event: AuditEvent, context: TargetContext): Href | null {
  const area = event.actionId.split(".")[0];
  if (area === "alerts") return routes.alerts();
  if (area === "connection") return routes.connections();

  const projectId = event.projectId;
  if (!projectId || !context.projectKnown) return null;
  const environmentId = context.environmentKnown ? event.environmentId : undefined;

  if (area === "deploy") return routes.deploys(projectId, environmentId);
  if (area === "system") return routes.system(projectId, environmentId);
  if (area === "security") return routes.security(projectId);
  if (area === "ops") return routes.observe(projectId, environmentId);
  return context.scopedProjectId === projectId ? null : routes.project(projectId);
}
