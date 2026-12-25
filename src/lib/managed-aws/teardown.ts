/**
 * Removes everything one managed environment owns, then reads it back.
 *
 * Traffic goes first and identity last. Every step is safe to repeat. The binding is released only when a full readback
 * finds nothing: a resource that is still there, or that could not be read, keeps the binding draining so nobody mistakes
 * a partial removal for a finished one.
 */
import { CloudWatchLogsClient, DeleteLogGroupCommand, DescribeLogGroupsCommand } from "@aws-sdk/client-cloudwatch-logs";
import { DeleteSecurityGroupCommand, EC2Client } from "@aws-sdk/client-ec2";
import { DeleteRepositoryCommand, DescribeRepositoriesCommand, ECRClient } from "@aws-sdk/client-ecr";
import { DeleteClusterCommand, DeleteServiceCommand, DeleteTaskDefinitionsCommand, DeregisterTaskDefinitionCommand, DescribeClustersCommand, ECSClient, ListTaskDefinitionsCommand, ListTasksCommand, StopTaskCommand, UpdateServiceCommand } from "@aws-sdk/client-ecs";
import { DeleteTargetGroupCommand, ElasticLoadBalancingV2Client } from "@aws-sdk/client-elastic-load-balancing-v2";
import { DeleteRoleCommand, DeleteRolePolicyCommand, GetRoleCommand, IAMClient, ListRolePoliciesCommand } from "@aws-sdk/client-iam";
import { DeleteObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { DeleteSecretCommand, ListSecretsCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { absentOn, isAwsError, pause } from "./aws-errors";
import { assertTagged, describeManagedService, findSecurityGroup, findTargetGroups } from "./environment";
import { ManagedAwsError } from "./errors";
import { readRules, removeRoute } from "./ingress";
import type { ManagedOperation } from "./session";
import type { ManagedAwsTarget } from "./target";

export type TeardownKind = "host_rule" | "service" | "task" | "target_group" | "task_definition" | "cluster" | "security_group" | "repository" | "log_group" | "secret" | "build_object" | "role";
export interface TeardownResult {
  state: "removed" | "incomplete";
  /** kinds still present, or that could not be read ("unknown") */
  remaining: { kind: TeardownKind; status: "present" | "unknown" }[];
}
export interface TeardownOptions { signal?: AbortSignal; pollMs?: number; timeoutMs?: number; now?: () => number }

const gone = async (names: string[], act: () => Promise<unknown>): Promise<void> => { await absentOn(names, act); };

async function taskArns(ecs: ECSClient, target: ManagedAwsTarget): Promise<string[]> {
  const out: string[] = [];
  // RUNNING is the desired status, so it covers tasks that are still starting.
  let nextToken: string | undefined;
  do {
    const page = await absentOn(["ClusterNotFoundException"], () => ecs.send(new ListTasksCommand({ cluster: target.names.cluster, desiredStatus: "RUNNING", nextToken })));
    out.push(...(page?.taskArns ?? []));
    nextToken = page?.nextToken;
  } while (nextToken);
  return out;
}

async function taskDefinitions(ecs: ECSClient, target: ManagedAwsTarget, status: "ACTIVE" | "INACTIVE"): Promise<string[]> {
  const out: string[] = [];
  for (const family of [target.names.appFamily, target.names.buildFamily]) {
    let nextToken: string | undefined;
    do {
      const page = await ecs.send(new ListTaskDefinitionsCommand({ familyPrefix: family, status, nextToken }));
      // The call matches by prefix and cannot be scoped; keep exact families only.
      out.push(...(page.taskDefinitionArns ?? []).filter(a => a.includes(`:task-definition/${family}:`)));
      nextToken = page.nextToken;
    } while (nextToken);
  }
  return out;
}

async function secretArns(client: SecretsManagerClient, target: ManagedAwsTarget): Promise<string[]> {
  const out: string[] = [];
  let NextToken: string | undefined;
  do {
    const page = await client.send(new ListSecretsCommand({ Filters: [{ Key: "name", Values: [target.names.secretPrefix] }], IncludePlannedDeletion: false, NextToken }));
    out.push(...(page.SecretList ?? []).filter(s => s.Name?.startsWith(target.names.secretPrefix) && !s.DeletedDate).map(s => s.ARN!));
    NextToken = page.NextToken;
  } while (NextToken);
  return out;
}

const logGroupsOf = async (client: CloudWatchLogsClient, target: ManagedAwsTarget): Promise<string[]> => {
  const names = [target.names.appLogGroup, target.names.buildLogGroup];
  return ((await client.send(new DescribeLogGroupsCommand({ logGroupNamePrefix: `/zenith-managed/${target.names.key}/` }))).logGroups ?? []).map(g => g.logGroupName ?? "").filter(g => names.includes(g));
};

/** Deletes in order. Throws on the first refusal; call again to continue. */
export async function removeEnvironment(op: ManagedOperation, opts: TeardownOptions = {}): Promise<void> {
  const { target } = op, n = target.names, t = target.config, now = opts.now ?? Date.now;
  const wait = async (what: string, done: () => Promise<boolean>) => {
    const deadline = now() + (opts.timeoutMs ?? 10 * 60_000);
    while (!(await done())) {
      if (now() >= deadline) throw new ManagedAwsError("readback_failed", `The environment's ${what} did not finish stopping; removal can be repeated.`);
      await pause(opts.pollMs ?? 5_000, opts.signal);
    }
  };

  await removeRoute(op);

  // Stopping can outlast one session, so each poll opens its own.
  await op.step("teardown.workload", async s => {
    const ecs = s.client(ECSClient);
    if (await describeManagedService(ecs, target)) {
      await gone(["ServiceNotActiveException", "ServiceNotFoundException"], () => ecs.send(new UpdateServiceCommand({ cluster: n.cluster, service: n.service, desiredCount: 0 })));
      await gone(["ServiceNotActiveException", "ServiceNotFoundException"], () => ecs.send(new DeleteServiceCommand({ cluster: n.cluster, service: n.service, force: true })));
    }
    for (const task of await taskArns(ecs, target)) await gone(["InvalidParameterException"], () => ecs.send(new StopTaskCommand({ cluster: n.cluster, task, reason: "Zenith environment removal" })));
  });
  await wait("tasks", () => op.step("teardown.workload", async s => {
    const ecs = s.client(ECSClient);
    return !(await describeManagedService(ecs, target)) && !(await taskArns(ecs, target)).length;
  }));
  await op.step("teardown.workload", async s => {
    const ecs = s.client(ECSClient), elb = s.client(ElasticLoadBalancingV2Client);
    for (const group of await findTargetGroups(elb, target)) {
      await assertTagged(elb, target, group.TargetGroupArn);
      await elb.send(new DeleteTargetGroupCommand({ TargetGroupArn: group.TargetGroupArn }));
    }
    for (const taskDefinition of await taskDefinitions(ecs, target, "ACTIVE")) await ecs.send(new DeregisterTaskDefinitionCommand({ taskDefinition }));
    const inactive = await taskDefinitions(ecs, target, "INACTIVE");
    for (let i = 0; i < inactive.length; i += 10) await ecs.send(new DeleteTaskDefinitionsCommand({ taskDefinitions: inactive.slice(i, i + 10) }));
    await gone(["ClusterNotFoundException"], () => ecs.send(new DeleteClusterCommand({ cluster: n.cluster })));
  });

  // A stopped task's network interface can hold the group for a short while.
  await wait("network interfaces", () => op.step("teardown.network", async s => {
    const ec2 = s.client(EC2Client), group = await findSecurityGroup(ec2, target);
    if (!group) return true;
    try { await ec2.send(new DeleteSecurityGroupCommand({ GroupId: group.GroupId })); return true; }
    catch (e) { if (isAwsError(e, "DependencyViolation")) return false; if (isAwsError(e, "InvalidGroup.NotFound")) return true; throw e; }
  }));

  await op.step("teardown.data", async s => {
    await gone(["RepositoryNotFoundException"], () => s.client(ECRClient).send(new DeleteRepositoryCommand({ repositoryName: n.repository, force: true })));
    const logs = s.client(CloudWatchLogsClient);
    for (const logGroupName of await logGroupsOf(logs, target)) await gone(["ResourceNotFoundException"], () => logs.send(new DeleteLogGroupCommand({ logGroupName })));
    const secrets = s.client(SecretsManagerClient);
    for (const SecretId of await secretArns(secrets, target)) await gone(["ResourceNotFoundException"], () => secrets.send(new DeleteSecretCommand({ SecretId, ForceDeleteWithoutRecovery: true })));
    const s3 = s.client(S3Client);
    for (;;) {
      const page = await s3.send(new ListObjectsV2Command({ Bucket: t.buildBucket, Prefix: n.buildPrefix, ExpectedBucketOwner: t.workloadAccountId }));
      const keys = (page.Contents ?? []).map(o => o.Key ?? "").filter(k => k.startsWith(n.buildPrefix));
      if (!keys.length) break;
      for (const Key of keys) await s3.send(new DeleteObjectCommand({ Bucket: t.buildBucket, Key, ExpectedBucketOwner: t.workloadAccountId }));
    }
  });

  await op.step("teardown.identity", async s => {
    const iam = s.client(IAMClient), missing = ["NoSuchEntityException", "NoSuchEntity"];
    for (const RoleName of [n.runRole, n.buildRole]) {
      const inline = await absentOn(missing, () => iam.send(new ListRolePoliciesCommand({ RoleName })));
      for (const PolicyName of inline?.PolicyNames ?? []) await gone(missing, () => iam.send(new DeleteRolePolicyCommand({ RoleName, PolicyName })));
      await gone(missing, () => iam.send(new DeleteRoleCommand({ RoleName })));
    }
  });
}

/** Independent of what removal believed. A read that fails counts as "unknown", never as removed. */
export async function readRemaining(op: ManagedOperation): Promise<TeardownResult> {
  const { target } = op, n = target.names, t = target.config, remaining: TeardownResult["remaining"] = [];
  const check = async (kind: TeardownKind, present: () => Promise<boolean>) => {
    try { if (await present()) remaining.push({ kind, status: "present" }); }
    catch { remaining.push({ kind, status: "unknown" }); }
  };
  const inStep = async (step: "teardown.route" | "teardown.workload" | "teardown.network" | "teardown.data" | "teardown.identity", kinds: TeardownKind[], fn: Parameters<typeof op.step>[1]) => {
    try { await op.step(step, fn); } catch (e) { if (e instanceof ManagedAwsError && e.code !== "session_refused") throw e; for (const kind of kinds) remaining.push({ kind, status: "unknown" }); }
  };
  await inStep("teardown.route", ["host_rule"], async s => {
    await check("host_rule", async () => (await readRules(s.client(ElasticLoadBalancingV2Client), target)).some(r => r.owner === n.key));
  });
  await inStep("teardown.workload", ["service", "task", "target_group", "task_definition", "cluster"], async s => {
    const ecs = s.client(ECSClient);
    await check("service", async () => !!(await describeManagedService(ecs, target)));
    await check("task", async () => (await taskArns(ecs, target)).length > 0);
    await check("target_group", async () => (await findTargetGroups(s.client(ElasticLoadBalancingV2Client), target)).length > 0);
    await check("task_definition", async () => (await taskDefinitions(ecs, target, "ACTIVE")).length > 0);
    await check("cluster", async () => ((await ecs.send(new DescribeClustersCommand({ clusters: [n.cluster] }))).clusters ?? []).some(c => c.status !== "INACTIVE"));
  });
  await inStep("teardown.network", ["security_group"], async s => { await check("security_group", async () => !!(await findSecurityGroup(s.client(EC2Client), target))); });
  await inStep("teardown.data", ["repository", "log_group", "secret", "build_object"], async s => {
    await check("repository", async () => !!(await absentOn(["RepositoryNotFoundException"], () => s.client(ECRClient).send(new DescribeRepositoriesCommand({ repositoryNames: [n.repository] })))));
    await check("log_group", async () => (await logGroupsOf(s.client(CloudWatchLogsClient), target)).length > 0);
    await check("secret", async () => (await secretArns(s.client(SecretsManagerClient), target)).length > 0);
    await check("build_object", async () => ((await s.client(S3Client).send(new ListObjectsV2Command({ Bucket: t.buildBucket, Prefix: n.buildPrefix, ExpectedBucketOwner: t.workloadAccountId }))).Contents ?? []).length > 0);
  });
  await inStep("teardown.identity", ["role"], async s => {
    const iam = s.client(IAMClient);
    await check("role", async () => {
      for (const RoleName of [n.runRole, n.buildRole]) if (await absentOn(["NoSuchEntityException", "NoSuchEntity"], () => iam.send(new GetRoleCommand({ RoleName })))) return true;
      return false;
    });
  });
  return { state: remaining.length ? "incomplete" : "removed", remaining };
}

/** Remove, read back, and only then release the binding and retire the host name. */
export async function teardownEnvironment(op: ManagedOperation, release: (bindingVersion: number) => Promise<void>, opts: TeardownOptions = {}): Promise<TeardownResult> {
  await removeEnvironment(op, opts);
  const result = await readRemaining(op);
  if (result.state === "removed") await release(op.target.bindingVersion);
  return result;
}
