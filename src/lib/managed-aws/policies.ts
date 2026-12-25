/**
 * One session policy per step, naming one environment.
 *
 * STS intersects it with the operator role's own policy (`deploy/managed-aws/policies/operator-*.json.tftpl`), which scopes
 * the same resources by the session tag `zenith:key`. Either limit alone confines a session to one environment.
 *
 * Calls that IAM cannot scope to a resource are listed under `UNSCOPED_*` and are read-only, with one exception:
 * `ecs:DeregisterTaskDefinition`, allowed only in the teardown step.
 *
 * What IAM cannot express, and code must check instead: the host a listener rule names, and the source group of a
 * security group rule. `ingress.ts` and `environment.ts` read both back.
 */
import { validateSessionPolicy } from "@/lib/credentials/aws/policy";
import type { SessionPolicyDocument } from "@/lib/credentials/aws/session-policy";
import { ManagedAwsError } from "./errors";
import { TAG_KEY } from "./names";
import type { ManagedAwsTarget } from "./target";

export const MANAGED_STEPS = [
  "observe", "logs.read",
  "identity", "data", "network", "workload", "route", "secret.write",
  "build.source", "build.handoff", "build.launch", "build.publish", "build.sweep",
  "teardown.route", "teardown.workload", "teardown.data", "teardown.network", "teardown.identity",
] as const;
export type ManagedStep = (typeof MANAGED_STEPS)[number];

export const BUILD_SWEEP_CAPABILITY = "system.managed_build_sweep";

/** The operation capability each step needs. A read step may run inside any operation; a mutating step may not. */
const DEPLOY = ["deployment.deploy", "deployment.rollback", "infrastructure.apply"];
export const STEP_CAPABILITIES: Readonly<Record<ManagedStep, readonly string[]>> = Object.freeze({
  observe: ["infrastructure.observe", "infrastructure.plan", "topology.read", ...DEPLOY, "infrastructure.destroy"],
  "logs.read": ["logs.read"],
  identity: DEPLOY, data: DEPLOY, network: DEPLOY, route: DEPLOY,
  workload: [...DEPLOY, "service.restart", "service.scale"],
  "secret.write": ["secret.write"],
  "build.source": ["deployment.deploy"], "build.handoff": ["deployment.deploy"], "build.launch": ["deployment.deploy"], "build.publish": ["deployment.deploy"],
  // Not a catalog capability, so no person's or agent's grant can name it: only the maintenance pass uses it, to stop tasks.
  "build.sweep": [BUILD_SWEEP_CAPABILITY],
  "teardown.route": ["infrastructure.destroy"], "teardown.workload": ["infrastructure.destroy"], "teardown.data": ["infrastructure.destroy"],
  "teardown.network": ["infrastructure.destroy"], "teardown.identity": ["infrastructure.destroy"],
});

export const MANAGED_BUILD_ID = /^b[0-9a-f]{32}$/;

type Statement = Record<string, unknown>;
const allow = (Action: string | string[], Resource: string | string[], Condition?: Record<string, unknown>): Statement => ({ Effect: "Allow", Action, Resource, ...(Condition ? { Condition } : {}) });

export function managedArns(target: ManagedAwsTarget) {
  const { config: t, names: n } = target;
  const at = (service: string, resource: string) => `arn:aws:${service}:${t.region}:${t.workloadAccountId}:${resource}`;
  const iam = (resource: string) => `arn:aws:iam::${t.workloadAccountId}:${resource}`;
  return {
    cluster: at("ecs", `cluster/${n.cluster}`),
    service: at("ecs", `service/${n.cluster}/${n.service}`),
    tasks: at("ecs", `task/${n.cluster}/*`),
    appTaskDefinitions: at("ecs", `task-definition/${n.appFamily}:*`),
    buildTaskDefinitions: at("ecs", `task-definition/${n.buildFamily}:*`),
    runRole: iam(`role/zenith-managed/${n.runRole}`),
    buildRole: iam(`role/zenith-managed/${n.buildRole}`),
    repository: at("ecr", `repository/${n.repository}`),
    logGroups: [at("logs", `log-group:${n.appLogGroup}`), at("logs", `log-group:${n.buildLogGroup}`)],
    secrets: at("secretsmanager", `secret:${n.secretPrefix}*`),
    targetGroups: at("elasticloadbalancing", `targetgroup/${n.key}-*/*`),
    listenerRules: `${t.httpsListenerArn.replace(":listener/", ":listener-rule/")}/*`,
    securityGroups: at("ec2", "security-group/*"),
    vpc: at("ec2", `vpc/${t.vpcId}`),
    bucket: `arn:aws:s3:::${t.buildBucket}`,
    objects: `arn:aws:s3:::${t.buildBucket}/${n.buildPrefix}`,
  };
}

const UNSCOPED_NETWORK = ["ec2:DescribeSecurityGroups", "ec2:DescribeSecurityGroupRules"];
const UNSCOPED_BALANCING = ["elasticloadbalancing:DescribeTargetGroups", "elasticloadbalancing:DescribeTargetHealth", "elasticloadbalancing:DescribeRules", "elasticloadbalancing:DescribeTags"];

function statements(target: ManagedAwsTarget, step: ManagedStep, buildId?: string): Statement[] {
  const a = managedArns(target);
  const key = target.names.key;
  const owned = { StringEquals: { [`aws:ResourceTag/${TAG_KEY}`]: key } };
  const tagged = { StringEquals: { [`aws:RequestTag/${TAG_KEY}`]: key } };
  const inCluster = { ArnEquals: { "ecs:cluster": a.cluster } };
  const passTo = { StringEquals: { "iam:PassedToService": "ecs-tasks.amazonaws.com" } };
  const readRoles = allow(["iam:GetRole", "iam:GetRolePolicy", "iam:ListRolePolicies", "iam:ListAttachedRolePolicies"], [a.runRole, a.buildRole]);
  const listTasks = allow("ecs:ListTasks", "*", inCluster);
  const describeEcs = allow(["ecs:DescribeClusters", "ecs:DescribeServices", "ecs:DescribeTasks"], [a.cluster, a.service, a.tasks]);
  const readRepository = allow(["ecr:DescribeRepositories", "ecr:DescribeImages", "ecr:BatchGetImage"], a.repository);
  const listLogs = allow("logs:DescribeLogGroups", "*");
  const build = (): string => {
    if (!buildId || !MANAGED_BUILD_ID.test(buildId)) throw new ManagedAwsError("invalid_input", "This step needs a build id.");
    return `${a.objects}${buildId}/`;
  };
  switch (step) {
    case "observe":
      return [describeEcs, listTasks, readRoles, readRepository, listLogs, allow(["ecs:DescribeTaskDefinition", ...UNSCOPED_NETWORK, ...UNSCOPED_BALANCING, "secretsmanager:ListSecrets"], "*")];
    case "logs.read":
      return [allow(["logs:GetLogEvents", "logs:FilterLogEvents", "logs:DescribeLogStreams"], a.logGroups.flatMap(g => [g, `${g}:*`]))];
    case "identity":
      return [
        readRoles,
        allow(["iam:CreateRole", "iam:PutRolePolicy"], a.runRole, { StringEquals: { "iam:PermissionsBoundary": target.config.runBoundaryArn } }),
        allow(["iam:CreateRole", "iam:PutRolePolicy"], a.buildRole, { StringEquals: { "iam:PermissionsBoundary": target.config.buildBoundaryArn } }),
        allow("iam:TagRole", [a.runRole, a.buildRole], tagged),
      ];
    case "data":
      return [
        allow(["ecr:CreateRepository", "ecr:DescribeRepositories", "ecr:PutLifecyclePolicy", "ecr:TagResource"], a.repository),
        allow(["logs:CreateLogGroup", "logs:PutRetentionPolicy", "logs:TagResource"], a.logGroups.flatMap(g => [g, `${g}:*`])),
        listLogs,
      ];
    case "network":
      return [
        allow("ec2:CreateSecurityGroup", a.vpc),
        allow("ec2:CreateSecurityGroup", a.securityGroups, tagged),
        allow("ec2:CreateTags", a.securityGroups, { StringEquals: { [`aws:RequestTag/${TAG_KEY}`]: key, "ec2:CreateAction": "CreateSecurityGroup" } }),
        allow(["ec2:AuthorizeSecurityGroupIngress", "ec2:AuthorizeSecurityGroupEgress", "ec2:RevokeSecurityGroupIngress", "ec2:RevokeSecurityGroupEgress"], a.securityGroups, owned),
        allow(["elasticloadbalancing:CreateTargetGroup", "elasticloadbalancing:AddTags"], a.targetGroups, tagged),
        allow(["elasticloadbalancing:ModifyTargetGroup", "elasticloadbalancing:ModifyTargetGroupAttributes"], a.targetGroups, owned),
        allow([...UNSCOPED_NETWORK, ...UNSCOPED_BALANCING], "*"),
      ];
    case "workload":
      return [
        allow(["ecs:CreateCluster", "ecs:DescribeClusters"], a.cluster),
        allow("ecs:RegisterTaskDefinition", a.appTaskDefinitions),
        allow(["ecs:CreateService", "ecs:UpdateService", "ecs:DescribeServices"], a.service),
        allow("ecs:TagResource", [a.cluster, a.service, a.appTaskDefinitions], tagged),
        allow("iam:PassRole", a.runRole, passTo),
        listTasks,
        allow("ecs:DescribeTasks", a.tasks),
        allow(["ecs:DescribeTaskDefinition", ...UNSCOPED_BALANCING], "*"),
      ];
    case "route":
      return [
        allow("elasticloadbalancing:CreateRule", target.config.httpsListenerArn, tagged),
        allow("elasticloadbalancing:AddTags", a.listenerRules, tagged),
        allow(["elasticloadbalancing:ModifyRule", "elasticloadbalancing:DeleteRule"], a.listenerRules, owned),
        allow(UNSCOPED_BALANCING, "*"),
      ];
    case "secret.write":
      return [allow(["secretsmanager:CreateSecret", "secretsmanager:TagResource"], a.secrets, tagged), allow(["secretsmanager:PutSecretValue", "secretsmanager:DescribeSecret"], a.secrets)];
    case "build.source":
      return [allow(["s3:PutObject", "s3:GetObject"], `${a.objects}source/*`)];
    case "build.handoff":
      // Exactly what the builder's two links need: read this environment's sources, write this build's one output.
      return [allow("s3:GetObject", `${a.objects}source/*`), allow("s3:PutObject", `${build()}image.tar`)];
    case "build.launch":
      return [
        allow("ecs:CreateCluster", a.cluster, tagged),
        allow("ecs:RegisterTaskDefinition", a.buildTaskDefinitions),
        allow("ecs:RunTask", a.buildTaskDefinitions, inCluster),
        allow(["ecs:StopTask", "ecs:DescribeTasks"], a.tasks),
        allow("ecs:TagResource", [a.cluster, a.buildTaskDefinitions, a.tasks], tagged),
        allow("iam:PassRole", a.buildRole, passTo),
        listTasks,
        allow("ecs:DescribeTaskDefinition", "*"),
      ];
    case "build.sweep":
      return [allow(["ecs:StopTask", "ecs:DescribeTasks"], a.tasks), listTasks];
    case "build.publish":
      return [
        allow(["s3:GetObject", "s3:DeleteObject"], `${build()}image.tar`),
        allow(["ecr:BatchCheckLayerAvailability", "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage", "ecr:BatchGetImage", "ecr:DescribeImages"], a.repository),
      ];
    case "teardown.route":
      return [allow("elasticloadbalancing:DeleteRule", a.listenerRules, owned), allow(UNSCOPED_BALANCING, "*")];
    case "teardown.workload":
      return [
        allow(["ecs:UpdateService", "ecs:DeleteService", "ecs:DescribeServices"], a.service),
        allow(["ecs:DeleteCluster", "ecs:DescribeClusters"], a.cluster),
        allow(["ecs:StopTask", "ecs:DescribeTasks"], a.tasks),
        listTasks,
        allow("ecs:DeleteTaskDefinitions", [a.appTaskDefinitions, a.buildTaskDefinitions]),
        allow(["ecs:ListTaskDefinitions", "ecs:DeregisterTaskDefinition"], "*"),
        allow("elasticloadbalancing:DeleteTargetGroup", a.targetGroups, owned),
        allow(UNSCOPED_BALANCING, "*"),
      ];
    case "teardown.data":
      return [
        allow(["ecr:DeleteRepository", "ecr:DescribeRepositories"], a.repository),
        allow("logs:DeleteLogGroup", a.logGroups.flatMap(g => [g, `${g}:*`])),
        allow(["secretsmanager:DeleteSecret", "secretsmanager:DescribeSecret"], a.secrets),
        allow("s3:ListBucket", a.bucket, { StringLike: { "s3:prefix": `${target.names.buildPrefix}*` } }),
        allow("s3:DeleteObject", `${a.objects}*`),
        allow(["logs:DescribeLogGroups", "secretsmanager:ListSecrets"], "*"),
      ];
    case "teardown.network":
      return [allow("ec2:DeleteSecurityGroup", a.securityGroups, owned), allow(["ec2:DescribeSecurityGroups", "ec2:DescribeNetworkInterfaces"], "*")];
    case "teardown.identity":
      return [readRoles, allow(["iam:DeleteRolePolicy", "iam:DeleteRole"], [a.runRole, a.buildRole])];
  }
}

export function managedSessionPolicy(target: ManagedAwsTarget, step: ManagedStep, buildId?: string): SessionPolicyDocument {
  if (!(MANAGED_STEPS as readonly string[]).includes(step)) throw new ManagedAwsError("session_refused", "Unknown managed AWS step.");
  return { Version: "2012-10-17", Statement: statements(target, step, buildId) };
}

/** Compact, validated JSON for STS `Policy`. */
export const managedSessionPolicyJson = (target: ManagedAwsTarget, step: ManagedStep, buildId?: string): string => validateSessionPolicy(managedSessionPolicy(target, step, buildId));
