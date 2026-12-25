/**
 * A code rollback through the activities when the provider adapter can restore a recorded release: decided before the
 * first effect, restored as recorded, read back, and verified on the same hostname. The adapter is scripted here;
 * tests/release-safety/aws/restore.test.ts covers the AWS one.
 */
import { afterEach, describe, expect, it } from "vitest";
import { StepFailedError } from "@/lib/execution/errors";
import { ReleaseSafetyService, createMemoryReleaseStore, type RestoreFacts, type RestoreTarget } from "@/lib/release-safety";
import type { EffectiveRelease, HostProof, HostProofInput } from "@/lib/release-safety/serving";
import type { DriverContext } from "@/lib/drivers/types";
import type { ResourceNode } from "@/lib/resources/types";
import { ENV, OP, REVISION, WS } from "./fakes/fixtures";
import { createWorld, type World } from "./fakes/world";

const SVC = "container_service/web";
const HOST = "app.atlas.zenith.test";
const A = `sha256:${"a".repeat(64)}`;
const uri = `123456789012.dkr.ecr.us-east-1.amazonaws.com/web@${A}`;
const SECRET = "arn:aws:secretsmanager:us-east-1:123456789012:secret:zenith/env/db-AbCdEf";
const V1 = "11111111-1111-4111-8111-111111111111";
const V2 = "22222222-2222-4222-8222-222222222222";
const effective = (version = V1): EffectiveRelease => ({ format: "zenith.effective-release.v1", provider: "aws", serviceAddress: SVC, imageDigest: A, taskDefinitionArn: "arn:td:1", configurationDigest: "c".repeat(64), containerName: "web", containerPorts: [3000], environmentKeys: [], secrets: [{ env: "DATABASE_URL", secretArn: SECRET, versionId: version }], hosts: [HOST], observedAt: "2026-01-01T00:00:00.000Z" });

const worlds: World[] = [];
afterEach(() => { while (worlds.length) worlds.pop()!.dispose(); });

async function rollback(opts: { facts?: Partial<RestoreFacts>; proven?: boolean; recorded?: boolean; runsWith?: string } = {}) {
  const svc = new ReleaseSafetyService({ store: createMemoryReleaseStore(), minProvenance: "pinned_digest", verifiers: [{ name: "test", verify: async () => ({ verified: true, level: "pinned_digest" }) }] });
  let run = await svc.begin({ workspaceId: WS, environmentId: ENV, operationId: "op-old", revisionId: REVISION, serviceAddress: SVC, provider: "aws", nodeKind: "container_service", kind: "deploy", imageUri: uri, imageDigest: A, origin: "pinned", requestedBy: "user-1" });
  run = await svc.markDeployed(run, { percent: 100, detail: "d" });
  run = await svc.markMigrated(run, { ran: false });
  run = await svc.markReady(run, "r");
  run = await svc.markCutOver(run, "c");
  run = await svc.recordReadback(run, { supported: true, observedDigest: A, ...(opts.recorded === false ? {} : { effective: effective() }) });

  const w = createWorld({ releaseSafety: svc, op: { capability: "deployment.rollback" } });
  worlds.push(w);
  await w.evidence.append({ workspaceId: WS, operationId: "op-old", kind: "http_probe", digest: "e".repeat(64), simulated: false, summary: { proofs: [{ service: SVC, host: HOST, releaseRunId: run.id, imageDigest: A, result: opts.proven === false ? "unknown" : "proven", proof: { verdict: opts.proven === false ? "unproven" : "proven", servedDigest: A } }] } });
  const restored: RestoreTarget[] = [];
  const purposes: string[] = [];
  Object.assign(w.workloads, {
    restore: {
      supported: () => true,
      readFacts: async (): Promise<RestoreFacts> => {
        purposes.push(w.credentials.sessions.at(-1)!.purpose);
        return { image: "present", definition: { state: "present", configurationDigest: "c".repeat(64) }, secrets: { [SECRET]: { state: "present", versions: [V1, V2] } }, service: { state: "present", attachments: [{ containerName: "web", containerPort: 3000 }], pinsSecrets: true }, ...opts.facts };
      },
      restore: async (_ctx: DriverContext, _node: ResourceNode, target: RestoreTarget) => { restored.push(target); return {}; },
    },
    readServing: async () => ({ supported: true, steady: true, digest: A, effective: effective(opts.runsWith) }),
    proveServing: async (_ctx: DriverContext, i: HostProofInput): Promise<HostProof> => ({ host: i.host, path: i.path, urlPath: i.urlPath, verdict: "proven", links: [{ step: "https", verdict: "proven", code: "answered", detail: "" }], servedDigest: A, attempts: 1, checkedAt: "2026-01-01T00:00:00.000Z" }),
  });
  await w.activities.markOperation({ operationId: OP, status: "running" });
  const lease = await w.lease();
  w.broker.approval = { approved: true, rejected: false, approvalId: "isolated-review" };
  return { w, svc, run, lease, restored, purposes, deploy: () => w.activities.deployWorkloads({ operationId: OP, lease, images: [{ service: SVC, imageUri: uri, digest: A }] }) };
}

describe("a rollback to a recorded release", () => {
  it("restores the recorded target, reads it back and proves the same hostname", async () => {
    const r = await rollback();
    await r.deploy();
    expect(r.purposes).toEqual(["observe"]); // decided with read-only credentials
    expect(r.restored).toEqual([expect.objectContaining({ releaseRunId: r.run.id, imageDigest: A, secrets: [{ env: "DATABASE_URL", secretArn: SECRET, versionId: V1 }], hosts: [HOST] })]);
    expect(r.w.workloads.deployed).toHaveLength(0); // not the image alone
    await r.w.activities.runMigrations({ operationId: OP, lease: r.lease });
    expect((await r.svc.list(WS, { operationId: OP }))[0]).toMatchObject({ kind: "rollback", state: "readback_verified", restoresRunId: r.run.id, readback: { effective: { hosts: [HOST] } } });
    expect(await r.w.activities.verifyApplication({ operationId: OP })).toMatchObject({ status: "passed", url: `https://${HOST}/` });
  });

  it.each<[string, Parameters<typeof rollback>[0], RegExp]>([
    ["a revoked secret version", { facts: { secrets: { [SECRET]: { state: "present", versions: [V2] } } } }, /revoked or retired/],
    ["a missing image", { facts: { image: "missing" } }, /no longer has the image/],
    ["a release that never proved its hostname", { proven: false }, /never proven/],
    ["a release whose configuration was not recorded", { recorded: false }, /did not record the configuration/],
  ])("is refused for %s with nothing changed", async (_name, opts, message) => {
    const r = await rollback(opts);
    const error = await r.deploy().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StepFailedError);
    expect((error as Error).message).toMatch(message);
    expect(r.restored).toHaveLength(0);
    expect(r.w.workloads.deployed).toHaveLength(0);
    expect(await r.svc.list(WS, { operationId: OP })).toHaveLength(0);
  });

  it.each<[string, Parameters<typeof rollback>[0], RegExp]>([
    ["a revoked secret version", { facts: { secrets: { [SECRET]: { state: "present", versions: [V2] } } } }, /revoked or retired/],
    ["a release whose configuration was not recorded", { recorded: false }, /did not record the configuration/],
  ])("leaves the infrastructure untouched when refused for %s", async (_name, opts, message) => {
    const r = await rollback(opts);
    const { planDigest } = await r.w.activities.planInfrastructure({ operationId: OP, lease: r.lease });
    const [sessions, events] = [r.w.credentials.sessions.length, r.w.events.events.length];
    const error = await r.w.activities.applyInfrastructure({ operationId: OP, planDigest, lease: r.lease }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StepFailedError);
    expect((error as Error).message).toMatch(message);
    expect(r.w.tofu.applyCalls).toHaveLength(0);
    expect(r.w.evidence.ofKind("tofu_apply")).toHaveLength(0);
    expect(r.w.events.events.slice(events).filter((e) => e.type.startsWith("resource."))).toHaveLength(0);
    expect(r.w.credentials.sessions.slice(sessions).map((s) => s.purpose)).not.toContain("deploy");
  });

  it("applies the infrastructure only after the rollback is accepted, and decides again before the rollout", async () => {
    const r = await rollback();
    const { planDigest } = await r.w.activities.planInfrastructure({ operationId: OP, lease: r.lease });
    await r.w.activities.applyInfrastructure({ operationId: OP, planDigest, lease: r.lease });
    expect(r.w.tofu.applyCalls).toHaveLength(1);
    expect(r.purposes).toEqual(["observe"]);
    await r.deploy();
    expect(r.purposes).toEqual(["observe", "observe"]);
    expect(r.restored).toHaveLength(1);
  });

  it("is not verified when the tasks run with another secret version than the one restored", async () => {
    const r = await rollback({ runsWith: V2 });
    await r.deploy();
    await r.w.activities.runMigrations({ operationId: OP, lease: r.lease });
    expect((await r.svc.list(WS, { operationId: OP }))[0]).toMatchObject({ state: "cut_over_unverified", readback: { status: "unreadable" } });
    const verified = await r.w.activities.verifyApplication({ operationId: OP });
    expect(verified).toMatchObject({ status: "unknown" });
    expect(verified).not.toHaveProperty("url");
  });
});
