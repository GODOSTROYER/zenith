import { platformDb, platformDbConfigFromEnv } from "@/lib/controlplane/db";
import * as operations from "@/lib/controlplane/db/repos/operations";
import { createPlatformReleaseStore } from "@/lib/controlplane/db/repos/release-pipelines";
import { createPlatformSemanticsStore } from "@/lib/controlplane/db/repos/executable-semantics";
import type { EvidenceRecord, Sql } from "@/lib/controlplane/types";
import { inWorkspace, q, revisionManifestAsync } from "@/lib/db/store";
import type { Deployment, Environment } from "@/lib/domain/types";
import { ReleaseSafetyService, recordedProofOf, recordedRelease } from "@/lib/release-safety";
import { chooseRollbackBaseline, verifyRollbackBaseline, type RollbackBaseline } from "@/lib/release-safety/rollback-baseline";

/** Only which release each hostname was proven to serve; no response, address or certificate detail. */
export const readProbeEvidence = (db: Sql, workspaceId: string, operationId: string): Promise<EvidenceRecord[]> =>
  db.query<EvidenceRecord>(`select id, workspace_id as "workspaceId", operation_id as "operationId", kind, digest,
    jsonb_build_object('proofs', coalesce((select jsonb_agg(jsonb_build_object('service', p->'service', 'host', p->'host', 'releaseRunId', p->'releaseRunId',
      'imageDigest', p->'imageDigest', 'result', p->'result', 'proof', jsonb_build_object('verdict', p->'proof'->'verdict', 'servedDigest', p->'proof'->'servedDigest')))
      from jsonb_array_elements(case when jsonb_typeof(summary->'proofs') = 'array' then summary->'proofs' else '[]'::jsonb end) p), '[]'::jsonb)) as summary,
    simulated, created_at as "createdAt" from platform.evidence
    where workspace_id = $1 and operation_id = $2 and kind = 'http_probe' order by created_at desc limit 5`, [workspaceId, operationId]);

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
    const [reviewed, releases, applyEvidence, probeEvidence] = await Promise.all([
      createPlatformSemanticsStore(db).get(workspaceId, op.id, op.planDigest),
      createPlatformReleaseStore(db).listRuns(workspaceId, { operationId: op.id, limit: 2 }),
      // Only the fields needed for the binding. No raw plan, logs, connection settings, or secret references.
      db.query<EvidenceRecord>(`select id, workspace_id as "workspaceId", operation_id as "operationId", kind, digest,
        jsonb_build_object('planDigest', summary->'planDigest', 'configDigest', summary->'configDigest',
          'applied', summary->'applied', 'outputsDigest', summary->'outputsDigest', 'exitCode', summary->'exitCode') as summary,
        simulated, created_at as "createdAt" from platform.evidence
        where workspace_id = $1 and operation_id = $2 and kind = 'tofu_apply' and summary->>'planDigest' = $3 limit 2`,
      [workspaceId, op.id, op.planDigest]),
      readProbeEvidence(db, workspaceId, op.id),
    ]);
    if (applyEvidence.length !== 1) return { state: "held", reason: "configuration_unverified" };
    return verifyRollbackBaseline({ workspaceId, previous, revision: { ...revision, manifest }, operation: op, reviewed, releases, applyEvidence, probeEvidence });
  } catch {
    return unavailable;
  }
}

export type RollbackAdmission = { ok: true } | { ok: false; reason: string };

/**
 * The recorded half of the rollback decision, for refusing a rollback before an operation is proposed. It opens no
 * provider session, so a yes is not a promise: the worker still checks the image, configuration and secret versions
 * right before the first change. Providers without a recorded restore are not judged here.
 */
export async function readRollbackAdmission(db: Sql, input: { workspaceId: string; environmentId: string; provider: string; revisionId: string; services: readonly string[] }): Promise<RollbackAdmission> {
  if (input.provider !== "aws") return { ok: true };
  const { workspaceId, environmentId, revisionId } = input;
  const safety = new ReleaseSafetyService({ store: createPlatformReleaseStore(db), verifiers: [] });
  const jobsFirst = [...input.services].sort((a, b) => Number(b.startsWith("scheduled_job/")) - Number(a.startsWith("scheduled_job/")));
  for (const serviceAddress of jobsFirst) {
    const scope = { workspaceId, environmentId, serviceAddress };
    const restore = await safety.lastServedForRevision(workspaceId, environmentId, serviceAddress, revisionId);
    // The worker reads the newest probe of the operation; judge by the same one.
    const probe = restore ? (await readProbeEvidence(db, workspaceId, restore.operationId))[0] : undefined;
    const recorded = recordedRelease({
      scope, revisionId, restore,
      current: await safety.currentRelease(workspaceId, environmentId, serviceAddress),
      code: restore ? await safety.rollbackSafety({ ...scope, targetDigest: restore.imageDigest }) : { allowed: false },
      proof: restore ? recordedProofOf(probe?.summary, restore) : "not_recorded",
    });
    if (!recorded.ok) return { ok: false, reason: `${serviceAddress.replace(/^.*\//, "")} cannot be rolled back: ${recorded.reason}` };
  }
  return { ok: true };
}
