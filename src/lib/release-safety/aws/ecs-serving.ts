/**
 * What an ECS service is serving now, from ECS itself: service → primary deployment → running tasks →
 * image digests. Read-only (tagging API, DescribeServices, ListTasks, DescribeTasks, DescribeTaskDefinition).
 *
 * A digest is returned only when one reading is complete and coherent:
 *   - the service carries this node's Zenith tags in this environment;
 *   - exactly one deployment is live, it is PRIMARY and its rollout is COMPLETED;
 *   - running = desired > 0 and nothing is pending;
 *   - every running task belongs to that deployment and to its task definition;
 *   - every task reports an image digest for the workload's container, and it is the digest the task
 *     definition pins (or, for an unpinned reference, the same digest on every task);
 *   - reading the service again afterwards shows the same deployment.
 * Anything else is `unknown` with a reason. This module never compares against the approved digest; the
 * caller does. After a circuit breaker rollback the tasks coherently report the PREVIOUS digest, which that
 * comparison turns into a failed release.
 *
 * Limits: `imageDigest` of a multi-platform image may be the platform manifest's digest instead of the pinned
 * index digest. The two cannot be related with the observe role's permissions, so that case is `unknown`.
 */
import { DescribeTaskDefinitionCommand, DescribeTasksCommand, ECSClient, ListTasksCommand, type Service, type Task, type TaskDefinition } from "@aws-sdk/client-ecs";
import { describeService, locateService, type ServiceLocation } from "@/lib/providers/aws/drivers/compute/ecs-read";
import { chunk, matchesNodeTags, nodeName } from "@/lib/providers/aws/drivers/shared";
import { lowerTagMap } from "@/lib/providers/aws/drivers/compute/support/sdk";
import type { ResourceNode } from "@/lib/resources/types";
import { IMAGE_DIGEST } from "../types";
import { EvidenceUnavailable, pause, read, type AwsEvidenceContext, type EvidenceTiming } from "./support";

export interface ServingTask {
  taskArn: string;
  digest: string;
  /** the address the load balancer registers (awsvpc) */
  ip?: string;
  createdAt?: Date;
}

export interface EcsServing {
  state: "serving";
  digest: string;
  location: ServiceLocation;
  deploymentId: string;
  taskDefinitionArn: string;
  taskDefinition: TaskDefinition;
  containerName: string;
  tasks: ServingTask[];
  loadBalancers: { targetGroupArn: string; containerName: string; containerPort: number }[];
  /** ECS still lists a failed deployment beside the completed one: the circuit breaker went back */
  rolledBack: boolean;
}

export interface EcsServingUnknown {
  state: "unknown";
  code: string;
  detail: string;
  /** another reading may settle it */
  retryable: boolean;
}

const MAX_TASK_PAGES = 10;

class Unsettled extends EvidenceUnavailable {
  constructor(code: string, message: string) {
    super(code, message, true);
  }
}

const settled = (condition: boolean, code: string, message: string): void => {
  if (!condition) throw new Unsettled(code, message);
};

interface Snapshot {
  service: Service;
  deploymentId: string;
  taskDefinitionArn: string;
  rolledBack: boolean;
}

function snapshotOf(service: Service | undefined): Snapshot {
  if (!service) throw new EvidenceUnavailable("service_missing", "ECS reports no active service.");
  const live = (service.deployments ?? []).filter((d) => d.status !== "INACTIVE");
  const primary = live.filter((d) => d.status === "PRIMARY");
  const failed = (service.deployments ?? []).filter((d) => d.rolloutState === "FAILED");
  if (primary.length !== 1) throw new EvidenceUnavailable("no_primary_deployment", "ECS does not report exactly one primary deployment.", true);
  const [p] = primary;
  if (p.rolloutState === "FAILED") throw new EvidenceUnavailable("rollout_failed", "The primary deployment failed.");
  settled(p.rolloutState === "COMPLETED", "rollout_in_progress", failed.length ? "A failed deployment is being rolled back." : "The rollout has not completed.");
  settled(live.length === 1, "partial_rollout", `${live.length} deployments are live at once.`);
  if (!p.id || !p.taskDefinition && !service.taskDefinition) throw new EvidenceUnavailable("deployment_unidentified", "ECS did not identify the primary deployment.");
  const taskDefinitionArn = (p.taskDefinition ?? service.taskDefinition) as string;
  settled(service.taskDefinition === taskDefinitionArn, "partial_rollout", "The service and its primary deployment name different task definitions.");
  const desired = service.desiredCount ?? 0;
  if (desired < 1) throw new EvidenceUnavailable("nothing_running", "The service is scaled to zero, so nothing is serving.");
  settled(service.runningCount === desired && (service.pendingCount ?? 0) === 0, "partial_rollout", `${service.runningCount ?? "unknown"} of ${desired} tasks are running.`);
  return { service, deploymentId: p.id, taskDefinitionArn, rolledBack: failed.length > 0 };
}

function addressOf(task: Task): string | undefined {
  for (const a of task.attachments ?? []) {
    if (a.type !== "ElasticNetworkInterface") continue;
    const ip = a.details?.find((d) => d.name === "privateIPv4Address")?.value;
    if (ip) return ip;
  }
  return (task.containers ?? []).flatMap((c) => c.networkInterfaces ?? []).find((n) => n.privateIpv4Address)?.privateIpv4Address;
}

const PINNED = /@(sha256:[0-9a-f]{64})$/;

async function readOnce(ctx: AwsEvidenceContext, node: ResourceNode, timing: EvidenceTiming): Promise<EcsServing> {
  const ecs = ctx.session.client(ECSClient);
  const located = await read(ctx, "The ECS service", timing, async () => {
    const found = await locateService(ctx, node, node.externalRef);
    if (!found.ok && found.failure.kind === "throttled") throw Object.assign(new Error("throttled"), { name: "ThrottlingException" });
    return found;
  });
  if (!located.ok) throw new EvidenceUnavailable(located.failure.kind === "inaccessible" ? "access_denied" : "service_not_located", "The ECS service could not be identified.", located.failure.kind === "error");
  const location = located.value;
  const describe = () => read(ctx, "The ECS service", timing, () => describeService(ctx, ecs, location));

  const first = await describe();
  if (first && !matchesNodeTags(lowerTagMap(first.tags), ctx, node.address)) throw new EvidenceUnavailable("not_owned", "The ECS service does not carry this environment's Zenith tags.");
  const before = snapshotOf(first);

  // every running task of the service, or no answer
  const arns: string[] = [];
  let nextToken: string | undefined;
  for (let page = 0; ; page++) {
    if (page >= MAX_TASK_PAGES) throw new EvidenceUnavailable("too_many_tasks", "The service runs more tasks than can be checked.");
    const listed = await read(ctx, "The task list", timing, () => ecs.send(new ListTasksCommand({ cluster: location.cluster, serviceName: location.service, desiredStatus: "RUNNING", maxResults: 100, ...(nextToken ? { nextToken } : {}) }), { abortSignal: ctx.signal }));
    arns.push(...(listed.taskArns ?? []));
    nextToken = listed.nextToken;
    if (!nextToken) break;
  }
  settled(arns.length === before.service.runningCount, "task_count_differs", `ECS lists ${arns.length} running tasks but reports ${before.service.runningCount}.`);

  const described: Task[] = [];
  for (const batch of chunk(arns, 100)) {
    const out = await read(ctx, "The running tasks", timing, () => ecs.send(new DescribeTasksCommand({ cluster: location.cluster, tasks: batch }), { abortSignal: ctx.signal }));
    settled(!out.failures?.length && out.tasks?.length === batch.length, "tasks_unreadable", "ECS did not describe every running task.");
    described.push(...(out.tasks ?? []));
  }

  const td = (await read(ctx, "The task definition", timing, () => ecs.send(new DescribeTaskDefinitionCommand({ taskDefinition: before.taskDefinitionArn }), { abortSignal: ctx.signal }))).taskDefinition;
  const containerName = nodeName(node.address);
  const container = td?.containerDefinitions?.find((c) => c.name === containerName);
  if (!td || !container?.image) throw new EvidenceUnavailable("container_unidentified", "The task definition has no container for this workload.");
  const pinned = PINNED.exec(container.image)?.[1];

  const tasks = described.map((t): ServingTask => {
    settled(t.lastStatus === "RUNNING" && t.desiredStatus === "RUNNING", "partial_rollout", "A task is starting or stopping.");
    settled(t.taskDefinitionArn === before.taskDefinitionArn, "mixed_task_definitions", "Running tasks use more than one task definition.");
    settled(t.startedBy === undefined || t.startedBy === before.deploymentId, "mixed_deployments", "A running task belongs to another deployment.");
    const digest = t.containers?.find((c) => c.name === containerName)?.imageDigest;
    settled(typeof digest === "string" && IMAGE_DIGEST.test(digest), "digest_missing", "A running task reports no image digest.");
    const ip = addressOf(t);
    return { taskArn: t.taskArn as string, digest: digest as string, ...(ip ? { ip } : {}), ...(t.createdAt ? { createdAt: t.createdAt } : {}) };
  });
  const digests = new Set(tasks.map((t) => t.digest));
  if (digests.size !== 1) throw new EvidenceUnavailable("mixed_digests", "Running tasks report more than one image digest.", true);
  const [digest] = digests;
  if (pinned && pinned !== digest) throw new EvidenceUnavailable("digest_not_comparable", "The tasks report a different digest than their task definition pins, as a multi-platform image can; the two could not be related.");

  const after = snapshotOf(await describe());
  settled(after.deploymentId === before.deploymentId && after.taskDefinitionArn === before.taskDefinitionArn && after.service.runningCount === before.service.runningCount, "changed_while_reading", "The service changed while it was being read.");
  return {
    state: "serving",
    digest,
    location,
    deploymentId: before.deploymentId,
    taskDefinitionArn: before.taskDefinitionArn,
    taskDefinition: td,
    containerName,
    tasks,
    loadBalancers: (after.service.loadBalancers ?? []).flatMap((l) => (l.targetGroupArn && l.containerName && l.containerPort ? [{ targetGroupArn: l.targetGroupArn, containerName: l.containerName, containerPort: l.containerPort }] : [])),
    rolledBack: before.rolledBack,
  };
}

/** Read what `node` serves, taking an unsettled reading again a bounded number of times. Never throws except on abort. */
export async function readEcsServing(ctx: AwsEvidenceContext, node: ResourceNode, timing: EvidenceTiming = {}): Promise<EcsServing | EcsServingUnknown> {
  const attempts = Math.max(1, timing.settleAttempts ?? 5);
  for (let n = 1; ; n++) {
    try {
      return await readOnce(ctx, node, timing);
    } catch (error) {
      if (!(error instanceof EvidenceUnavailable)) throw error;
      if (!error.retryable || n >= attempts) return { state: "unknown", code: error.code, detail: error.message, retryable: error.retryable };
      await pause(ctx, timing);
    }
  }
}
