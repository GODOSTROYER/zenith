/** `decideRollback`: either the exact recorded target, or one reason that names no secret. Pure. */
import { describe, expect, it } from "vitest";
import { decideRollback, matchesTarget, recordedProofOf, type RestoreFacts, type RollbackDecisionInput, type RollbackRefusal } from "@/lib/release-safety";
import type { ReleaseRun } from "@/lib/release-safety";
import type { EffectiveRelease } from "@/lib/release-safety/serving";

const DIGEST = `sha256:${"a".repeat(64)}`;
const SECRET = "arn:aws:secretsmanager:us-east-1:123456789012:secret:zenith/env_prod/db-url-AbCdEf";
const V1 = "11111111-1111-4111-8111-111111111111";
const V2 = "22222222-2222-4222-8222-222222222222";
const CONFIG = "c".repeat(64);
const scope = { workspaceId: "ws", environmentId: "env", serviceAddress: "container_service/web" };

const effective = (over: Partial<EffectiveRelease> = {}): EffectiveRelease => ({
  format: "zenith.effective-release.v1", provider: "aws", serviceAddress: scope.serviceAddress, imageDigest: DIGEST, taskDefinitionArn: "arn:aws:ecs:us-east-1:123456789012:task-definition/web:1",
  configurationDigest: CONFIG, containerName: "web", containerPorts: [3000], environmentKeys: ["LOG_LEVEL"], secrets: [{ env: "DATABASE_URL", secretArn: SECRET, versionId: V1 }], hosts: ["app.acme.io"], observedAt: "2026-01-01T00:00:00.000Z", ...over,
});
const run = (eff: EffectiveRelease | undefined = effective(), over: Partial<ReleaseRun> = {}): ReleaseRun => ({
  ...scope, id: "rel_a", operationId: "op-a", revisionId: "rev-a", requestedBy: "u", kind: "deploy", state: "readback_verified", imageUri: `123456789012.dkr.ecr.us-east-1.amazonaws.com/web@${DIGEST}`, imageDigest: DIGEST,
  provenance: { level: "attested" }, migration: { class: "none", status: "none", findings: [] }, rollout: { strategy: "rolling", steps: [100], bakeSec: 0, percent: 100 },
  readback: { status: "verified", observedDigest: DIGEST, at: "2026-01-01T00:00:00.000Z", ...(eff ? { effective: eff } : {}) }, version: 1, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", ...over,
});
const facts = (over: Partial<RestoreFacts> = {}): RestoreFacts => ({
  image: "present", definition: { state: "present", configurationDigest: CONFIG }, secrets: { [SECRET]: { state: "present", versions: [V1, V2] } },
  service: { state: "present", attachments: [{ containerName: "web", containerPort: 3000 }], pinsSecrets: true }, ...over,
});
const input = (over: Partial<RollbackDecisionInput> = {}): RollbackDecisionInput => ({ scope, revisionId: "rev-a", restore: run(), current: null, code: { allowed: true }, proof: "proven", facts: facts(), ...over });

describe("decideRollback", () => {
  it("returns the exact recorded target", () => {
    expect(decideRollback(input())).toEqual({
      ok: true,
      target: { format: "zenith.restore-target.v1", releaseRunId: "rel_a", revisionId: "rev-a", serviceAddress: scope.serviceAddress, imageUri: run().imageUri, imageDigest: DIGEST, taskDefinitionArn: effective().taskDefinitionArn, configurationDigest: CONFIG, containerName: "web", containerPorts: [3000], secrets: [{ env: "DATABASE_URL", secretArn: SECRET, versionId: V1 }], hosts: ["app.acme.io"] },
    });
  });

  it("refuses a scheduled job as such, whatever is recorded about it", () => {
    const job = "scheduled_job/nightly";
    for (const restore of [null, run(effective({ serviceAddress: job }), { serviceAddress: job })]) {
      expect(decideRollback(input({ scope: { workspaceId: "ws", environmentId: "env", serviceAddress: job }, restore }))).toMatchObject({ ok: false, code: "scheduled_job", reason: expect.stringMatching(/scheduled job/) });
    }
  });

  it.each<[string, RollbackRefusal, Partial<RollbackDecisionInput>]>([
    ["nothing recorded", "no_recorded_release", { restore: null }],
    ["a release of another environment", "no_recorded_release", { restore: run(undefined, { environmentId: "other" }) }],
    ["a release of another revision", "no_recorded_release", { restore: run(undefined, { revisionId: "rev-z" }) }],
    ["no verified readback", "release_not_verified", { restore: run(undefined, { state: "cut_over_unverified", readback: { status: "unreadable", at: "2026-01-01T00:00:00.000Z" } }) }],
    ["a mutable image reference", "release_not_verified", { restore: run(effective(), { imageUri: "repo/web:latest" }) }],
    ["no recorded configuration", "configuration_not_recorded", { restore: run(effective(), { readback: { status: "verified", observedDigest: DIGEST, at: "2026-01-01T00:00:00.000Z" } }) }],
    ["hostnames never recorded", "configuration_not_recorded", { restore: run(effective({ hosts: undefined })) }],
    ["hostname not proven", "hostname_not_proven", { proof: "not_proven" }],
    ["hostname proof not recorded", "hostname_not_proven", { proof: "not_recorded" }],
    ["a migration in between", "unsafe_migration", { code: { allowed: false } }],
    ["a secret version that was not established", "secret_version_not_recorded", { restore: run(effective({ secrets: [{ env: "DATABASE_URL", secretArn: SECRET, unpinned: "changed_since_start" }] })) }],
    ["a revoked secret version, while a newer one exists", "secret_version_unavailable", { facts: facts({ secrets: { [SECRET]: { state: "present", versions: [V2] } } }) }],
    ["a deleted secret", "secret_missing", { facts: facts({ secrets: { [SECRET]: { state: "missing" } } }) }],
    ["a secret scheduled for deletion", "secret_missing", { facts: facts({ secrets: { [SECRET]: { state: "pending_deletion" } } }) }],
    ["an unreadable secret", "state_unknown", { facts: facts({ secrets: { [SECRET]: { state: "unknown" } } }) }],
    ["a secret nobody read", "state_unknown", { facts: facts({ secrets: {} }) }],
    ["a missing image", "image_missing", { facts: facts({ image: "missing" }) }],
    ["an unreadable registry", "state_unknown", { facts: facts({ image: "unknown" }) }],
    ["a missing task definition", "configuration_missing", { facts: facts({ definition: { state: "missing" } }) }],
    ["an unreadable task definition", "state_unknown", { facts: facts({ definition: { state: "unknown" } }) }],
    ["a different configuration", "configuration_changed", { facts: facts({ definition: { state: "present", configurationDigest: "d".repeat(64) } }) }],
    ["a load balancer sending to another port", "incompatible_target", { facts: facts({ service: { state: "present", attachments: [{ containerName: "web", containerPort: 8080 }], pinsSecrets: true } }) }],
    ["a load balancer sending to another container", "incompatible_target", { facts: facts({ service: { state: "present", attachments: [{ containerName: "proxy", containerPort: 3000 }], pinsSecrets: true } }) }],
    ["no load balancer for a public service", "incompatible_target", { facts: facts({ service: { state: "present", attachments: [], pinsSecrets: true } }) }],
    ["a platform that cannot pin", "incompatible_target", { facts: facts({ service: { state: "present", attachments: [{ containerName: "web", containerPort: 3000 }], pinsSecrets: false } }) }],
    ["no service", "incompatible_target", { facts: facts({ service: { state: "missing" } }) }],
    ["an unreadable service", "state_unknown", { facts: facts({ service: { state: "unknown" } }) }],
    ["hostnames that changed", "hostname_changed", { current: run(effective({ hosts: ["new.acme.io"] }), { id: "rel_b" }) }],
  ])("refuses for %s", (_name, code, over) => {
    const decision = decideRollback(input(over));
    expect(decision).toMatchObject({ ok: false, code });
    expect(decision).not.toHaveProperty("target");
    // the reason is shown to people: no ARN, version id or digest
    expect(JSON.stringify(decision)).not.toMatch(/arn:|sha256|[0-9a-f]{8}-[0-9a-f]{4}/);
  });

  it("a worker without a hostname needs no hostname proof", () => {
    const restore = run(effective({ hosts: [] }));
    expect(decideRollback(input({ restore, proof: "not_recorded", facts: facts({ service: { state: "present", attachments: [], pinsSecrets: true } }) }))).toMatchObject({ ok: true });
  });
});

describe("recordedProofOf", () => {
  const entry = (over: object = {}) => ({ service: scope.serviceAddress, host: "app.acme.io", result: "proven", releaseRunId: "rel_a", imageDigest: DIGEST, proof: { verdict: "proven", servedDigest: DIGEST }, ...over });
  it("accepts only a proof of this run, digest and every hostname", () => {
    expect(recordedProofOf({ proofs: [entry()] }, run())).toBe("proven");
    expect(recordedProofOf(undefined, run())).toBe("not_recorded");
    expect(recordedProofOf({ scope: "https-reachability-only", hosts: [{ result: "passed" }] }, run())).toBe("not_recorded");
    for (const over of [{ releaseRunId: "rel_z" }, { result: "unknown" }, { host: "other.acme.io" }, { imageDigest: "sha256:0" }, { proof: { verdict: "unproven" } }, { proof: { verdict: "proven", servedDigest: "sha256:0" } }]) expect(recordedProofOf({ proofs: [entry(over)] }, run()), JSON.stringify(over)).toBe("not_proven");
    expect(recordedProofOf({ proofs: [entry()] }, run(effective({ hosts: ["app.acme.io", "www.acme.io"] })))).toBe("not_proven");
  });
});

describe("matchesTarget", () => {
  const target = { imageDigest: DIGEST, configurationDigest: CONFIG, secrets: [{ env: "DATABASE_URL", secretArn: SECRET, versionId: V1 }] };
  it("needs the same image, configuration and secret versions", () => {
    expect(matchesTarget(effective(), target)).toBe(true);
    expect(matchesTarget(undefined, target)).toBe(false);
    expect(matchesTarget(effective({ configurationDigest: "d".repeat(64) }), target)).toBe(false);
    expect(matchesTarget(effective({ secrets: [{ env: "DATABASE_URL", secretArn: SECRET, versionId: V2 }] }), target)).toBe(false);
    expect(matchesTarget(effective({ secrets: [] }), target)).toBe(false);
  });
});
