/** This release has one authorization scope: the whole workspace. */
export const WORKSPACE_ACCESS_SCOPE = "Access is workspace-wide. All workspace members can open every project.";
export const PROJECT_ACCESS_DEFERRED =
  "Project-only access and per-person deployment overrides aren't available. No changes were made.";
export const DEPLOY_ACCESS_POLICY = "Deployment access follows the workspace role and each environment's approval policy.";

/** Workspace mutations must not silently ignore a requested narrower scope. */
export function isWorkspaceMutationQuery(query: URLSearchParams): boolean {
  const workspaces = query.getAll("workspaceId");
  return [...query.keys()].every((key) => key === "workspaceId") && workspaces.length <= 1 && workspaces[0] !== "";
}
