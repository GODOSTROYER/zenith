import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import { platformDbConfigFromEnv } from "@/lib/controlplane/db/open";
import { db, isPostgres } from "@/lib/db/store";
import type { Environment, Project } from "@/lib/domain/types";
import { RETAIN_CLOUD_RECORDS, type RecordRemovalReview } from "@/lib/domain/record-removal";
import { hostedMode } from "@/lib/hosted/config";
import { isServerless } from "@/lib/serverless";

/** These actions remove product records. They do not have a durable cascade that
 * fences provider work and verifies that every managed resource stopped billing. */
function localInstallation(): boolean {
  try {
    return !awsPrivateBetaEnabled() && !hostedMode() && !isServerless() &&
      !isPostgres() && platformDbConfigFromEnv().kind === "pglite" &&
      (!process.env.ZENITH_HOSTED_MODE?.trim() || process.env.ZENITH_HOSTED_MODE.trim() === "0");
  } catch {
    return false;
  }
}

/** Fast, read-only affordance. Neither a display label nor the caller's
 * provider/cleanup claims are evidence. Rebinding an environment to Sandbox
 * must not turn a previous cloud run into a simulator run. */
export function recordRemovalReview(project: Project, envs: Environment[]): RecordRemovalReview {
  const local = localInstallation();
  const store = db();
  const linked = new Map(store.connections.filter(c => c.workspaceId === project.workspaceId).map(c => [c.id, c]));
  const envIds = new Set(envs.map(e => e.id));
  const unsafe = new Set<string>();
  const hasHistory = new Set<string>();
  const liveRevision = new Map(envs.filter(e => e.deployedRevisionId).map(e => [e.id, e.deployedRevisionId]));
  const accountedFor = new Set<string>();
  let orphaned = false;
  for (const run of store.deployments) {
    if (!envIds.has(run.environmentId)) {
      if (run.projectId === project.id) orphaned = true;
      continue;
    }
    hasHistory.add(run.environmentId);
    if ((run.status === "succeeded" || run.status === "rolled_back") && liveRevision.get(run.environmentId) === run.revisionId) {
      accountedFor.add(run.environmentId);
    }
    if (run.projectId !== project.id || run.executor === "workflow" || run.operationId ||
        run.workflowStartedAt || run.guidedReviewHeld || run.outputs.some(o => o.simulated !== true)) {
      unsafe.add(run.environmentId);
    }
  }
  const environments = Object.fromEntries(envs.map(e => {
    const c = linked.get(e.connectionId);
    // LocalStack can leave real emulator objects despite being free: only its
    // empty draft is disposable. Sandbox itself is simulation-only.
    const simulator = c?.provider === "sandbox" ||
      (c?.provider === "localstack" && !hasHistory.has(e.id) && !e.deployedRevisionId);
    return [e.id, local && e.projectId === project.id && !!c && simulator && !c.revokedAt &&
      !c.platformConnectionId && (!e.target || e.target.provider === c.provider) &&
      (!e.managementMode || e.managementMode === "manual") && !unsafe.has(e.id) && !e.activeDeploymentId &&
      (!e.deployedRevisionId || accountedFor.has(e.id))];
  }));
  return { project: local && !orphaned && Object.values(environments).every(Boolean), environments };
}

/** Independently check the scoped ledger at action time. A missing product
 * projection or an idle (terminal) operation is not proof that nothing exists.
 * A simulator-only broker selection does not erase previously persisted evidence. */
export async function recordRemovalBlock(project: Project, envs: Environment[], environmentId?: string): Promise<string | undefined> {
  const review = recordRemovalReview(project, envs);
  if (!(environmentId === undefined ? review.project : review.environments[environmentId])) return RETAIN_CLOUD_RECORDS;
  try {
    const all = environmentId === undefined;
    const ids = environmentId === undefined ? envs.map(e => e.id) : [environmentId];
    const { isMemoryStoreEnabled, platformBroker } = await import("@/lib/capabilities/platform");
    if (isMemoryStoreEnabled()) {
      if (process.env.NODE_ENV === "production") return RETAIN_CLOUD_RECORDS;
      const { store } = (await platformBroker()).deps;
      const scopes = [...(all ? [{ projectId: project.id }] : []), ...ids.map(id => ({ environmentId: id }))];
      for (const scope of scopes) {
        if ((await store.listOperations(project.workspaceId, scope, { limit: 1 })).items.length) return RETAIN_CLOUD_RECORDS;
      }
    }
    const { platformDb, textArray } = await import("@/lib/controlplane/db");
    const ledger = await platformDb();
    if (ledger.kind !== "pglite") return RETAIN_CLOUD_RECORDS;
    const rows = await ledger.query<{ tracked: boolean }>(
      `select exists (
         select 1 from platform.operations where workspace_id=$1 and (($2::boolean and project_id=$3) or environment_id=any($4::text[]))
         union all
         select 1 from platform.resources where workspace_id=$1 and (($2::boolean and project_id=$3) or environment_id=any($4::text[]))
       ) as tracked`,
      [project.workspaceId, all, project.id, textArray(ids)]
    );
    return rows[0]?.tracked === false ? undefined : RETAIN_CLOUD_RECORDS;
  } catch {
    return RETAIN_CLOUD_RECORDS;
  }
}
