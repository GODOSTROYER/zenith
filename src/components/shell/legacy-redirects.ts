/**
 * Where the old project routes the redesign replaced now send you (PLAN §3a,
 * D16). Pure, server-safe (no "use client"), so the route pages call it inside
 * `redirect()` and tests call it directly.
 *
 * Only routes whose replacement offers every capability redirect:
 *
 * - `/p/<slug>/navigator` → the `gimbal` canvas panel, which embeds the same
 *   `NavigatorScreen` (plan, approve, run, run history, autonomy).
 * - `/p/<slug>/activity`  → `/workspace/audit?project=<slug>`, the same trail
 *   with the same actor / result / date / search filters and a CSV export.
 *
 * `/observe`, `/revisions`, `/repository` and `/onboarding` still own controls
 * no new screen has, so they keep working (see the Wave 2 notes in PLAN §3a).
 */
import { projectAuditHref, projectPath } from "./destinations";

/** What Next hands a page as `searchParams`, resolved. */
export type RouteSearch = Record<string, string | string[] | undefined>;

function first(search: RouteSearch | undefined, key: string): string | undefined {
  const raw = search?.[key];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value?.trim() ? value.trim() : undefined;
}

/**
 * `/p/<slug>/navigator[?env=…&ask|goal=…]` → `/p/<slug>?env=…&panel=gimbal[&ask=…]`.
 * The environment comes first, as `buildProjectHref` writes it, so the panel
 * opens in the environment the old link named. A prefilled question (`ask`, or
 * the older `goal`) becomes the panel's `ask`, capped like the panel caps it.
 */
export function navigatorRedirect(slug: string, search?: RouteSearch): string {
  const query = new URLSearchParams();
  const env = first(search, "env");
  if (env) query.set("env", env);
  query.set("panel", "gimbal");
  const ask = first(search, "ask") ?? first(search, "goal");
  if (ask) query.set("ask", ask.slice(0, 500));
  for (const key of ["context", "service", "deployment", "alert"] as const) {
    const value = first(search, key);
    if (value) query.set(key, value);
  }
  return `${projectPath(slug)}?${query.toString()}`;
}

/**
 * `/p/<slug>/activity` → `/workspace/audit?project=<slug>`. The old page always
 * showed the whole project trail (it said "Environment filtering is not
 * available"), so `?env=` is not carried over: narrowing to one environment
 * would hide rows the old link showed.
 */
export function activityRedirect(slug: string): string {
  return projectAuditHref(slug);
}
