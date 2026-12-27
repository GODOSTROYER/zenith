/**
 * The managed builder behind the existing `BuildPort`: one unprivileged Fargate task per build.
 *
 * The task runs repository code, so all of it is treated as hostile. It has no task role, no registry credential and no
 * secret. It receives one link to read its source and one link to write one output object. Success means only "the task
 * ended with exit code 0 and left an output that passed verification"; `publish.ts` decides whether it becomes an image.
 *
 * One launch per idempotency key: a repeat adopts the task it finds, and a launch whose task cannot be found again is
 * reported as unknown, never launched a second time. The builder's own timer is not trusted; `waitForBuild` stops the task
 * at the deadline and `sweepBuildTasks` stops anything that outlived it.
 */
import { createHash } from "node:crypto";
import { CreateClusterCommand, DescribeTaskDefinitionCommand, DescribeTasksCommand, ECSClient, ListTasksCommand, RegisterTaskDefinitionCommand, RunTaskCommand, StopTaskCommand, type Task } from "@aws-sdk/client-ecs";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { digest as canonicalDigest } from "@/lib/controlplane/digest";
import type { DriverContext } from "@/lib/drivers/types";
import { contextDirOf, normalizeContextDir, type BuildAttestation, type BuildIsolationProfile } from "@/lib/execution/build-isolation";
import type { BuildPort, BuildResult } from "@/lib/execution/ports";
import type { BuildPipelineSpec } from "@/lib/resources/specs";
import { isAwsError, pause } from "../aws-errors";
import { ManagedAwsError } from "../errors";
import { managedArns, MANAGED_BUILD_ID } from "../policies";
import type { ManagedOperation } from "../session";
import type { ManagedAwsTarget } from "../target";
import { publishBuildOutput } from "./publish";
import { presignS3 } from "./presign";

/** Deadline enforced from outside the task. */
export const BUILD_TIMEOUT_SEC = 1500;
/** The links outlive the deadline by the time a last upload may take, and nothing more. */
const LINK_SEC = BUILD_TIMEOUT_SEC + 600;
export const MAX_SOURCE_BYTES = 32 * 1024 * 1024;
const TAG_BUILD = "zenith:build", TAG_SOURCE = "zenith:source-digest";
const COMPUTE_CLASS = "fargate-2cpu-4gi";
const HEX64 = /^[0-9a-f]{64}$/;

/** For `BUILD_ISOLATION_PROFILES`; the isolation stream registers it under its own provider key. */
export const MANAGED_AWS_BUILD_PROFILE: Omit<BuildIsolationProfile, "provider"> = {
  id: "aws.managed-fargate.v1",
  limits: { maxTimeoutSec: BUILD_TIMEOUT_SEC, computeClasses: [COMPUTE_CLASS] },
  identityPattern: /^arn:aws:iam::\d{12}:role\/zenith-managed\/zmt-[0-9a-f]{20}-build$/,
  mechanisms: {
    identity: "one-use Fargate task with no task role; its execution role can only pull the builder image and write the build log, and its credentials are not offered to the container",
    metadata: "the task metadata address describes the task itself and serves no credential because no task role exists",
    network: "the build security group reaches only the S3 endpoint and the egress proxy, which refuses private, link-local and metadata addresses",
    dependencies: "the egress proxy allows named hosts on port 443 only; the digest of that list is recorded",
    filesystem: "the stored source is read-only to the task and checked by digest before use; the working copy inside the task is disposable",
    resources: "fixed 2 vCPU and 4 GB, and a 1500 second deadline enforced by the control plane",
  },
};

export const managedBuildId = (target: ManagedAwsTarget, idempotencyKey: string): string => `b${createHash("sha256").update(JSON.stringify([target.names.key, idempotencyKey])).digest("hex").slice(0, 32)}`;
export const managedSourceKey = (target: ManagedAwsTarget, sourceDigest: string): string => `${target.names.buildPrefix}source/${sourceDigest}.tar.gz`;

/** Stores the approved archive under its own digest. The caller has already checked repository access and commit. */
export async function storeManagedSource(op: ManagedOperation, archive: Uint8Array, sourceDigest: string): Promise<{ s3Key: string; digest: string; bucket: string }> {
  if (!HEX64.test(sourceDigest) || !archive.length || archive.length > MAX_SOURCE_BYTES || createHash("sha256").update(archive).digest("hex") !== sourceDigest) throw new ManagedAwsError("build_refused", "The source archive is too large or does not match its digest.");
  const { target } = op, t = target.config, Key = managedSourceKey(target, sourceDigest);
  const where = { Bucket: t.buildBucket, Key, ExpectedBucketOwner: t.workloadAccountId };
  await op.step("build.source", async session => {
    const s3 = session.client(S3Client);
    await s3.send(new PutObjectCommand({ ...where, Body: archive, ContentLength: archive.length, ContentType: "application/gzip", ChecksumSHA256: Buffer.from(sourceDigest, "hex").toString("base64") }));
    const back = await s3.send(new GetObjectCommand({ ...where, ChecksumMode: "ENABLED" }));
    const bytes = await back.Body?.transformToByteArray();
    if (!bytes || createHash("sha256").update(bytes).digest("hex") !== sourceDigest) throw new ManagedAwsError("readback_failed", "The stored source archive could not be confirmed.");
  });
  return { s3Key: Key, digest: sourceDigest, bucket: t.buildBucket };
}

export function buildTaskDefinition(target: ManagedAwsTarget) {
  return {
    family: target.names.buildFamily,
    // No taskRoleArn, on purpose: nothing in this task may hold an AWS identity.
    executionRoleArn: managedArns(target).buildRole,
    networkMode: "awsvpc" as const,
    requiresCompatibilities: ["FARGATE" as const],
    cpu: "2048", memory: "4096",
    ephemeralStorage: { sizeInGiB: 30 },
    runtimePlatform: { cpuArchitecture: "X86_64" as const, operatingSystemFamily: "LINUX" as const },
    containerDefinitions: [{
      name: "builder", image: target.config.builderImage, essential: true, privileged: false, stopTimeout: 2,
      // Unpacking image layers needs file ownership changes; nothing else from the default set is kept.
      linuxParameters: { initProcessEnabled: false, capabilities: { drop: ["AUDIT_WRITE", "KILL", "MKNOD", "NET_BIND_SERVICE", "NET_RAW", "SETPCAP", "SYS_CHROOT"] } },
      logConfiguration: { logDriver: "awslogs" as const, options: { "awslogs-group": target.names.buildLogGroup, "awslogs-region": target.config.region, "awslogs-stream-prefix": "build", mode: "non-blocking", "max-buffer-size": "4m" } },
    }],
    tags: Object.entries(target.tags).map(([key, value]) => ({ key, value })),
  };
}

function dockerfilePath(spec: BuildPipelineSpec): { contextDir: string; dockerfile: string } {
  const contextDir = contextDirOf(spec, "aws");
  const dockerfile = normalizeContextDir(spec.source.dockerfile ?? (contextDir === "." ? "Dockerfile" : `${contextDir}/Dockerfile`));
  if (dockerfile === "." || (contextDir !== "." && !dockerfile.startsWith(`${contextDir}/`))) throw new ManagedAwsError("build_refused", "The Dockerfile must be a file inside the build context.");
  return { contextDir, dockerfile };
}

const tagOf = (task: Task, key: string): string | undefined => task.tags?.find(t => t.key === key)?.value;
const taskId = (task: Task): string => /^arn:aws:ecs:[a-z0-9-]+:\d{12}:task\/zmt-[0-9a-f]{20}\/([0-9a-f]{32})$/.exec(task.taskArn ?? "")?.[1] ?? "";

async function findTasks(ecs: ECSClient, target: ManagedAwsTarget, filter: { startedBy?: string; family?: string }): Promise<Task[]> {
  const arns: string[] = [];
  for (const desiredStatus of ["RUNNING", "STOPPED"] as const) {
    const page = await ecs.send(new ListTasksCommand({ cluster: target.names.cluster, desiredStatus, ...filter, maxResults: 100 })).catch(e => { if (isAwsError(e, "ClusterNotFoundException")) return { taskArns: [] }; throw e; });
    arns.push(...(page.taskArns ?? []));
  }
  if (!arns.length) return [];
  return (await ecs.send(new DescribeTasksCommand({ cluster: target.names.cluster, tasks: arns.slice(0, 100), include: ["TAGS"] }))).tasks ?? [];
}

export interface ManagedBuildPortOptions {
  /** the bound operation behind a driver context: grant, scope and reviewed target already checked */
  operation: (ctx: DriverContext) => Promise<ManagedOperation>;
  now?: () => Date;
  pollMs?: number;
  workDir?: string;
}

export function createManagedAwsBuildPort(options: ManagedBuildPortOptions): BuildPort {
  const now = options.now ?? (() => new Date());
  const open = async (ctx: DriverContext): Promise<ManagedOperation> => {
    const op = await options.operation(ctx);
    if (op.target.scope.workspaceId !== ctx.workspaceId || op.target.scope.environmentId !== ctx.environmentId || op.operationId !== ctx.operationId) throw new ManagedAwsError("build_refused", "The build belongs to another environment or operation.");
    return op;
  };
  const single = (tasks: Task[], buildId: string): Task | undefined => {
    if (tasks.length > 1 || tasks.some(t => tagOf(t, TAG_BUILD) !== buildId || !taskId(t))) throw new ManagedAwsError("build_refused", "The build's tasks are not the expected ones.");
    return tasks[0];
  };

  return {
    async startBuild(ctx, input) {
      const op = await open(ctx), { target } = op, t = target.config, n = target.names;
      const source = input.source.digest.replace(/^sha256:/, "");
      if (!HEX64.test(source) || input.source.s3Key !== managedSourceKey(target, source) || (input.source.bucket ?? t.buildBucket) !== t.buildBucket) throw new ManagedAwsError("build_refused", "The source archive is not this environment's approved source.");
      const paths = dockerfilePath(input.pipeline.spec as unknown as BuildPipelineSpec);
      const buildId = managedBuildId(target, input.idempotencyKey);
      const existing = await op.step("build.launch", async s => single(await findTasks(s.client(ECSClient), target, { startedBy: buildId }), buildId), { buildId });
      if (existing) return { buildId };

      const links = await op.step("build.handoff", async s => {
        const env = s.childProcessEnv();
        const link = (method: "GET" | "PUT", key: string) => presignS3({ method, bucket: t.buildBucket, key, region: t.region, expiresSec: LINK_SEC, now: now(), credentials: { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY, sessionToken: env.AWS_SESSION_TOKEN } });
        return { sourceUrl: link("GET", input.source.s3Key), outputUrl: link("PUT", `${n.buildPrefix}${buildId}/image.tar`) };
      }, { buildId });
      const job = JSON.stringify({ version: 1, ...links, sourceDigest: source, ...paths, timeoutSec: BUILD_TIMEOUT_SEC - 60, proxyUrl: t.buildProxyUrl });

      return op.step("build.launch", async s => {
        const ecs = s.client(ECSClient), tags = Object.entries({ ...target.tags, [TAG_BUILD]: buildId, [TAG_SOURCE]: source }).map(([key, value]) => ({ key, value }));
        await ecs.send(new CreateClusterCommand({ clusterName: n.cluster, tags: Object.entries(target.tags).map(([key, value]) => ({ key, value })) }));
        const taskDefinition = (await ecs.send(new RegisterTaskDefinitionCommand(buildTaskDefinition(target)))).taskDefinition?.taskDefinitionArn;
        if (!taskDefinition) throw new ManagedAwsError("readback_failed", "The builder definition could not be confirmed.");
        try {
          const run = await ecs.send(new RunTaskCommand({
            cluster: n.cluster, taskDefinition, launchType: "FARGATE", count: 1, startedBy: buildId, clientToken: buildId, enableExecuteCommand: false, tags,
            networkConfiguration: { awsvpcConfiguration: { subnets: t.buildSubnetIds, securityGroups: [t.buildSecurityGroupId], assignPublicIp: "DISABLED" } },
            overrides: { containerOverrides: [{ name: "builder", environment: [{ name: "ZENITH_BUILD_JOB", value: job }] }] },
          }));
          if (run.failures?.length || run.tasks?.length !== 1) throw new ManagedAwsError("build_refused", "AWS could not start the build task.");
          return { buildId };
        } catch (e) {
          if (!isAwsError(e, "ConflictException")) throw e;
          // The same launch was already accepted with other links. Adopt it if it can be read; never launch again.
          if (single(await findTasks(ecs, target, { startedBy: buildId }), buildId)) return { buildId };
          throw new ManagedAwsError("build_refused", "An earlier launch of this build was accepted but its task cannot be found, so it was not repeated.");
        }
      }, { buildId });
    },

    launchIdentity: (_ctx, input) => ({ managedBuildKey: createHash("sha256").update(input.idempotencyKey).digest("hex") }),

    async adoptBuild(ctx, input, providerBuildId) {
      const op = await open(ctx), buildId = managedBuildId(op.target, input.idempotencyKey);
      const task = await op.step("build.launch", async s => single(await findTasks(s.client(ECSClient), op.target, { startedBy: buildId }), buildId), { buildId });
      if (!task || (task.taskArn !== providerBuildId && taskId(task) !== providerBuildId)) throw new ManagedAwsError("build_refused", "The confirmed task is not this build.");
      return { buildId };
    },

    async waitForBuild(ctx, handle, opts): Promise<BuildResult> {
      const { buildId } = handle;
      if (!MANAGED_BUILD_ID.test(buildId)) throw new ManagedAwsError("build_refused", "The build id is not valid.");
      const op = await open(ctx), { target } = op;
      const waitUntil = now().getTime() + Math.max(0, Math.min(opts.timeoutMs, BUILD_TIMEOUT_SEC * 1000));
      const read = () => op.step("build.launch", async s => single(await findTasks(s.client(ECSClient), target, { startedBy: buildId }), buildId), { buildId });
      let task = await read(), stopped = false;
      for (;;) {
        ctx.signal.throwIfAborted();
        if (!task) throw new Error("The build task can no longer be read, so its result is unknown."); // retryable, never a success
        if (task.lastStatus === "STOPPED") break;
        const started = (task.createdAt ?? now()).getTime() + BUILD_TIMEOUT_SEC * 1000;
        if (!stopped && now().getTime() >= Math.min(waitUntil, started)) {
          const arn = task.taskArn;
          await op.step("build.launch", s => s.client(ECSClient).send(new StopTaskCommand({ cluster: target.names.cluster, task: arn, reason: "Zenith build deadline" })), { buildId });
          stopped = true;
        } else if (stopped && now().getTime() >= Math.min(waitUntil, started) + 180_000) throw new Error("The build task did not stop in time; its state is unknown.");
        else await pause(options.pollMs ?? 5_000, ctx.signal);
        task = await read();
      }
      if (stopped) return { status: "timed_out", detail: "The build reached its time limit and was stopped." };
      const container = task.containers?.find(c => c.name === "builder");
      if (container?.exitCode !== 0) return { status: "failed", detail: container?.exitCode === undefined ? "The build task stopped before the builder ran." : `The build failed (exit code ${container.exitCode}).` };

      const attestation = await attest(op, buildId, task);
      const source = tagOf(task, TAG_SOURCE) ?? "";
      if (!HEX64.test(source)) throw new ManagedAwsError("build_refused", "The build task does not name its source.");
      try {
        const image = await publishBuildOutput(op, { buildId, sourceDigest: source, signal: ctx.signal, workDir: options.workDir });
        return { status: "succeeded", imageUri: image.imageUri, digest: image.digest, attestation };
      } catch (e) {
        if (e instanceof ManagedAwsError && e.code === "artifact_refused") return { status: "failed", detail: e.message };
        throw e;
      }
    },
  };

  /** What the finished task really was, read back from AWS. Any difference from the plan refuses the output. */
  async function attest(op: ManagedOperation, buildId: string, task: Task): Promise<BuildAttestation> {
    const { target } = op, t = target.config, arns = managedArns(target);
    const { taskDefinition: td } = await op.step("build.launch", s => s.client(ECSClient).send(new DescribeTaskDefinitionCommand({ taskDefinition: task.taskDefinitionArn })), { buildId });
    const c = td?.containerDefinitions?.[0], ran = task.containers?.[0];
    const subnet = task.attachments?.flatMap(a => a.details ?? []).find(d => d.name === "subnetId")?.value;
    const ok = td && !td.taskRoleArn && !task.overrides?.taskRoleArn && !task.overrides?.executionRoleArn && td.executionRoleArn === arns.buildRole && td.containerDefinitions?.length === 1 && !td.volumes?.length &&
      c?.image === t.builderImage && !c.privileged && !c.secrets?.length && !c.linuxParameters?.capabilities?.add?.length && td.cpu === "2048" && td.memory === "4096" && !task.enableExecuteCommand && task.launchType === "FARGATE" &&
      task.containers?.length === 1 && ran?.imageDigest === t.builderImage.split("@")[1] && !!subnet && t.buildSubnetIds.includes(subnet);
    if (!ok) throw new ManagedAwsError("build_refused", "The build task did not run as planned, so its output was refused.");
    const m = MANAGED_AWS_BUILD_PROFILE.mechanisms;
    return {
      builderId: `${arns.cluster}#${canonicalDigest([MANAGED_AWS_BUILD_PROFILE.id, t.builderImage]).slice(0, 16)}`,
      invocationId: task.taskArn!, builderImage: t.builderImage,
      ...(task.startedAt ? { startedOn: task.startedAt.toISOString() } : {}), ...(task.stoppedAt ? { finishedOn: task.stoppedAt.toISOString() } : {}),
      isolation: {
        profileId: MANAGED_AWS_BUILD_PROFILE.id,
        identity: { principal: arns.buildRole, dedicated: true, deployCredentials: "absent" },
        metadata: { exposes: "build_identity_only", mechanism: m.metadata },
        // The task's subnet is read back; its security group and the proxy list come from configuration.
        network: { egress: "allowlisted", verifiedBy: "compile_binding", allowlistDigest: t.buildEgressDigest, mechanism: m.network },
        dependencies: { downloads: "allowlisted" },
        filesystem: { sourceMount: "read_only" },
        resources: { timeoutSec: BUILD_TIMEOUT_SEC, computeClass: COMPUTE_CLASS },
      },
    };
  }
}

/** Stops every build task of this environment that is older than the deadline, whoever forgot it. */
export async function sweepBuildTasks(op: ManagedOperation, now: Date): Promise<{ stopped: number }> {
  const { target } = op, buildId = `b${"0".repeat(32)}`;
  return op.step("build.launch", async s => {
    const ecs = s.client(ECSClient);
    const late = (await findTasks(ecs, target, { family: target.names.buildFamily })).filter(t => t.lastStatus !== "STOPPED" && now.getTime() - (t.createdAt?.getTime() ?? 0) > (BUILD_TIMEOUT_SEC + 300) * 1000);
    for (const t of late) await ecs.send(new StopTaskCommand({ cluster: target.names.cluster, task: t.taskArn, reason: "Zenith build sweep" }));
    return { stopped: late.length };
  }, { buildId });
}
