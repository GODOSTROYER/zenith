"use client";
/**
 * What 34 and 46 read, from both the project route and the workspace route.
 *
 * - bootstrap (`useShell`): providers with availability, product connections
 *   with status and `lastCheckedAt`, the caller's role, the workspace.
 * - the platform list (`GET /api/platform/v1/connections`, viewer): account id
 *   and verification detail of keyless connections. Optional — a refusal or an
 *   empty list just means those fields are not shown.
 * - the selected environment, on the project route only.
 */
import { useCallback, useMemo } from "react";
import { usePathname } from "next/navigation";
import { useJson } from "@/lib/client/api";
import { useShell } from "@/components/shell/shell-context";
import { useProjectDataOptional } from "@/components/shell/project-context";
import { useProjectHref } from "@/components/shell/use-project-href";
import type { PlatformViewLike, ProviderLike } from "@/lib/view/setup-connections";

export type CloudScope = "project" | "workspace";

export function useCloudData() {
  const { boot, loading, error, refresh } = useShell();
  const project = useProjectDataOptional();
  const platform = useJson<{ connections: PlatformViewLike[] }>("/api/platform/v1/connections");
  const providers = useMemo(() => (boot?.providers ?? []) as ProviderLike[], [boot?.providers]);
  const connections = useMemo(() => boot?.connections ?? [], [boot?.connections]);
  const refreshProject = project?.refresh;
  const refreshPlatform = platform.refresh;
  const refreshAll = useCallback(() => {
    if (refreshProject) refreshProject();
    else refresh();
    refreshPlatform();
  }, [refreshProject, refresh, refreshPlatform]);
  return {
    ready: Boolean(boot),
    loading: loading && !boot,
    error: boot ? undefined : error,
    providers,
    connections,
    views: platform.data?.connections,
    role: boot ? boot.role : undefined,
    workspace: boot?.workspace,
    project: project?.project,
    env: project?.selectedEnv,
    refresh: refreshAll,
  };
}

/**
 * Links inside the cloud-accounts area of whichever scope this page is in:
 * `/p/<slug>/cloud-accounts/…?env=` on a project, `/workspace/cloud-accounts/…` otherwise.
 */
export function useCloudHref(): { scope: CloudScope; href: (sub?: string) => string } {
  const projectHref = useProjectHref();
  const pathname = usePathname() ?? "";
  const scope: CloudScope = pathname.startsWith("/p/") ? "project" : "workspace";
  const href = useCallback(
    (sub = "") => {
      const seg = `cloud-accounts${sub ? `/${sub.replace(/^\/+/, "")}` : ""}`;
      return scope === "project" ? projectHref(seg) : `/workspace/${seg}`;
    },
    [scope, projectHref]
  );
  return { scope, href };
}
