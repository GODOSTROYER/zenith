/**
 * Which revision a teardown compiles. Only stored records choose it, never the request: the deployed revision, or, when
 * nothing is deployed, the revision of the latest deployment that ran there. One that failed may have left resources.
 */
import { StepFailedError } from "./errors";
import type { ProductContext, ProductRevision } from "./ports";
import type { Runtime } from "./runtime";

export const NOTHING_RAN = "No deployment has run in this environment, so there is nothing recorded to tear down. If you no longer need it, delete the environment.";

export async function teardownRevision(rt: Runtime, workspaceId: string, environment: ProductContext["environment"]): Promise<ProductRevision> {
  const attempted = environment.deployedRevisionId ? undefined : await rt.d.ops.latestAttemptedRevision(workspaceId, environment.id);
  const revisionId = environment.deployedRevisionId ?? attempted;
  if (!revisionId) throw new StepFailedError(NOTHING_RAN);
  const revision = await rt.d.product.loadRevision({ workspaceId, environmentId: environment.id, revisionId });
  if (!revision) throw new StepFailedError(`The ${attempted ? "last attempted" : "deployed"} revision could not be loaded; refusing teardown.`);
  return revision;
}
