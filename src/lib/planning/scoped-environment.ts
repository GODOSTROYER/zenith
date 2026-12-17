import { db, q } from "@/lib/db/store";
import { notFound, requireWorkspace } from "@/lib/server/context";

/** Stored projectId is an id, never a slug. Resolve the owner before touching any connection or provider. */
export function planningEnvironment(id: string) {
  const workspace = requireWorkspace();
  const environment = q.environment(id);
  const project = environment && db().projects.find(p => p.id === environment.projectId && p.workspaceId === workspace.id);
  if (!environment || !project)
    throw notFound("Environment", "Choose an environment from this project's switcher.");
  return { environment, project, workspace };
}
