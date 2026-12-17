/**
 * Read-only explanation of current workspace roles for the selected environment.
 * This is a policy preview, not impersonation or authorization: readiness,
 * entitlements, step-up, and request-specific separation are enforced on execute.
 */
import { roleReaches, type WorkspaceRole } from "@/lib/domain/roles";
import type { Environment } from "@/lib/domain/types";
import { roleLabel } from "@/lib/view/roles";

export interface PreviewAction {
  actionId: string;
  label: string;
  outcome: "allowed" | "needs_approval" | "refused";
  reason: string;
}
export type PermissionCatalog = readonly { id: string; requiredRole?: WorkspaceRole }[];
type PolicyEnvironment = Pick<Environment, "class"> & { policies: Pick<Environment["policies"], "approvalRequired"> };
const ACTIONS = [
  { id: "deploy.apply", label: "Deploy the draft" },
  { id: "deploy.approve", label: "Approve a deployment" },
  { id: "system.updateService", label: "Edit a service in the draft" },
  { id: "system.setSecret", label: "Change a secret" },
  { id: "ops.scaleService", label: "Scale a service in the draft" },
] as const;

/** No missing catalog entry or unresolved policy is treated as a grant. */
export function previewWorkspacePermissions(
  role: WorkspaceRole,
  environment: PolicyEnvironment | undefined,
  catalog: PermissionCatalog
): PreviewAction[] {
  if (!environment || typeof environment.policies?.approvalRequired !== "boolean") return [];
  return ACTIONS.map(({ id: actionId, label }): PreviewAction => {
    const required = catalog.find((entry) => entry.id === actionId)?.requiredRole;
    if (!required) return {actionId, label, outcome:"refused", reason:"This action is not available in the workspace catalog."};
    if (!roleReaches(role, required)) return {actionId, label, outcome:"refused", reason:`Requires the ${roleLabel(required)} role.`};
    if (actionId === "deploy.apply" && environment.policies.approvalRequired)
      return {actionId, label, outcome:"needs_approval", reason:"This environment requires review, even when an admin requests deployment."};
    if (actionId === "deploy.approve") return {
      actionId, label, outcome:"allowed",
      reason: environment.class === "production"
        ? "Eligible by role. Production requester separation applies; Zenith audits its sole-admin exception."
        : "Eligible by role. The deployment must actually be waiting for approval.",
    };
    return {actionId, label, outcome:"allowed", reason:`Permitted by the ${roleLabel(role)} role. Action checks still apply.`};
  });
}

export function deploymentAccessFor(role: WorkspaceRole, environment: PolicyEnvironment | undefined, catalog: PermissionCatalog) {
  const preview = previewWorkspacePermissions(role, environment, catalog);
  return {
    deploy: preview.find((action) => action.actionId === "deploy.apply")?.outcome ?? "refused",
    approve: preview.find((action) => action.actionId === "deploy.approve")?.outcome === "allowed",
  };
}
