"use client";
/**
 * Production approvals client (S2, 43): the one reader of
 * `GET /api/workspace/approvals` (pending requests across the workspace) and of
 * the project payload the requester's view summarises. Approving is not here —
 * it stays `deploy.approve` on the deployment detail.
 */
import { useJson, type Loadable } from "@/lib/client/api";
import type { ProjectPayload } from "@/components/shell/project-context";
import type { WorkspaceApprovalsPayload } from "@/lib/view/team-access-approvals";

export type { WorkspaceApprovalsPayload };

/** Pending requests for `workspaceId`; an answer for another workspace (a stale tab) is withheld. */
export function useWorkspaceApprovals(workspaceId: string | undefined, refreshMs = 10_000): Loadable<WorkspaceApprovalsPayload> {
  const read = useJson<WorkspaceApprovalsPayload>(
    workspaceId ? "/api/workspace/approvals?workspaceId=" + encodeURIComponent(workspaceId) : null,
    refreshMs
  );
  const data = read.data && read.data.workspaceId === workspaceId ? read.data : undefined;
  return { ...read, data };
}

/** The project payload (working copy vs `envId`) for the "Request approval" summary. */
export function useRequestProject(projectSlug: string | undefined, envId: string | undefined): Loadable<ProjectPayload> {
  const query = envId ? "?env=" + encodeURIComponent(envId) : "";
  return useJson<ProjectPayload>(projectSlug ? "/api/projects/" + encodeURIComponent(projectSlug) + query : null, 0);
}
