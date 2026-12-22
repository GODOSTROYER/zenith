import type { Deployment } from "@/lib/domain/types";

export type ReleaseHistoryScope = {
  workspaceId: string;
  projectId: string;
  environmentId: string;
  revisionId: string;
};

export type ReleaseHistoryReply = {
  scope: Omit<ReleaseHistoryScope, "revisionId"> & { revisionId: string | null };
  deployments: Deployment[];
};

/** One recorded successful attempt for this pointer, not a claim about public traffic. */
export function recordedReleaseRow(
  expected: ReleaseHistoryScope | undefined,
  reply?: ReleaseHistoryReply,
): Deployment | undefined {
  const scope = reply?.scope;
  if (!expected || !scope || scope.workspaceId !== expected.workspaceId || scope.projectId !== expected.projectId ||
    scope.environmentId !== expected.environmentId || scope.revisionId !== expected.revisionId) return undefined;
  const row = reply.deployments?.[0];
  return row?.status === "succeeded" && row.environmentId === expected.environmentId &&
    row.projectId === expected.projectId && row.revisionId === expected.revisionId ? row : undefined;
}
