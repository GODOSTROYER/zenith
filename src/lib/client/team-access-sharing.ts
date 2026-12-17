"use client";
/**
 * Team & access client (S2): the one reader of `GET /api/workspace/sharing`
 * for the redesigned screens, and the existing sharing mutations
 * (invite, role change, removal, renew / revoke invite, ownership, leave).
 * Nothing new on the server — these are the routes `workspace-sharing.tsx`
 * already calls. Zenith never emails an invitation: `invite()` returns the
 * absolute link the person must be sent.
 */
import { api, useJson, type Loadable } from "@/lib/client/api";
import type { Invite, Member } from "@/lib/domain/types";
import type { WorkspaceRole } from "@/lib/domain/roles";
import type { SharingPayload, WorkspaceMemberActivity } from "@/lib/view/team-access-members";

export type { SharingPayload };

/** Sharing details for `workspaceId`; data from another workspace (a stale tab) is withheld. */
export function useWorkspaceSharing(workspaceId: string | undefined, refreshMs = 10_000): Loadable<SharingPayload> {
  const read = useJson<SharingPayload>(
    workspaceId ? "/api/workspace/sharing?workspaceId=" + encodeURIComponent(workspaceId) : null,
    refreshMs
  );
  const denied = read.error?.status === 401 || read.error?.status === 403;
  const data = !denied && read.data && read.data.workspace.id === workspaceId ? read.data : undefined;
  return { ...read, data };
}

/** The Team roster alone loads observed activity; other sharing readers stay cheap. */
export function useWorkspaceMemberActivity(workspaceId: string | undefined): Loadable<WorkspaceMemberActivity> {
  const read = useJson<WorkspaceMemberActivity>(
    workspaceId ? "/api/workspace/member-activity?workspaceId=" + encodeURIComponent(workspaceId) : null,
    60_000
  );
  return { ...read, data: !read.error && read.data?.workspaceId === workspaceId ? read.data : undefined };
}

/** An absolute URL for a path the API returned ("/invite?invite=…"). */
export function absoluteUrl(path: string): string {
  return new URL(path, window.location.origin).href;
}

/** The link an invited person opens to accept (same shape as `invitationUrl` on the server). */
export function inviteLink(inviteId: string): string {
  return absoluteUrl("/invite?invite=" + encodeURIComponent(inviteId));
}

export async function invite(
  workspaceId: string,
  email: string,
  role: WorkspaceRole
): Promise<{ invite: Invite; inviteUrl: string }> {
  const result = await api<{ invite: Invite; inviteUrl: string }>("/api/workspace/invites", {
    method: "POST",
    body: JSON.stringify({ email: email.trim().toLowerCase(), role, workspaceId }),
  });
  return { invite: result.invite, inviteUrl: absoluteUrl(result.inviteUrl) };
}

export async function changeRole(workspaceId: string, memberId: string, role: WorkspaceRole): Promise<{ member?: Member }> {
  return api("/api/workspace/members/" + encodeURIComponent(memberId) + "?workspaceId=" + encodeURIComponent(workspaceId), {
    method: "PATCH",
    body: JSON.stringify({ workspaceId, role }),
  });
}

export async function removeMember(workspaceId: string, memberId: string): Promise<unknown> {
  return api("/api/workspace/members/" + encodeURIComponent(memberId) + "?workspaceId=" + encodeURIComponent(workspaceId), {
    method: "DELETE",
  });
}

export async function renewInvite(workspaceId: string, inviteId: string): Promise<{ invite: Invite; inviteUrl: string }> {
  const result = await api<{ invite: Invite; inviteUrl: string }>(
    "/api/workspace/invites/" + encodeURIComponent(inviteId) + "/resend",
    { method: "POST", body: JSON.stringify({ workspaceId }) }
  );
  return { invite: result.invite, inviteUrl: absoluteUrl(result.inviteUrl) };
}

export async function revokeInvite(workspaceId: string, inviteId: string): Promise<unknown> {
  return api("/api/workspace/invites/" + encodeURIComponent(inviteId) + "?workspaceId=" + encodeURIComponent(workspaceId), {
    method: "DELETE",
  });
}

export async function transferOwnership(workspaceId: string, memberId: string): Promise<unknown> {
  return api("/api/workspace/ownership", { method: "POST", body: JSON.stringify({ workspaceId, memberId }) });
}

export async function leaveWorkspace(workspaceId: string): Promise<unknown> {
  return api("/api/workspace/leave", { method: "POST", body: JSON.stringify({ workspaceId }) });
}

/** Copy text; false when the browser refused (show the link in a field instead). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
