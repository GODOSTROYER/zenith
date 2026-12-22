import type { Environment, Project } from "@/lib/domain/types";
import type { SetupGithubRole } from "./setup-github";

/** The complete project/shell envelope required by the focused source importer. */
export interface GithubImportScope {
  project: Pick<Project, "id" | "slug" | "name" | "workspaceId">;
  environmentIds: string[];
  role: SetupGithubRole;
  authConfigured: boolean;
}

export function githubImportScope(project: Project, environments: readonly Pick<Environment, "id" | "projectId">[], role: SetupGithubRole, authConfigured: boolean): GithubImportScope {
  return {
    project: { id: project.id, slug: project.slug, name: project.name, workspaceId: project.workspaceId },
    environmentIds: environments.filter(e => e.projectId === project.id).map(e => e.id),
    role, authConfigured,
  };
}

export function importEnvironment(ids: readonly string[], requested: string | null, saved: string | null): string {
  if (requested && ids.includes(requested)) return requested;
  if (saved && ids.includes(saved)) return saved;
  return ids[0] ?? "";
}
