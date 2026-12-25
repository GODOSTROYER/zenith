import { describe, expect, it } from "vitest";
import type { EvidenceRecord, OperationRecord, OperationProposal } from "@/lib/controlplane/types";
import { digest } from "@/lib/controlplane/digest";
import { emptyManifest, type Deployment, type Revision } from "@/lib/domain/types";
import { computeExecutableSemantics } from "@/lib/execution/semantics/digest";
import type { ApprovedSemanticsRecord } from "@/lib/execution/semantics/store";
import { chooseRollbackBaseline, verifyRollbackBaseline } from "@/lib/release-safety/rollback-baseline";
import type { ReadbackRecord, ReleaseRun } from "@/lib/release-safety/types";

const WS = "workspace", P = "project", E = "env", PREVIOUS = "prior", R1 = "r1", R2 = "r2", OP = "op-old";
const start = "2026-12-17T12:00:00.000Z";
const noted = "2026-12-17T12:01:00.000Z";
const end = "2026-12-17T12:02:00.000Z";
const actor = { id: "user", type: "user" as const, name: "User" };
const imageDigest = `sha256:${"e".repeat(64)}`;
const imageUri = `example.test/app@${imageDigest}`;
const planDigest = "a".repeat(64);
const configuration = "b".repeat(64);
const outputsDigest = "c".repeat(64);
const previous: Deployment = {
  id: PREVIOUS, projectId: P, environmentId: E, revisionId: R1, operationId: OP, executor: "workflow",
  status: "succeeded", createdAt: start, startedAt: start, endedAt: end, actor, steps: [], outputs: [], changeSummary: "Setup", estCostDeltaUsd: 0,
};
const current: Deployment = {
  ...previous, id: "current", revisionId: R2, previousRevisionId: R1, operationId: "op-current",
  createdAt: "2026-12-18T12:00:00.000Z", endedAt: "2026-12-18T12:02:00.000Z",
};
const env = { id: E, projectId: P, deployedRevisionId: R2 };

function evidenceForPrior() {
  const revision: Revision = {
    id: R1, projectId: P, number: 1, message: "", author: actor, createdAt: start,
    manifest: { ...emptyManifest(), services: [{
      id: "web-id", name: "web", kind: "web", ownership: "managed", source: { type: "image", image: "example.test/app:tag" },
      size: "small", replicas: 1, env: [],
    }] },
  };
  const proposal: OperationProposal = {
    scope: { workspaceId: WS, projectId: P, environmentId: E },
    capability: "deployment.deploy", input: { deploymentId: PREVIOUS, revisionId: R1 }, risk: "high", summary: "Apply", details: [],
  };
  const operation: OperationRecord = {
    id: OP, workspaceId: WS, projectId: P, environmentId: E, capability: "deployment.deploy", proposal,
    proposalDigest: digest(proposal), inputDigest: digest(proposal.input), planDigest, status: "succeeded",
    principal: { kind: "user", id: actor.id, name: actor.name }, approvalRequired: true,
    correlationId: OP, createdAt: start, updatedAt: end, startedAt: start, finishedAt: end, expiresAt: end,
  };
  const reviewed: ApprovedSemanticsRecord = {
    workspaceId: WS, operationId: OP, planDigest, createdAt: start,
    semantics: computeExecutableSemantics({
      revision: { id: R1, deployedRevisionId: null, manifestDigest: digest(revision.manifest) },
      recipe: { executableSourceDigest: null, sources: [] }, scripts: { release: null }, migrations: null,
      targets: { graphDigest: "1".repeat(64), provider: "aws", region: "us-east-1", environmentId: E, connectionId: "aws", connectionConfigDigest: "2".repeat(64) },
      configuration: { configDigest: configuration }, providerLocks: { lockDigest: "3".repeat(64), tofuVersion: null },
      backend: { kind: "s3", configDigest: "4".repeat(64) }, savedPlan: { planDigest }, provenance: { pipelines: [] },
      ownership: { transfers: [] }, runbook: null, decommission: { adoptions: [] },
    }),
  };
  const apply: EvidenceRecord = {
    id: "apply", kind: "tofu_apply", workspaceId: WS, operationId: OP, createdAt: noted, simulated: false,
    digest: digest({ planDigest, outputsDigest, applied: 1 }),
    summary: { planDigest, configDigest: configuration, outputsDigest, applied: { create: 1, update: 0, delete: 0, replace: 0 }, exitCode: 0 },
  };
  const release: ReleaseRun = {
    id: "release", workspaceId: WS, projectId: P, environmentId: E, operationId: OP, serviceAddress: "container_service/web",
    kind: "deploy", state: "readback_verified", revisionId: R1, requestedBy: actor.id, imageUri, imageDigest,
    provenance: { level: "pinned_digest" },
    migration: { class: "none", status: "none", findings: [] },
    rollout: { strategy: "rolling", steps: [100], percent: 100, bakeSec: 0 },
    readback: { status: "verified", observedDigest: imageDigest, at: noted, effective: {
      format: "zenith.effective-release.v1", provider: "aws", serviceAddress: "container_service/web", imageDigest,
      taskDefinitionArn: "arn:aws:ecs:us-east-1:123456789012:task-definition/web:1", configurationDigest: "9".repeat(64), containerName: "web", containerPorts: [3000], environmentKeys: [],
      secrets: [{ env: "DATABASE_URL", secretArn: "arn:aws:secretsmanager:us-east-1:123456789012:secret:db-AbCdEf", versionId: "11111111-1111-4111-8111-111111111111" }],
      hosts: ["app.example.test"], observedAt: noted,
    } },
    version: 1, createdAt: start, updatedAt: end,
  };
  const proof: EvidenceRecord = {
    id: "probe", kind: "http_probe", workspaceId: WS, operationId: OP, createdAt: "2026-12-17T12:01:30.000Z", simulated: false, digest: "8".repeat(64),
    summary: { proofs: [{ service: "container_service/web", host: "app.example.test", releaseRunId: "release", imageDigest, result: "proven", proof: { verdict: "proven", servedDigest: imageDigest } }] },
  };
  return { workspaceId: WS, previous, revision, operation, reviewed, applyEvidence: [apply], releases: [release], probeEvidence: [proof] };
}

describe("previous successful workflow identity", () => {
  it("selects exactly the successful deployment of the recorded previous revision", () => {
    expect(chooseRollbackBaseline(current, env, [current, previous,
      { ...previous, id: "other", projectId: "outside-project" }])).toEqual({ previous });
  });
  it("does not infer a previous deployment from a failed or local run", () => {
    for (const candidate of [{ ...previous, status: "failed" as const }, { ...previous, executor: "engine" as const }])
      expect(chooseRollbackBaseline(current, env, [current, candidate])).toEqual({ reason: "previous_run_unknown" });
  });
  it("refuses ambiguous predecessor replays of a single saved revision", () => {
    expect(chooseRollbackBaseline(current, env, [previous, { ...previous, id: "duplicate" }]))
      .toEqual({ reason: "previous_run_ambiguous" });
  });
  it("does not use an earlier revision after another successful run has superseded it", () => {
    const drifted = { ...previous, id: "later-run", revisionId: "other", endedAt: "2026-12-17T13:00:00.000Z" };
    expect(chooseRollbackBaseline(current, env, [previous, drifted])).toEqual({ reason: "previous_run_ambiguous" });
  });
  it.each([undefined, "invalid", "2026-12-17T11:59:00.000Z"] as const)(
    "holds if a successful sibling's invalid end time (%s) hides its ordering",
    endedAt => {
      const sibling = { ...previous, id: "sibling", revisionId: "other", endedAt };
      expect(chooseRollbackBaseline(current, env, [previous, sibling])).toEqual({ reason: "history_unavailable" });
    },
  );
  it("holds when an environment is active or the current revision pointer moved", () => {
    expect(chooseRollbackBaseline(current, { ...env, activeDeploymentId: "active" }, [previous])).toEqual({ reason: "another_deployment" });
    expect(chooseRollbackBaseline(current, { ...env, deployedRevisionId: R1 }, [previous])).toEqual({ reason: "not_current" });
  });
  it("does not treat the old run as current after a same-revision redeployment", () => {
    const later = { ...current, id: "later", createdAt: current.endedAt! };
    expect(chooseRollbackBaseline(current, env, [previous, later])).toEqual({ reason: "newer_history" });
  });
  it("holds when timestamps overlap or a distinct previous revision is missing", () => {
    expect(chooseRollbackBaseline(current, env, [{ ...previous, endedAt: current.endedAt }])).toEqual({ reason: "previous_run_unknown" });
    expect(chooseRollbackBaseline({ ...current, previousRevisionId: R2 }, env, [previous])).toEqual({ reason: "no_previous_revision" });
  });
});

describe("durable rollback baseline evidence", () => {
  it("matches recorded revision + previous execution + applied configuration + image readback; no serving or rollback grant", () => {
    const input = evidenceForPrior();
    const result = verifyRollbackBaseline(input);
    expect(result).toEqual({ state: "recorded", revisionNumber: 1, imageDigest, appliedPlanConfigurationDigest: configuration, runtimeConfigurationDigest: "9".repeat(64), pinnedSecretVersions: 1, provenHosts: ["app.example.test"], provenAt: "2026-12-17T12:01:30.000Z", baselineDigest: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(JSON.stringify(result)).not.toMatch(/arn:|11111111-1111/); // no secret reference leaves this read
    expect(verifyRollbackBaseline(structuredClone(input))).toEqual(result);
    expect(Object.keys(result)).not.toContain("href");
    expect(Object.keys(result)).not.toContain("rollbackAllowed");
  });
  it.each(["workspace", "project", "environment", "deployment", "revision", "operation"] as const)(
    "does not accept the successful operation for a different %s", field => {
      const fixture = evidenceForPrior();
      if (field === "workspace") fixture.operation.workspaceId = "other";
      if (field === "project") fixture.operation.projectId = "other";
      if (field === "environment") fixture.operation.environmentId = "other";
      if (field === "operation") fixture.operation.id = "other";
      if (field === "deployment" || field === "revision") {
        const bound = fixture.operation.proposal.input as Record<string, string>;
        bound[field === "deployment" ? "deploymentId" : "revisionId"] = "other";
        fixture.operation.inputDigest = digest(bound);
        fixture.operation.proposalDigest = digest(fixture.operation.proposal);
      }
      expect(verifyRollbackBaseline(fixture)).toEqual({ state: "held", reason: "operation_unverified" });
    }
  );
  it("holds if the operation has not been confirmed successful", () => {
    const fixture = evidenceForPrior();
    fixture.operation.status = "failed";
    expect(verifyRollbackBaseline(fixture)).toMatchObject({ reason: "operation_unverified" });
  });
  it("holds if the manifest changed or no successful apply tied to the reviewed configuration exists", () => {
    const fixture = evidenceForPrior();
    expect(verifyRollbackBaseline({ ...fixture, applyEvidence: [] })).toMatchObject({ reason: "configuration_unverified" });
    const changed = structuredClone(fixture.revision);
    changed.manifest.services[0].replicas = 2;
    expect(verifyRollbackBaseline({ ...fixture, revision: changed })).toMatchObject({ reason: "configuration_unverified" });
    fixture.applyEvidence[0].summary.configDigest = "f".repeat(64);
    expect(verifyRollbackBaseline(fixture)).toMatchObject({ reason: "configuration_unverified" });
  });
  it("does not accept failed, simulated, corrupted or duplicate apply evidence", () => {
    const fixture = evidenceForPrior();
    const [receipt] = fixture.applyEvidence;
    for (const applyEvidence of [
      [{ ...receipt, summary: { ...receipt.summary, exitCode: 1 } }],
      [{ ...receipt, simulated: true }],
      [{ ...receipt, operationId: "other" }],
      [{ ...receipt, digest: "d".repeat(64) }],
      [receipt, { ...receipt, id: "duplicate" }],
      [{ ...receipt, createdAt: current.createdAt }],
    ]) expect(verifyRollbackBaseline({ ...fixture, applyEvidence })).toMatchObject({ reason: "configuration_unverified" });
  });
  it("only trusts the exact one-service readback: no mutable tag, other operation, partial readback or differing digest", () => {
    const fixture = evidenceForPrior();
    const [release] = fixture.releases;
    for (const releases of [
      [{ ...release, revisionId: R2 }],
      [{ ...release, operationId: "other" }],
      [{ ...release, serviceAddress: "container_service/wrong" }],
      [{ ...release, environmentId: "other" }],
      [{ ...release, imageUri: "example.test/app:changed" }],
      [{ ...release, state: "cut_over_unverified" as const }],
      [{ ...release, readback: { status: "verified" as const, observedDigest: `sha256:${"f".repeat(64)}`, at: noted } }],
      [{ ...release, readback: undefined }],
      [{ ...release, rollout: { ...release.rollout, percent: 5 } }],
      [release, { ...release, id: "duplicate" }],
    ]) expect(verifyRollbackBaseline({ ...fixture, releases })).toMatchObject({ reason: "image_unverified" });
  });
  it("does not combine a pre-apply serving-image observation with a later successful apply", () => {
    const fixture = evidenceForPrior();
    const [release] = fixture.releases;
    release.readback = { ...release.readback!, at: "2026-12-17T12:00:55.000Z" };
    expect(verifyRollbackBaseline(fixture)).toEqual({ state: "held", reason: "image_unverified" });
  });
  it("holds when the running configuration or a secret version was not recorded", () => {
    const fixture = evidenceForPrior();
    const [release] = fixture.releases;
    const { effective, ...bare } = release.readback!;
    const cases: [ReadbackRecord, string][] = [
      [bare, "runtime_configuration"],
      [{ ...bare, effective: { ...effective!, imageDigest: `sha256:${"f".repeat(64)}` } }, "runtime_configuration"],
      [{ ...bare, effective: { ...effective!, secrets: [{ ...effective!.secrets[0], versionId: undefined, unpinned: "changed_since_start" }] } }, "secret_versions"],
    ];
    for (const [readback, missing] of cases) expect(verifyRollbackBaseline({ ...fixture, releases: [{ ...release, readback }] })).toEqual({ state: "held", reason: "configuration_unverified", missing });
  });
  it("holds unless this release was proven to serve its hostname after it was read back", () => {
    const fixture = evidenceForPrior();
    const [probe] = fixture.probeEvidence;
    const [entry] = probe.summary.proofs as Record<string, unknown>[];
    for (const probeEvidence of [
      [],
      [{ ...probe, simulated: true }],
      [{ ...probe, operationId: "other" }],
      [{ ...probe, createdAt: start }],
      [{ ...probe, summary: { scope: "https-reachability-only", hosts: [{ result: "passed" }] } }],
      [{ ...probe, summary: { proofs: [{ ...entry, result: "unknown" }] } }],
      [{ ...probe, summary: { proofs: [{ ...entry, releaseRunId: "other" }] } }],
      // Newest first: a later check that did not prove it outweighs an earlier one that did.
      ...["contradicted", "unknown"].map((result) => [{ ...probe, id: "later", createdAt: "2026-12-17T12:01:45.000Z", summary: { proofs: [{ ...entry, result }] } }, probe]),
    ]) expect(verifyRollbackBaseline({ ...fixture, probeEvidence })).toEqual({ state: "held", reason: "image_unverified", missing: "hostname_proof" });
  });
  it("does not infer image completeness for a two-service manifest", () => {
    const fixture = evidenceForPrior();
    fixture.revision.manifest.services.push({ ...fixture.revision.manifest.services[0], id: "two" });
    expect(verifyRollbackBaseline(fixture)).toMatchObject({ reason: "unsupported_manifest" });
  });
});
