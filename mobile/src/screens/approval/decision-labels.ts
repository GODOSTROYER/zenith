import type { ActionCatalogEntry, Approval, Role } from "@/lib/types";

export type Decision = "approve" | "reject";

export const approvalKindTitle = (approval: Pick<Approval, "kind">) => (approval.kind === "navigator_step" ? "Navigator step" : "Deployment approval");

const RANK: Record<Role, number> = { viewer: 0, editor: 1, admin: 2 };

/**
 * The role a decision needs. A deployment approval takes it from the server's
 * action catalog when the catalog lists it; a Navigator step carries its own.
 * Editor is the floor. The server enforces the real answer either way.
 */
export function neededRole(approval: Pick<Approval, "kind">, catalog: ActionCatalogEntry[] | undefined, stepRole: Role | undefined): Role {
  const listed = approval.kind === "deployment" ? catalog?.find((entry) => entry.id === "deploy.approve")?.requiredRole : stepRole;
  return listed && RANK[listed] > RANK.editor ? listed : "editor";
}

/** Why this member cannot decide, or undefined when they can. `undefined` role = still loading, `null` = signed out. */
export function decisionGate(role: Role | null | undefined, needed: Role, roleFailed: boolean): string | undefined {
  if (roleFailed) return "Your role in this workspace did not load, so the decision is locked. Close this and pull down on Approvals to try again.";
  if (role === undefined) return "Loading your role in this workspace.";
  if (role === null) return "Sign in to this server to approve or reject.";
  if (RANK[role] >= RANK[needed]) return undefined;
  return `Deciding this needs the ${needed} role. You are ${role === "editor" ? "an editor" : `a ${role}`} in this workspace; an admin can raise your role on the web.`;
}

/** What the toast says once the server has recorded the decision. */
export function decidedToast(approval: Pick<Approval, "kind">, decision: Decision): { title: string; body?: string } {
  if (decision === "reject") return { title: "Rejected.", body: approval.kind === "deployment" ? "Nothing was applied." : "The Navigator will not run this step." };
  return { title: "Approved.", body: approval.kind === "deployment" ? "The deployment is starting." : "The Navigator is continuing its run." };
}
