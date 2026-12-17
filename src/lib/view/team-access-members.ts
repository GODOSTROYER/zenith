/**
 * Team & access view model (S2: 30, 31, 32, 43, Share project).
 *
 * Pure functions from the real `GET /api/workspace/sharing` payload and the
 * bootstrap environments to what the redesigned screens show: one row per
 * member with the design's role word (Owner / Admin / Developer / Viewer, D5),
 * the derived "Production" word, whether the signed-in person may manage that
 * row, plus the live pending invitations and the header counts.
 *
 * Per-person environment access does not exist (D5): the Production word is
 * derived from the workspace role and the production environments'
 * `approvalRequired` policy with `canDeployLabel`.
 */
import type { WorkspaceRole } from "@/lib/domain/roles";
import type { Environment, EnvironmentClass, Invite, Member, Workspace } from "@/lib/domain/types";
import { canDeployLabel, roleLabel, type DeployAccessLabel, type RoleLabel } from "./roles";

/** Scoped observed actions, not a user's presence or last sign-in. */
export interface WorkspaceMemberActivity {
  workspaceId: string;
  latest: Record<string, string | null>;
  checkedAt: string;
  days: number;
  partial: boolean;
}

/** Exactly what `GET /api/workspace/sharing` returns (`sharingDetails`). */
export interface SharingPayload {
  workspace: Workspace;
  members: Member[];
  invites: Invite[];
  role: WorkspaceRole;
  isOwner: boolean;
  canManageMembers: boolean;
  canManageAdmins: boolean;
}

type EnvLike = Pick<Environment, "id" | "name" | "class" | "projectId"> & {
  policies: Pick<Environment["policies"], "approvalRequired">;
};

export interface MemberRow {
  member: Member;
  role: WorkspaceRole;
  roleLabel: RoleLabel;
  isOwner: boolean;
  /** the signed-in person */
  you: boolean;
  /** "Can approve" / "Needs approval" / "Can deploy" / "View only" for Production */
  production: DeployAccessLabel;
  /** the signed-in person may change this member's role or remove them */
  canManage: boolean;
}

export interface InviteRow {
  invite: Invite;
  roleLabel: RoleLabel;
  expired: boolean;
  /** the signed-in person may renew or revoke it (admins manage viewers and developers; the owner manages admins) */
  canManage: boolean;
}

/**
 * The policy that governs "Production" across the workspace: approval is
 * required when any production environment requires it. With no production
 * environment at all, nothing requires approval.
 */
export function productionPolicy(environments: readonly EnvLike[]): { policies: { approvalRequired: boolean } } {
  const production = environments.filter((env) => env.class === "production");
  return { policies: { approvalRequired: production.some((env) => env.policies.approvalRequired) } };
}

/** The Production word for one role (30 column, 43 roster). */
export function productionLabel(role: WorkspaceRole, environments: readonly EnvLike[]): DeployAccessLabel {
  return canDeployLabel(role, productionPolicy(environments));
}

/** Whether the viewer may change or remove `member` (mirrors the server rules in workspace-sharing.ts). */
export function canManageMember(data: Pick<SharingPayload, "workspace" | "canManageMembers" | "canManageAdmins">, member: Member): boolean {
  if (!data.canManageMembers) return false;
  if (member.id === data.workspace.ownerId) return false;
  return member.role !== "admin" || data.canManageAdmins;
}

/** Owner first, then admins, developers, viewers; by name within a role. */
const RANK: Record<WorkspaceRole, number> = { admin: 1, editor: 2, viewer: 3 };

export function memberRows(
  data: SharingPayload,
  opts: { viewerId?: string | null; environments: readonly EnvLike[] }
): MemberRow[] {
  return data.members
    .map((member): MemberRow => {
      const isOwner = member.id === data.workspace.ownerId;
      return {
        member,
        role: member.role,
        roleLabel: roleLabel(member.role, isOwner),
        isOwner,
        you: !!opts.viewerId && member.id === opts.viewerId,
        production: productionLabel(member.role, opts.environments),
        canManage: canManageMember(data, member),
      };
    })
    .sort(
      (a, b) =>
        Number(b.isOwner) - Number(a.isOwner) ||
        RANK[a.role] - RANK[b.role] ||
        a.member.name.localeCompare(b.member.name)
    );
}

/** Invitations not yet accepted or revoked, newest first. `now` is passed in so the result is pure. */
export function pendingInviteRows(data: SharingPayload, now: number): InviteRow[] {
  return data.invites
    .filter((invite) => !invite.acceptedAt && !invite.revokedAt)
    .map((invite) => ({
      invite,
      roleLabel: roleLabel(invite.role),
      expired: !!invite.expiresAt && Date.parse(invite.expiresAt) <= now,
      canManage: data.canManageMembers && (invite.role !== "admin" || data.canManageAdmins),
    }))
    .sort((a, b) => b.invite.createdAt.localeCompare(a.invite.createdAt));
}

/** Case-insensitive match over name and email ("Find a teammate"). */
export function matchesTeammate(query: string, person: { name?: string; email: string }): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return `${person.name ?? ""} ${person.email}`.toLowerCase().includes(q);
}

/** "4 members", "1 member" */
export function memberCount(n: number): string {
  return `${n} ${n === 1 ? "member" : "members"}`;
}

/** "1 pending" */
export function pendingCount(n: number): string {
  return `${n} pending`;
}

/** The role sentence under the Role control (31, 32, Share). Copy from the design where drawn. */
export const ROLE_DESCRIPTION: Record<WorkspaceRole, string> = {
  viewer: "Can view services, logs and metrics. Cannot deploy.",
  editor: "Can deploy to Preview and Staging. Production changes need approval.",
  admin: "Can deploy anywhere, approve production changes and manage viewers and developers.",
};

/**
 * The role sentence, made true for this workspace: a developer's production
 * changes need approval only when a production environment requires it.
 */
export function roleDescription(role: WorkspaceRole, environments: readonly EnvLike[]): string {
  if (role === "editor" && !productionPolicy(environments).policies.approvalRequired)
    return "Can deploy to every environment. Production doesn't require approval in this workspace.";
  return ROLE_DESCRIPTION[role];
}

/** Environment classes in the order the design lists them (31, 32): Preview, Staging, Production. */
export const ENV_CLASS_ORDER: readonly EnvironmentClass[] = ["sandbox", "staging", "production"];

/** The design calls the `sandbox` class "Preview". */
export const ENV_CLASS_LABEL: Record<EnvironmentClass, string> = {
  sandbox: "Preview",
  staging: "Staging",
  production: "Production",
};

/**
 * Deploy access per environment class for a role (31, 32 toggles — read-only,
 * derived): each class that exists in `environments` (all three when none
 * exist yet), with the derived word for the strictest environment of that class.
 */
export function envClassAccess(
  role: WorkspaceRole,
  environments: readonly EnvLike[]
): { envClass: EnvironmentClass; label: string; access: DeployAccessLabel; approvalRequired: boolean }[] {
  return ENV_CLASS_ORDER.map((envClass) => {
    const ofClass = environments.filter((env) => env.class === envClass);
    const approvalRequired = ofClass.some((env) => env.policies.approvalRequired);
    return {
      envClass,
      label: ENV_CLASS_LABEL[envClass],
      access: canDeployLabel(role, { policies: { approvalRequired } }),
      approvalRequired,
    };
  });
}
