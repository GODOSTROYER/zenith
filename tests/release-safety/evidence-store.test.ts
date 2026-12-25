/** Release evidence through the real control store (PGlite): what a verified release records is what a rollback reads. */
import { afterAll, beforeAll, expect, it } from "vitest";
import { openPlatformDb, type PlatformDbHandle } from "@/lib/controlplane/db";
import * as repos from "@/lib/controlplane/db/repos";
import { createPlatformReleaseStore } from "@/lib/controlplane/db/repos/release-pipelines";
import { proposeOperation } from "@/lib/controlplane/operations";
import { ReleaseSafetyService, recordedProofOf } from "@/lib/release-safety";
import { PROOF_STATEMENT, type EffectiveRelease } from "@/lib/release-safety/serving";
import { readProbeEvidence, readRollbackAdmission } from "@/lib/server/rollback-baseline";
import { newWorkspace, proposalFor, user } from "../controlplane/_support/harness";

let db: PlatformDbHandle;
beforeAll(async () => { db = await openPlatformDb({ kind: "pglite" }); }, 60_000);
afterAll(async () => { await db.close(); });

it("keeps the effective configuration, pinned secret versions and hostname proof, and projects only what the baseline needs", async () => {
  const ws = newWorkspace();
  const { operation } = await proposeOperation(db, { workspaceId: ws, principal: user(), proposal: proposalFor(ws, {}), status: "approved" });
  const digest = `sha256:${"a".repeat(64)}`;
  const web = "container_service/web";
  const effective: EffectiveRelease = {
    format: "zenith.effective-release.v1", provider: "aws", serviceAddress: web, imageDigest: digest, taskDefinitionArn: "arn:aws:ecs:us-east-1:123456789012:task-definition/web:1", configurationDigest: "c".repeat(64),
    containerName: "web", containerPorts: [3000], environmentKeys: ["LOG_LEVEL"], secrets: [{ env: "DATABASE_URL", secretArn: "arn:aws:secretsmanager:us-east-1:123456789012:secret:zenith/env/db-url-AbCdEf", versionId: "11111111-1111-4111-8111-111111111111" }],
    hosts: ["app.acme.io"], observedAt: "2026-01-01T00:00:00.000Z",
  };
  const svc = new ReleaseSafetyService({ store: createPlatformReleaseStore(db), minProvenance: "pinned_digest", verifiers: [{ name: "test", verify: async () => ({ verified: true, level: "pinned_digest" }) }] });
  let run = await svc.begin({ workspaceId: ws, environmentId: operation.environmentId ?? "env", operationId: operation.id, serviceAddress: web, provider: "aws", kind: "deploy", imageUri: `registry.test/web@${digest}`, imageDigest: digest, origin: "pinned", requestedBy: "u", revisionId: "rev-a" });
  run = await svc.markDeployed(run, { percent: 100, detail: "d" });
  run = await svc.markMigrated(run, { ran: false });
  run = await svc.markReady(run, "r");
  run = await svc.markCutOver(run, "c");
  await svc.recordReadback(run, { supported: true, observedDigest: digest, effective });
  const stored = await svc.get(ws, run.id);
  expect(stored.readback?.effective).toEqual(effective);

  const admission = (over = {}) => readRollbackAdmission(db, { workspaceId: ws, environmentId: run.environmentId, provider: "aws", revisionId: "rev-a", services: [web], ...over });
  expect(await admission()).toMatchObject({ ok: false, reason: expect.stringMatching(/^web cannot be rolled back: .*never proven/) });
  await repos.evidence.insert(db, {
    workspaceId: ws, operationId: operation.id, kind: "http_probe", digest: "e".repeat(64), simulated: false,
    summary: { scope: "revision-proven", statement: PROOF_STATEMENT, proofs: [{ service: web, host: "app.acme.io", releaseRunId: run.id, imageDigest: digest, result: "proven", proof: { verdict: "proven", servedDigest: digest, https: { address: "93.184.216.34", certificateSerial: "abc123" }, links: [] } }] },
  });
  expect(await admission()).toEqual({ ok: true });
  expect(await admission({ revisionId: "rev-z" })).toMatchObject({ ok: false, reason: expect.stringContaining("No release") });
  expect(await admission({ workspaceId: newWorkspace() })).toMatchObject({ ok: false });
  expect(await admission({ provider: "gcp", revisionId: "rev-z" })).toEqual({ ok: true });
  await repos.evidence.insert(db, { workspaceId: ws, operationId: operation.id, kind: "http_probe", digest: "f".repeat(64), simulated: false, summary: { scope: "no-https-route" } });
  const rows = await readProbeEvidence(db, ws, operation.id);
  expect(rows.map((r) => recordedProofOf(r.summary, stored)).sort()).toEqual(["not_proven", "proven"]);
  expect(JSON.stringify(rows)).not.toMatch(/93\.184|abc123/);
  expect(await readProbeEvidence(db, newWorkspace(), operation.id)).toEqual([]);
});
