"use client";
/**
 * The sheets over Team & access are URL state (PLAN §4.4 pattern):
 * `?invite=1` (31 Invite teammates), `?member=<id>` (32 Manage access) and
 * `?pending=<inviteId>` (32 for a pending invitation). Opening pushes, so Back
 * closes; Esc / ✕ / Cancel / Done replace the URL with the page alone.
 */
import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export type TeamSheet =
  | { kind: "invite" }
  | { kind: "member"; id: string }
  | { kind: "pending"; id: string };

export const TEAM_PATH = "/workspace/team";
const SHEET_PARAMS = ["invite", "member", "pending"] as const;

/** Which sheet a query string asks for. A member id wins over a pending id, which wins over invite. */
export function readTeamSheet(params: Pick<URLSearchParams, "get">): TeamSheet | null {
  const member = params.get("member");
  if (member) return { kind: "member", id: member };
  const pending = params.get("pending");
  if (pending) return { kind: "pending", id: pending };
  const invite = params.get("invite");
  if (invite && invite !== "0") return { kind: "invite" };
  return null;
}

/** The URL for `sheet` (or none), keeping unrelated params such as `?workspace=`. */
export function teamHref(sheet: TeamSheet | null, current: string = "", path: string = TEAM_PATH): string {
  const params = new URLSearchParams(current);
  for (const key of SHEET_PARAMS) params.delete(key);
  if (sheet?.kind === "invite") params.set("invite", "1");
  else if (sheet?.kind === "member") params.set("member", sheet.id);
  else if (sheet?.kind === "pending") params.set("pending", sheet.id);
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export function useTeamSheet(): {
  sheet: TeamSheet | null;
  project: string;
  setProject: (project: string) => void;
  open: (sheet: TeamSheet) => void;
  close: () => void;
} {
  const router = useRouter();
  const pathname = usePathname() ?? TEAM_PATH;
  const params = useSearchParams();
  const query = params?.toString() ?? "";
  const sheet = useMemo(() => readTeamSheet(new URLSearchParams(query)), [query]);
  const open = useCallback(
    (next: TeamSheet) => router.push(teamHref(next, query, pathname), { scroll: false }),
    [router, query, pathname]
  );
  const close = useCallback(() => router.replace(teamHref(null, query, pathname), { scroll: false }), [router, query, pathname]);
  const setProject = useCallback((project: string) => {
    const next = new URLSearchParams(query);
    if (project) next.set("project", project);
    else next.delete("project");
    const search = next.toString();
    router.replace(search ? pathname + "?" + search : pathname, { scroll: false });
  }, [router, query, pathname]);
  return { sheet, project: params?.get("project") ?? "", setProject, open, close };
}
