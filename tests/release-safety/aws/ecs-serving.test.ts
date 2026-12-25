/** `readServing` for ECS over a modelled account: what counts as a digest, and everything that stays unknown. */
import { DescribeServicesCommand, DescribeTaskDefinitionCommand, DescribeTasksCommand, ListTasksCommand } from "@aws-sdk/client-ecs";
import { DescribeSecretCommand } from "@aws-sdk/client-secrets-manager";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAwsWorkloadsPort } from "@/lib/platform/release";
import { ReleaseSafetyService, createMemoryReleaseStore } from "@/lib/release-safety";
import { A, B, FakeAwsRelease, PLAIN_CANARY, SECRET, V1, V2, WEB, denied, describeTask, fastTiming, throttled, uri } from "./fake-aws";

let aws: FakeAwsRelease;
let timing: ReturnType<typeof fastTiming>;
beforeEach(() => {
  aws = new FakeAwsRelease();
  timing = fastTiming();
  aws.rollTo(aws.define(A));
});
afterEach(() => aws.restore());

const readServing = () => createAwsWorkloadsPort({ timing }).readServing(aws.ctx(), aws.web);
const unknown = (code: string) => ({ supported: true, steady: false, detail: expect.stringMatching(new RegExp(`^${code}: `)) });

describe("a settled service", () => {
  it("returns the digest every running task reports, with the configuration and secret versions it runs with", async () => {
    const read = await readServing();
    expect(read).toMatchObject({
      supported: true, steady: true, digest: A,
      effective: { serviceAddress: WEB, imageDigest: A, containerName: "web", containerPorts: [3000], environmentKeys: ["LOG_LEVEL"], secrets: [{ env: "DATABASE_URL", secretArn: SECRET, versionId: V1 }] },
    });
    expect(JSON.stringify(read)).not.toContain(PLAIN_CANARY);
  });

  it("reads every page of tasks", async () => {
    aws.desired = 3;
    aws.rollTo(aws.define(A));
    aws.tasks[2].digest = B;
    aws.ecs.on(ListTasksCommand).callsFake((input) => (input.nextToken ? { taskArns: [aws.tasks[2].arn] } : { taskArns: aws.tasks.slice(0, 2).map((t) => t.arn), nextToken: "more" }));
    expect(await readServing()).toMatchObject(unknown("mixed_digests"));
  });

  it("waits for a rollout that settles while it is being read", async () => {
    const done = aws.deployments[0];
    let reads = 0;
    aws.ecs.on(DescribeServicesCommand).callsFake(() => ({ services: [aws.service({ deployments: [{ ...done, rolloutState: ++reads === 1 ? "IN_PROGRESS" : "COMPLETED" }] })] }));
    expect(await readServing()).toMatchObject({ digest: A });
    expect(timing.slept).toEqual([7]);
  });
});

describe("what stays unknown", () => {
  it.each([
    ["a partial rollout with two live deployments", "partial_rollout", () => void aws.deployments.push({ id: "old", status: "ACTIVE", rolloutState: "COMPLETED", taskDefinition: "x" })],
    ["a rollout in progress", "rollout_in_progress", () => void (aws.deployments[0].rolloutState = "IN_PROGRESS")],
    ["a failed primary deployment", "rollout_failed", () => void (aws.deployments[0].rolloutState = "FAILED")],
    ["a rollout state ECS does not report", "rollout_in_progress", () => void delete aws.deployments[0].rolloutState],
    ["fewer running tasks than desired", "partial_rollout", () => void aws.tasks.pop()],
    ["a service scaled to zero", "nothing_running", () => { aws.desired = 0; aws.tasks = []; }],
    ["more than one task definition running", "mixed_task_definitions", () => void (aws.tasks[1].taskDefinitionArn = aws.define(A))],
    ["a task of another deployment", "mixed_deployments", () => void (aws.tasks[1].startedBy = "ecs-svc/other")],
    ["a task without an image digest", "digest_missing", () => void (aws.tasks[1].digest = undefined)],
    ["tasks with different digests", "mixed_digests", () => void (aws.tasks[1].digest = B)],
    ["a digest that is not the pinned one (multi-platform image)", "digest_not_comparable", () => aws.tasks.forEach((t) => (t.digest = B))],
    ["a service with another environment's tags", "not_owned", () => void (aws.serviceTags = aws.serviceTags.map((t) => (t.key === "zenith:environment" ? { ...t, value: "env_other" } : t)))],
    ["a task ECS lists but will not describe", "tasks_unreadable", () => void aws.ecs.on(DescribeTasksCommand).callsFake(() => ({ tasks: [describeTask(aws.tasks[0])], failures: [{ reason: "MISSING" }] }))],
    ["a task list that disagrees with the running count", "task_count_differs", () => void aws.ecs.on(ListTasksCommand).resolves({ taskArns: [] })],
    ["a missing service", "service_missing", () => void aws.ecs.on(DescribeServicesCommand).resolves({ services: [], failures: [{ reason: "MISSING" }] })],
    ["denied access", "access_denied", () => void aws.ecs.on(DescribeTasksCommand).rejects(denied())],
    ["an unreadable task definition", "read_failed", () => void aws.ecs.on(DescribeTaskDefinitionCommand).rejects(new Error("socket hang up"))],
  ])("%s", async (_name, code, arrange) => {
    arrange();
    const read = await readServing();
    expect(read).toMatchObject(unknown(code));
    expect(read.digest).toBeUndefined();
    expect(read.effective).toBeUndefined();
  });

  it("a service that changes between the first and last read", async () => {
    let reads = 0;
    aws.ecs.on(DescribeServicesCommand).callsFake(() => ({ services: [aws.service({ deployments: [{ ...aws.deployments[0], id: `ecs-svc/${++reads}` }] })] }));
    aws.tasks.forEach((t) => (t.startedBy = undefined as never));
    expect(await readServing()).toMatchObject(unknown("changed_while_reading"));
  });

  it("throttling is retried with growing pauses; if it persists the answer is unknown", async () => {
    aws.ecs.on(DescribeTasksCommand).rejectsOnce(throttled()).rejectsOnce(throttled()).callsFake((input) => ({ tasks: aws.tasks.filter((t) => input.tasks.includes(t.arn)).map(describeTask) }));
    expect(await readServing()).toMatchObject({ digest: A });
    expect(timing.slept).toEqual([1, 2]);
    aws.ecs.on(DescribeTasksCommand).rejects(throttled());
    expect(await readServing()).toMatchObject(unknown("throttled"));
  });

  it("propagates cancellation instead of answering", async () => {
    const aborted = new AbortController();
    aborted.abort();
    aws.ecs.on(DescribeServicesCommand).rejects(Object.assign(new Error("aborted"), { name: "AbortError" }));
    await expect(createAwsWorkloadsPort({ timing }).readServing(aws.ctx({ signal: aborted.signal }), aws.web)).rejects.toThrow();
  });
});

describe("secret versions", () => {
  const secret = async () => (await readServing()).effective!.secrets[0];
  it("does not record a version when the secret changed after the tasks started", async () => {
    aws.rotateSecret(V2, V1);
    expect(await secret()).toEqual({ env: "DATABASE_URL", secretArn: SECRET, unpinned: "changed_since_start" });
  });
  it("says so when the secret cannot be read, is being deleted, or is not a Secrets Manager reference", async () => {
    aws.secrets[SECRET].deletedAt = new Date(aws.clock);
    expect(await secret()).toMatchObject({ unpinned: "pending_deletion" });
    aws.sm.on(DescribeSecretCommand).rejects(denied());
    expect(await secret()).toMatchObject({ unpinned: "unreadable" });
    aws.rollTo(aws.define(A, { secrets: [{ name: "KEY", valueFrom: "arn:aws:ssm:us-east-1:123456789012:parameter/x" }] }));
    expect(await secret()).toEqual({ env: "KEY", secretArn: "", unpinned: "unsupported_reference" });
  });
  it("keeps the version a task definition already names", async () => {
    aws.rollTo(aws.define(A, { secrets: [{ name: "DATABASE_URL", valueFrom: `${SECRET}:url::${V2}` }] }));
    expect(await secret()).toEqual({ env: "DATABASE_URL", secretArn: SECRET, jsonKey: "url", versionId: V2 });
  });
});

describe("compared with the approved digest", () => {
  const cutOver = async (digest: string) => {
    const svc = new ReleaseSafetyService({ store: createMemoryReleaseStore(), verifiers: [{ name: "t", verify: async () => ({ verified: true, level: "pinned_digest" }) }], minProvenance: "pinned_digest" });
    let run = await svc.begin({ workspaceId: "ws_acme", environmentId: "env_prod", operationId: "op", serviceAddress: WEB, provider: "aws", kind: "deploy", imageUri: uri(digest), imageDigest: digest, origin: "pinned", requestedBy: "u" });
    run = await svc.markDeployed(run, { percent: 100, detail: "d" });
    run = await svc.markCutOver(await svc.markReady(await svc.markMigrated(run, { ran: false }), "r"), "c");
    const read = await readServing();
    return svc.recordReadback(run, { supported: read.supported, observedDigest: read.digest, readable: read.steady !== false, detail: read.detail, effective: read.effective });
  };

  it("verifies the release and keeps its effective configuration", async () => {
    expect(await cutOver(A)).toMatchObject({ state: "readback_verified", readback: { status: "verified", observedDigest: A, effective: { imageDigest: A } } });
  });
  it("fails the release when the circuit breaker went back to the previous image", async () => {
    aws.deployments.push({ id: "ecs-svc/bad", status: "INACTIVE", rolloutState: "FAILED", taskDefinition: "x" });
    const run = await cutOver(B);
    expect(run).toMatchObject({ state: "failed", readback: { status: "mismatch", observedDigest: A } });
    expect(run.readback!.detail).toContain("rolled a failed deployment back");
    expect(run.readback!.effective).toBeUndefined();
  });
  it("leaves the release unverified when the reading is unknown", async () => {
    aws.tasks[1].digest = undefined;
    expect(await cutOver(A)).toMatchObject({ state: "cut_over_unverified", readback: { status: "unreadable" } });
  });
});
