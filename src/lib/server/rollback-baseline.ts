import { platformDb, platformDbConfigFromEnv } from "@/lib/controlplane/db";
import * as operations from "@/lib/controlplane/db/repos/operations";
import { createPlatformReleaseStore } from "@/lib/controlplane/db/repos/release-pipelines";
import { createPlatformSemanticsStore } from "@/lib/controlplane/db/repos/executable-semantics";
import type { EvidenceRecord } from "@/lib/controlplane/types";
import { inWorkspace, q, revisionManifestAsync } from "@/lib/db/store";
import type { Deployment, Environment } from "@/lib/domain/types";
import { chooseRollbackBaseline, verifyRollbackBaseline, type RollbackBaseline } from "@/lib/release-safety/rollback-baseline";

/** This read reveals only immutable digests after product and control-plane authority agree on the scope. */
export async function readRollbackBaseline(
  workspaceId: string,
  current: Deployment,
  environment: Environment,
): Promise<RollbackBaseline> {
  if (!inWorkspace(workspaceId, current.projectId) || current.environmentId !== environment.id || current.projectId !== environment.projectId)
    return { state: "held", reason: "history_unavailable" };
  const conn = q.connection(environment.connectionId);
  if (conn?.workspaceId !== workspaceId || conn.provider !== "aws")
    return { state: "held", reason: "history_unavailable" };

  const selected = chooseRollbackBaseline(current, environment, q.deploymentsOf(environment.id));
  if ("reason" in selected) return { state: "held", reason: selected.reason };
  const previous = selected.previous;
  const unavailable = { state: "held", reason: "history_unavailable" } as const;
  try {
    // A read-only inspection must not start the default local platform store/migrations.
    if (platformDbConfigFromEnv().kind !== "postgres") return unavailable;
    const revision = q.revision(previous.revisionId);
    if (revision?.projectId !== current.projectId || !previous.operationId) return unavailable;
    const manifest = await revisionManifestAsync(revision.id);
    if (!manifest) return unavailable;
    const db = await platformDb();
    const op = await operations.get(db, workspaceId, previous.operationId);
    if (!op || op.projectId !== current.projectId || op.environmentId !== environment.id || !op.planDigest || op.status !== "succeeded")
      return { state: "held", reason: "operation_unverified" };
    const [reviewed, releases, applyEvidence] = await Promise.all([
      createPlatformSemanticsStore(db).get(workspaceId, op.id, op.planDigest),
      createPlatformReleaseStore(db).listRuns(workspaceId, { operationId: op.id, limit: 2 }),
      // Only the fields needed for the binding. No raw plan, logs, connection settings, or secret references.
      db.query<EvidenceRecord>(`select id, workspace_id as "workspaceId", operation_id as "operationId", kind, digest,
        jsonb_build_object('planDigest', summary->'planDigest', 'configDigest', summary->'configDigest',
          'applied', summary->'applied', 'outputsDigest', summary->'outputsDigest', 'exitCode', summary->'exitCode') as summary,
        simulated, created_at as "createdAt" from platform.evidence
        where workspace_id = $1 and operation_id = $2 and kind = 'tofu_apply' and summary->>'planDigest' = $3 limit 2`,
      [workspaceId, op.id, op.planDigest]),
    ]);
    if (applyEvidence.length !== 1) return { state: "held", reason: "configuration_unverified" };
    return verifyRollbackBaseline({ workspaceId, previous, revision: { ...revision, manifest }, operation: op, reviewed, releases, applyEvidence });
  } catch {
    return unavailable;
  }
}
