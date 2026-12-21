/**
 * Manual management mode: download the exact OpenTofu workspace Zenith would
 * apply for this environment, as `zenith-<project>-<env>.tar.gz` with a README.
 *
 *   GET /api/environments/:id/workspace → application/gzip attachment
 *
 * Exports the deployed revision when there is one, otherwise the working copy
 * (labelled in the README and `zenith-workspace.json`). Compiled through the
 * execution plane's own compiler (src/lib/manual-export); a refusal is a JSON
 * error with a fix, exactly like every other route.
 */
import { db, inWorkspace, q } from "@/lib/db/store";
import { buildManualArchive, ManualExportError, type ManualSource } from "@/lib/manual-export";
import { ApiError, notFound, requireWorkspace, route } from "@/lib/server/context";

export const dynamic = "force-dynamic";

export const GET = route<{ id: string }>(async (_req, { id }) => {
  const workspace = requireWorkspace();
  const env = q.environment(id);
  // Scoped by the owning project's workspace: an id alone is not a read grant.
  if (!env || !inWorkspace(workspace.id, env.projectId))
    throw notFound(`Environment "${id}"`, "Open the project's Settings tab and pick an environment.");

  const project = db().projects.find((p) => p.id === env.projectId);
  if (!project) throw notFound(`Project for environment "${env.name}"`, "Recreate the environment from a project.");

  const deployed = env.deployedRevisionId ? q.revision(env.deployedRevisionId) : undefined;
  const manifest = deployed ? q.revisionManifest(deployed.id) ?? deployed.manifest : project.workingManifest;
  const source: ManualSource = deployed
    ? { kind: "revision", revisionId: deployed.id, number: deployed.number }
    : { kind: "working" };
  const connection = env.connectionId ? q.connection(env.connectionId) : undefined;

  let archive;
  try {
    archive = buildManualArchive({
      workspace: { id: workspace.id, name: workspace.name, slug: workspace.slug },
      project: { id: project.id, name: project.name, slug: project.slug },
      environment: env,
      ...(connection ? { connection: { provider: connection.provider, region: connection.region } } : {}),
      manifest,
      source,
      generatedAt: new Date(),
    });
  } catch (err) {
    if (err instanceof ManualExportError) throw new ApiError(err.message, err.status, { fix: err.fix });
    throw err;
  }

  return new Response(new Uint8Array(archive.bytes), {
    status: 200,
    headers: {
      "content-type": "application/gzip",
      "content-disposition": `attachment; filename="${archive.filename}"`,
      "content-length": String(archive.bytes.length),
      "cache-control": "no-store",
      "x-zenith-config-digest": archive.configDigest,
    },
  });
});
