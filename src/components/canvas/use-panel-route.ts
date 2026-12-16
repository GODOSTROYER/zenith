"use client";
/**
 * The canvas panel route (PLAN §4.4). The URL is the single source of truth:
 * `/p/<slug>?env=<id>&panel=<name>&service=<id>&tab=…`. This hook is the only
 * reader and writer of those keys — a panel never touches `location` itself.
 *
 *   panel   which registered panel is open (unknown names are ignored)
 *   params  every other query key except `env`
 *   env     always preserved, never part of `params`
 */
import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export type PanelName =
  | "service"
  | "connection"
  | "add-service"
  | "service-setup"
  | "review"
  | "domains"
  | "health-checks"
  | "environment-create"
  | "environment-compare"
  | "incident"
  | "recovery"
  | "backups"
  | "simulate"
  | "gimbal";

export const PANEL_NAMES: readonly PanelName[] = [
  "service",
  "connection",
  "add-service",
  "service-setup",
  "review",
  "domains",
  "health-checks",
  "environment-create",
  "environment-compare",
  "incident",
  "recovery",
  "backups",
  "simulate",
  "gimbal",
];

export function isPanelName(value: string | null | undefined): value is PanelName {
  return typeof value === "string" && (PANEL_NAMES as readonly string[]).includes(value);
}

export type PanelParams = Record<string, string | undefined>;

export interface PanelRoute {
  panel: PanelName | null;
  /** every other query key except `env` */
  params: Readonly<Record<string, string>>;
  /** open a panel (history push); replaces every other panel param */
  open(panel: PanelName, params?: PanelParams): void;
  /** change params of the open panel (history replace); undefined/"" removes a key */
  set(params: PanelParams): void;
  close(): void;
  hrefFor(panel: PanelName, params?: PanelParams): string;
}

/* ------------------------------ pure helpers ------------------------------ */

/** What the URL says: the panel (if it is a known one) and the other keys. */
export function readPanelRoute(search: URLSearchParams | string): {
  panel: PanelName | null;
  params: Readonly<Record<string, string>>;
} {
  const q = typeof search === "string" ? new URLSearchParams(search) : search;
  const raw = q.get("panel");
  const params: Record<string, string> = {};
  for (const [key, value] of q.entries()) {
    if (key === "env" || key === "panel") continue;
    params[key] = value;
  }
  return { panel: isPanelName(raw) ? raw : null, params };
}

/** `?env=…&panel=…&k=v` — env first, then panel, then params; empty values dropped. */
export function panelSearch(env: string | null | undefined, panel: PanelName | null, params?: PanelParams): string {
  const q = new URLSearchParams();
  if (env) q.set("env", env);
  if (panel) q.set("panel", panel);
  for (const [key, value] of Object.entries(params ?? {})) {
    if (key === "env" || key === "panel" || value === undefined || value === "") continue;
    q.set(key, value);
  }
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** Merge a `set()` patch into the current params. */
export function mergePanelParams(current: Readonly<Record<string, string>>, patch: PanelParams): PanelParams {
  const next: PanelParams = { ...current };
  for (const [key, value] of Object.entries(patch)) next[key] = value;
  return next;
}

/* ---------------------------------- hook ---------------------------------- */

export function usePanelRoute(): PanelRoute {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const searchKey = search?.toString() ?? "";

  const { panel, params } = useMemo(() => readPanelRoute(searchKey), [searchKey]);

  // `env` is read at call time from the live URL as well as the render-time
  // snapshot: ProjectProvider writes it with history.replaceState, which the
  // router may not have reported yet.
  const env = useCallback(() => {
    if (typeof window !== "undefined") {
      const live = new URLSearchParams(window.location.search).get("env");
      if (live) return live;
    }
    return new URLSearchParams(searchKey).get("env");
  }, [searchKey]);

  const hrefFor = useCallback(
    (name: PanelName, next?: PanelParams) => `${pathname}${panelSearch(env(), name, next)}`,
    [pathname, env]
  );

  const open = useCallback(
    (name: PanelName, next?: PanelParams) => router.push(hrefFor(name, next), { scroll: false }),
    [router, hrefFor]
  );

  const set = useCallback(
    (patch: PanelParams) => {
      if (!panel) return;
      router.replace(`${pathname}${panelSearch(env(), panel, mergePanelParams(params, patch))}`, { scroll: false });
    },
    [router, pathname, env, panel, params]
  );

  const close = useCallback(
    () => router.push(`${pathname}${panelSearch(env(), null)}`, { scroll: false }),
    [router, pathname, env]
  );

  return useMemo(() => ({ panel, params, open, set, close, hrefFor }), [panel, params, open, set, close, hrefFor]);
}
