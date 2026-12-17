/**
 * The Audit log's filters live in the URL (44): `/workspace/audit?project=atlas&result=error`.
 * Pure helpers to read them, write them back, and turn them into the
 * workspace audit route's query (`GET /api/workspace/audit`). No React here —
 * `useAuditFeed` (components/audit) wires them to the router.
 */
import { AUDIT_CATEGORIES, type AuditCategoryInfo } from "@/lib/view/team-access-audit";

export type AuditActorFilter = "user" | "navigator" | "system";
export type AuditResultFilter = "ok" | "error" | "denied";

export interface AuditFilters {
  /** free text (server-side `?q=`) */
  q: string;
  /** project id or slug */
  project: string;
  /** environment id */
  env: string;
  actor: AuditActorFilter | "";
  category: AuditCategoryInfo["key"] | "";
  result: AuditResultFilter | "";
  /** "YYYY-MM-DD", UTC */
  from: string;
  to: string;
}

export const EMPTY_AUDIT_FILTERS: AuditFilters = {
  q: "",
  project: "",
  env: "",
  actor: "",
  category: "",
  result: "",
  from: "",
  to: "",
};

const ACTORS: readonly AuditActorFilter[] = ["user", "navigator", "system"];
const RESULTS: readonly AuditResultFilter[] = ["ok", "error", "denied"];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The order filter params are written in, so URLs are stable. */
const KEYS: (keyof AuditFilters)[] = ["q", "project", "env", "actor", "category", "result", "from", "to"];

interface SearchLike {
  get(name: string): string | null;
}

/** Read filters from a query string; unknown values are dropped rather than sent on as errors. */
export function parseAuditFilters(sp: SearchLike): AuditFilters {
  const get = (k: string) => sp.get(k)?.trim() ?? "";
  const actor = get("actor");
  const result = get("result");
  const category = get("category");
  const from = get("from");
  const to = get("to");
  return {
    q: sp.get("q") ?? "",
    project: get("project"),
    env: get("env"),
    actor: (ACTORS as readonly string[]).includes(actor) ? (actor as AuditActorFilter) : "",
    category: AUDIT_CATEGORIES.some((c) => c.key === category) ? (category as AuditCategoryInfo["key"]) : "",
    result: (RESULTS as readonly string[]).includes(result) ? (result as AuditResultFilter) : "",
    from: DATE.test(from) ? from : "",
    to: DATE.test(to) ? to : "",
  };
}

/** The page's query string for these filters ("" when none), without the leading "?". */
export function auditFiltersToSearch(filters: AuditFilters): string {
  const sp = new URLSearchParams();
  for (const k of KEYS) {
    const v = k === "q" ? filters.q.trim() : filters[k];
    if (v) sp.set(k, v);
  }
  return sp.toString();
}

/** Filters other than the search text that are set — the count on the Filters button. */
export function activeAuditFilterCount(filters: AuditFilters): number {
  return (["project", "env", "actor", "category", "result", "from", "to"] as const).filter((k) => filters[k]).length;
}

export function hasAuditFilters(filters: AuditFilters): boolean {
  return Boolean(filters.q.trim()) || activeAuditFilterCount(filters) > 0;
}

/** The workspace audit route URL for these filters (+ paging). */
export function auditApiUrl(
  filters: AuditFilters,
  page: { cursor?: string; limit?: number } = {}
): string {
  const sp = new URLSearchParams();
  sp.set("limit", String(page.limit ?? 50));
  if (filters.project) sp.set("project", filters.project);
  if (filters.env) sp.set("env", filters.env);
  if (filters.actor) sp.set("actor", filters.actor);
  const prefix = AUDIT_CATEGORIES.find((c) => c.key === filters.category)?.prefix;
  if (prefix) sp.set("action", prefix);
  if (filters.result) sp.set("result", filters.result);
  if (filters.from) sp.set("from", filters.from);
  if (filters.to) sp.set("to", filters.to);
  if (filters.q.trim()) sp.set("q", filters.q.trim());
  if (page.cursor) sp.set("cursor", page.cursor);
  return `/api/workspace/audit?${sp.toString()}`;
}

/** One event, for the detail page. `at` (the event's timestamp, when known) narrows the server's scan to that instant. */
export function auditEventApiUrl(eventId: string, at?: string): string {
  const sp = new URLSearchParams({ id: eventId });
  if (at && !Number.isNaN(Date.parse(at))) {
    sp.set("from", at);
    sp.set("to", at);
  }
  return `/api/workspace/audit?${sp.toString()}`;
}

/** Detail link that keeps the list's filters (so "← Audit log" returns to the same view) and the event's time. */
export function auditEventHref(eventId: string, filters: AuditFilters, at?: string): string {
  const sp = new URLSearchParams(auditFiltersToSearch(filters));
  if (at) sp.set("at", at);
  const qs = sp.toString();
  return `/workspace/audit/${encodeURIComponent(eventId)}${qs ? `?${qs}` : ""}`;
}

/** The list URL for these filters. */
export function auditListHref(filters: AuditFilters): string {
  const qs = auditFiltersToSearch(filters);
  return `/workspace/audit${qs ? `?${qs}` : ""}`;
}
