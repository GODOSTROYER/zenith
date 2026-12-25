/**
 * Release A, release B, back to A, against a modelled AWS account (mocked SDK clients) and a real local TLS server
 * for the hostname. The model's tasks read their secrets when they start, as ECS tasks do. Not evidence about AWS.
 */
import { DescribeImagesCommand } from "@aws-sdk/client-ecr";
import { DescribeTaskDefinitionCommand, RegisterTaskDefinitionCommand, UpdateServiceCommand } from "@aws-sdk/client-ecs";
import { DescribeSecretCommand } from "@aws-sdk/client-secrets-manager";
import { PutParameterCommand } from "@aws-sdk/client-ssm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createReleasePorts } from "@/lib/platform/release";
import { decideRollback, matchesTarget, type RestoreFacts, type RestoreTarget, type RollbackDecision, type ReleaseRun } from "@/lib/release-safety";
import type { EffectiveRelease, HostProof } from "@/lib/release-safety/serving";
import { A, B, FakeAwsRelease, HOST, SECRET, V1, V2, V3, WEB, denied, fastTiming, uri } from "./fake-aws";
import { LocalHttps, TestAuthority, opensslOk } from "./tls-server";

let aws: FakeAwsRelease;
let https: { ca: string; port: number } | undefined;
beforeEach(() => { aws = new FakeAwsRelease(); });
afterEach(() => aws.restore());

const ports = () => createReleasePorts({ aws: { timing: fastTiming(), ...(https ? { https: { ...https, isAllowedAddress: (a: string) => a === "127.0.0.1", resolve: async () => [{ address: "127.0.0.1", family: 4 as const }] } } : {}) } }).workloads;

/** What the pipeline records when a release is verified. */
async function record(digest: string): Promise<ReleaseRun> {
  const read = await ports().readServing!(aws.ctx(), aws.web) as { digest?: string; effective?: EffectiveRelease };
  expect(read.digest).toBe(digest);
  return {
    id: `rel_${digest.slice(7, 9)}`, workspaceId: "ws", environmentId: "env", operationId: `op-${digest.slice(7, 9)}`, requestedBy: "u", serviceAddress: WEB, kind: "deploy", state: "readback_verified", imageUri: uri(digest), imageDigest: digest,
    provenance: { level: "attested" }, migration: { class: "none", status: "none", findings: [] }, rollout: { strategy: "rolling", steps: [100], bakeSec: 0, percent: 100 },
    readback: { status: "verified", observedDigest: digest, effective: { ...read.effective!, hosts: [HOST] }, at: "2026-01-01T00:00:00.000Z" }, version: 1, createdAt: "", updatedAt: "",
  };
}
const facts = (run: ReleaseRun): Promise<RestoreFacts> => ports().restore.readFacts(aws.ctx(), aws.web, { imageUri: run.imageUri, release: run.readback!.effective! });
const decide = async (restore: ReleaseRun, current: ReleaseRun | null = null): Promise<RollbackDecision> =>
  decideRollback({ scope: { workspaceId: "ws", environmentId: "env", serviceAddress: WEB }, restore, current, code: { allowed: true }, proof: "proven", facts: await facts(restore) });
const allowed = (d: RollbackDecision): RestoreTarget => { if (!d.ok) throw new Error(d.reason); return d.target; };
const versions = () => aws.tasks.map((t) => t.secrets.DATABASE_URL);
const effects = () => aws.ecs.commandCalls(RegisterTaskDefinitionCommand).length + aws.ecs.commandCalls(UpdateServiceCommand).length + aws.ssm.commandCalls(PutParameterCommand).length;

describe.skipIf(!opensslOk)("A → B → A on one hostname", () => {
  let authority: TestAuthority;
  let server: LocalHttps;
  let serial: string;
  beforeAll(async () => {
    authority = new TestAuthority();
    const issued = authority.issue(HOST);
    serial = issued.serial;
    server = await LocalHttps.start(issued);
    https = { ca: authority.ca, port: server.port };
  }, 60_000);
  afterAll(async () => { https = undefined; await server?.stop(); authority?.dispose(); });

  it("comes back with A's image, configuration and secret version, and the same hostname proves it", async () => {
    aws.certificateSerial = serial;
    const prove = (approvedDigest: string): Promise<HostProof> => ports().proveServing(aws.ctx(), { graph: aws.graph, service: aws.web, host: HOST, path: "/healthz", urlPath: "/", approvedDigest });
    aws.rollTo(aws.define(A, { logLevel: "info" }));
    const a = await record(A);
    expect((await prove(A)).verdict).toBe("proven");
    expect(versions()).toEqual([V1, V1]);

    aws.rotateSecret(V2, V1);
    aws.rollTo(aws.define(B, { logLevel: "debug" }));
    const b = await record(B);
    expect((await prove(B)).verdict).toBe("proven");
    expect((await prove(A)).verdict).toBe("contradicted");
    expect(versions()).toEqual([V2, V2]);

    const target = allowed(await decide(a, b));
    expect(effects()).toBe(0); // deciding changed nothing
    await ports().restore.restore(aws.ctx({ operationId: "op-back" }), aws.web, target);
    expect(versions()).toEqual([V1, V1]); // not the newer version, which is still AWSCURRENT
    const back = await record(A);
    expect(matchesTarget(back.readback!.effective, target)).toBe(true);
    expect((await prove(A)).verdict).toBe("proven");
    expect((await prove(B)).verdict).toBe("contradicted");
    expect(aws.ssm.commandCalls(PutParameterCommand).at(-1)!.args[0].input).toMatchObject({ Value: uri(A) });

    // tasks replaced later still read V1
    aws.rotateSecret(V3, V1);
    aws.tasks = [aws.startTask(aws.deployments[0].taskDefinition!, aws.deployments[0].id!)];
    expect(versions()).toEqual([V1]);
  });
});

describe("refusals, before any change", () => {
  const released = async () => {
    aws.rollTo(aws.define(A));
    const a = await record(A);
    aws.rotateSecret(V2, V1);
    aws.rollTo(aws.define(B));
    return a;
  };
  it("a revoked secret version is refused although a newer version is current", async () => {
    const a = await released();
    aws.secrets[SECRET].versions = { [V2]: ["AWSCURRENT"] };
    expect(await decide(a)).toMatchObject({ ok: false, code: "secret_version_unavailable" });
    expect(effects()).toBe(0);
  });
  it.each<[string, string, () => void]>([
    ["the secret is gone", "secret_missing", () => void delete aws.secrets[SECRET]],
    ["the secret is scheduled for deletion", "secret_missing", () => void (aws.secrets[SECRET].deletedAt = new Date())],
    ["the secret cannot be read", "state_unknown", () => void aws.sm.on(DescribeSecretCommand).rejects(denied())],
    ["the image is gone", "image_missing", () => void aws.images.delete(A)],
    ["the registry cannot be read", "state_unknown", () => void aws.ecr.on(DescribeImagesCommand).rejects(denied())],
    ["the task definition is gone", "configuration_missing", () => void aws.definitions.delete([...aws.definitions.keys()][0])],
    ["the task definition cannot be read", "state_unknown", () => void aws.ecs.on(DescribeTaskDefinitionCommand).rejects(denied())],
    ["the service belongs to another environment", "state_unknown", () => void (aws.serviceTags = aws.serviceTags.map((t) => (t.key === "zenith:environment" ? { ...t, value: "other" } : t)))],
  ])("%s", async (_name, code, arrange) => {
    const a = await released();
    arrange();
    expect(await decide(a)).toMatchObject({ ok: false, code });
    expect(effects()).toBe(0);
  });
});

describe("restoring", () => {
  const target = async () => {
    aws.rollTo(aws.define(A));
    const a = await record(A);
    aws.rollTo(aws.define(B));
    return allowed(await decide(a));
  };
  it("is done once: a retry finds the definition this operation registered", async () => {
    const t = await target();
    const ctx = aws.ctx({ operationId: "op-back" });
    await ports().restore.restore(ctx, aws.web, t);
    const deployment = aws.deployments[0].id;
    await ports().restore.restore(ctx, aws.web, t);
    expect(aws.ecs.commandCalls(RegisterTaskDefinitionCommand)).toHaveLength(1);
    expect(aws.deployments[0].id).toBe(deployment);
  });
  it("restores a definition that was deregistered since, by registering a copy", async () => {
    const t = await target();
    aws.definitions.get(t.taskDefinitionArn)!.td.status = "INACTIVE";
    await ports().restore.restore(aws.ctx({ operationId: "op-back" }), aws.web, t);
    expect(aws.tasks.map((x) => x.digest)).toEqual([A, A]);
  });
  it("stops when the recorded definition is not the one that was verified, or a secret has no recorded version", async () => {
    const t = await target();
    const ctx = aws.ctx({ operationId: "op-back" });
    await expect(ports().restore.restore(ctx, aws.web, { ...t, configurationDigest: "f".repeat(64) })).rejects.toThrow(/nothing was changed/);
    await expect(ports().restore.restore(ctx, aws.web, { ...t, secrets: [] })).rejects.toThrow(/no recorded version/);
    expect(effects()).toBe(0);
  });
  it("a provider without a restore says so", async () => {
    expect(ports().restore.supported({ ...aws.ctx(), provider: "gcp", session: { provider: "gcp" } } as never)).toBe(false);
  });
});
