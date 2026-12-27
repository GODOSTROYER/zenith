/** The two things a person does before a GitHub draft may deploy, through the real records. GitHub itself is not involved. */
import type { Sql } from "@/lib/controlplane/types";
import type { AnyManifest } from "@/lib/domain/types";
import { acknowledgeImport, listImportReviews } from "@/lib/sources/github/import-review";

/** Confirm every open point of this draft, as its review page would. */
export async function confirmImports(db: Sql, project: { id: string; workspaceId: string; workingManifest: AnyManifest }, actorId = "admin"): Promise<void> {
  for (const service of (await listImportReviews(db, project)).services)
    await acknowledgeImport(db, { project, serviceId: service.serviceId, digest: service.acknowledgementDigest, actorId });
}

/** Connect a repository to a workspace, or take the connection away the way a GitHub change does. */
export const connectRepository = (db: Sql, workspaceId: string, owner = "acme", repo = "web") => db.query(
  `insert into platform.github_source_bindings (workspace_id, app_id, installation_id, repository_id, owner, repo, version, bound_by) values ($1,'42',7,99,$2,$3,1,'admin')`, [workspaceId, owner, repo]);
export const loseRepository = (db: Sql, workspaceId: string, lost = true) => db.query(
  `update platform.github_source_bindings set revoked_at = ${lost ? "clock_timestamp()" : "null"}, revoked_by = ${lost ? "'github'" : "null"}, revoked_reason = ${lost ? "'repositories_removed'" : "null"} where workspace_id = $1`, [workspaceId]);
