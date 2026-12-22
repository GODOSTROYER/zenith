/** Historical identity only. Never claims an environment lease, writes evidence, or dispatches rollback. */
import { route, requireWorkspace, scopedDeployment, scopedEnvironment, notFound } from "@/lib/server/context";
import { readRollbackBaseline } from "@/lib/server/rollback-baseline";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = route<{ id: string }>({storedRecordReadOnly:true},async (_req, { id }) => {
  const deployment = scopedDeployment(id);
  if(deployment.executionProtocol==="explicit-v1")throw notFound("Deployment","Open the release in Deploys.");
  const env = scopedEnvironment(deployment.environmentId);
  if (env.projectId !== deployment.projectId)
    throw notFound("Deployment", "Open the project's Deploys tab to see deployments that exist.");
  return {
    deploymentId: deployment.id,
    revisionId: deployment.revisionId,
    baseline: await readRollbackBaseline(requireWorkspace().id, deployment, env),
  };
});
