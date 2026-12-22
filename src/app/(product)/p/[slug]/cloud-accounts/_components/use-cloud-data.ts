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
import { usePathname, useSearchParams } from "next/navigation";
import { useJson } from "@/lib/client/api";
import { useShell, useShellOptional } from "@/components/shell/shell-context";
import { useProjectDataOptional } from "@/components/shell/project-context";
import { useProjectHref } from "@/components/shell/use-project-href";
import type { AwsPickerView } from "@/lib/view/aws-ownership";
import type { PlatformViewLike, ProviderLike } from "@/lib/view/setup-connections";

import { carryCloudReturn, cloudReturn } from "@/lib/view/cloud-return";

export type CloudScope = "project" | "workspace";

export function useCloudData(awsPicker = false) {
  const { boot, loading, error, refresh } = useShell();
  const project = useProjectDataOptional();
  const wsId=boot?.workspace?.id;
  const platform = useJson<{ workspaceId?:string; connections: (PlatformViewLike & Partial<AwsPickerView>)[] }>(awsPicker
    ? wsId ? "/api/platform/v1/connections?view=aws-picker&workspace="+encodeURIComponent(wsId) : null : "/api/platform/v1/connections");
  // A late response from a previous workspace never supplies placement evidence.
  const pickerViews = awsPicker && wsId && platform.data?.workspaceId===wsId ? platform.data.connections as AwsPickerView[] : undefined;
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
    views: awsPicker ? undefined : platform.data?.connections, pickerViews,
    role: boot ? boot.role : undefined,
    principalId: boot?.auth?.configured===true ? boot.user?.id : undefined,
    workspace: boot?.workspace,
    project: project?.project,
    env: boot && project?.project.workspaceId === boot.workspace.id ? project.selectedEnv : undefined,
    refresh: refreshAll,
  };
}

/**
 * Links inside the cloud-accounts area of whichever scope this page is in:
 * `/p/<slug>/cloud-accounts/…?env=` on a project, `/workspace/cloud-accounts/…` otherwise.
 */
export function useCloudHref() {
  const params = useSearchParams();
  const boot = useShellOptional()?.boot;
  const project = useProjectDataOptional();
  const projectHref = useProjectHref();
  const pathname = usePathname() ?? "";
  const scope: CloudScope = pathname.startsWith("/p/") ? "project" : "workspace";
  const requested = params?.getAll("env") ?? [];
  const invalidRequestedEnv = scope === "project" && requested.length !== 0 && (requested.length !== 1 || !requested[0] || requested[0] !== project?.selectedEnv?.id || project?.selectedEnv?.projectId !== project?.project.id);
  const fromProject = scope === "project" && project?.project && boot && project.project.workspaceId === boot.workspace.id
    ? new URLSearchParams({ fromWorkspace: boot.workspace.id, fromProject: project.project.id, ...(requested.length===1 && !invalidRequestedEnv && project.selectedEnv?.id ? { fromEnv: project.selectedEnv.id } : {}) }) : undefined;
  const handoff = cloudReturn(scope === "project" ? fromProject : params, boot);
  const carry = useCallback((path: string) => carryCloudReturn(path, handoff), [handoff]);
  const href = useCallback(
    (sub = "") => {
      const seg = `cloud-accounts${sub ? `/${sub.replace(/^\/+/, "")}` : ""}`;
      return scope === "project" ? projectHref(seg) : carry(`/workspace/${seg}`);
    },
    [scope, projectHref, carry]
  );
  return { scope, href, carry, handoff, invalidRequestedEnv, explicitEnv:requested.length===1 && !invalidRequestedEnv };
}
