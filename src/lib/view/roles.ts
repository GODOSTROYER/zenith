/**
 * Roles in the design's words (PLAN D5): Owner / Admin / Developer / Viewer.
 *
 * Reads `Member.role` (`admin | editor | viewer`, the `WorkspaceRole` of
 * `domain/roles.ts`), whether the member is `Workspace.ownerId`, and an
 * environment's `policies.approvalRequired`. Per-person, per-environment
 * deploy grants do not exist: the deploy label is derived from role and
 * policy only — `deploy.apply` needs `editor`, `deploy.approve` needs `admin`.
 */
import type { WorkspaceRole } from "@/lib/domain/roles";
import type { Environment } from "@/lib/domain/types";

export type RoleLabel = "Owner" | "Admin" | "Developer" | "Viewer";
export type DeployAccessLabel = "Can deploy" | "Needs approval" | "View only" | "Can approve";

const ROLE_LABEL: Record<WorkspaceRole, RoleLabel> = { admin: "Admin", editor: "Developer", viewer: "Viewer" };

/** The display name of a role. The owner is an admin whose id is `Workspace.ownerId`. */
export function roleLabel(role: WorkspaceRole, isOwner = false): RoleLabel {
  return role === "admin" && isOwner ? "Owner" : ROLE_LABEL[role];
}

/** The roles a person can be given, lowest first, with their design labels (invite / manage sheets). */
export const ASSIGNABLE_ROLES: readonly { role: WorkspaceRole; label: RoleLabel }[] = [
  { role: "viewer", label: "Viewer" },
  { role: "editor", label: "Developer" },
  { role: "admin", label: "Admin" },
];

/**
 * What `role` may do in `environment`:
 * viewer → "View only"; on an environment that requires approval an admin
 * "Can approve" and an editor "Needs approval"; otherwise "Can deploy".
 */
export function canDeployLabel(
  role: WorkspaceRole,
  environment: { policies: Pick<Environment["policies"], "approvalRequired"> }
): DeployAccessLabel {
  if (role === "viewer") return "View only";
  if (environment.policies.approvalRequired) return role === "admin" ? "Can approve" : "Needs approval";
  return "Can deploy";
}
