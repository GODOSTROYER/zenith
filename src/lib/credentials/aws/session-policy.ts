/**
 * Least-privilege inline session policies per capability (ADR-0006).
 *
 * How they compose: a session policy is intersected with the assumed role's
 * own policies, so it can only remove permissions. The customer's observe and
 * deploy roles (deploy/aws) are the ceiling; these policies are the narrower
 * per-operation ceiling underneath.
 *
 * What is and is not narrowed, honestly:
 *  - `infrastructure.observe`, `topology.read`, `firewall.inspect`,
 *    `metrics.read`: read-only describe/list/get. Most Describe/List APIs do
 *    not support resource-level scoping, so these are action-scoped over `*`.
 *  - `logs.read`: log-group ARN prefixes for ONE environment. The runtime
 *    groups (`/zenith/zenith-<env>-<name>`) must also carry this environment's
 *    tag, because `app` is a name prefix of `app-2`. The query-result
 *    calls (`GetQueryResults`, `StopQuery`, `DescribeQueries`) accept only
 *    `Resource: "*"` in IAM; query ids are unguessable and only the caller that
 *    started a query has one, which is the accepted residual.
 *  - `service.restart` / `service.scale`: `ecs:UpdateService` on services in the
 *    environment's cluster, additionally requiring the service's
 *    `zenith:environment` tag to match. IAM cannot restrict WHICH parameters
 *    UpdateService is called with (a force-new-deployment restart versus a
 *    task-definition change) — the driver only sends what it should; this
 *    policy bounds the blast radius to one environment's services.
 *  - `database.snapshot`: create/tag snapshots named `zenith-<env>-*` of DBs
 *    and clusters named `zenith-<env>-*`.
 *  - `infrastructure.apply`/`destroy`, `deployment.deploy`/`rollback` and
 *    `drift.repair`: an environment guard. Tofu applies use about 250 actions,
 *    far more than 2,048 characters can list, so the guard allows what the
 *    role allows and denies two things: changing, deleting or retagging a
 *    resource tagged for ANOTHER environment, and creating or tagging anything
 *    as another environment. What it does not do:
 *      - reduce which actions the session may use; the deploy role (tag- and
 *        name-conditioned, permission-boundary-enforced) stays that control;
 *      - protect resources without a `zenith:environment` tag, or services
 *        that do not send `aws:ResourceTag` to IAM (S3 buckets, for example);
 *      - block create or attach calls whose parent (a VPC, a cluster) belongs
 *        to another environment, because environments may share a network.
 *  - every other capability: NO session policy. `sessionPolicyFor` returns
 *    `undefined` and the broker passes no `Policy`.
 *
 * Every policy is ≤ 2,048 compact characters (AWS limit) — asserted in tests.
 * Naming/tag conventions come from `./naming`.
 */
import { isCapability } from "@/lib/capabilities/catalog";
import { ENVIRONMENT_ID_PATTERN, TAG_ENVIRONMENT, environmentName } from "./naming";
import { SessionPolicyError } from "./policy";

export interface SessionPolicyContext {
  accountId: string;
  region: string;
  partition?: "aws" | "aws-cn" | "aws-us-gov";
  /** the grant's environment id; required for environment-scoped capabilities */
  environmentId?: string;
}

export interface SessionPolicyDocument {
  Version: "2012-10-17";
  Statement: Record<string, unknown>[];
}

const READ_ACTIONS = [
  "ec2:Describe*",
  "ecs:Describe*",
  "ecs:List*",
  "ecr:Describe*",
  "ecr:List*",
  "elasticloadbalancing:Describe*",
  "rds:Describe*",
  "rds:ListTagsForResource",
  "elasticache:Describe*",
  "elasticache:ListTagsForResource",
  "sqs:GetQueueAttributes",
  "sqs:GetQueueUrl",
  "sqs:ListQueues",
  "sqs:ListQueueTags",
  "sns:ListTopics",
  "eks:ListClusters",
  "eks:DescribeAddonVersions",
  "route53:Get*",
  "route53:List*",
  "acm:Describe*",
  "acm:List*",
  "cloudwatch:Describe*",
  "cloudwatch:Get*",
  "cloudwatch:List*",
  "logs:Describe*",
  "ssm:Describe*",
  "secretsmanager:DescribeSecret",
  "secretsmanager:GetResourcePolicy",
  "secretsmanager:ListSecrets",
  "lambda:ListTags",
  "events:Describe*",
  "events:List*",
  "cloudfront:GetDistribution",
  "autoscaling:Describe*",
  "application-autoscaling:Describe*",
  "tag:GetResources",
  "s3:ListAllMyBuckets",
];

function partitionOf(ctx: SessionPolicyContext): string {
  return ctx.partition ?? "aws";
}

function requireEnvironment(ctx: SessionPolicyContext, capabilityName: string): string {
  const env = ctx.environmentId;
  if (!env) {
    throw new SessionPolicyError(`${capabilityName} needs an environment-scoped grant (grant.env is missing).`);
  }
  if (!ENVIRONMENT_ID_PATTERN.test(env)) {
    throw new SessionPolicyError(
      "The environment id contains characters that cannot be embedded in an ARN pattern safely."
    );
  }
  return env;
}

const doc = (statements: Record<string, unknown>[]): SessionPolicyDocument => ({
  Version: "2012-10-17",
  Statement: statements,
});

function observePolicy(ctx: SessionPolicyContext): SessionPolicyDocument {
  const p = partitionOf(ctx);
  return doc([
    { Effect: "Allow", Action: READ_ACTIONS, Resource: "*" },
    {
      Effect: "Allow",
      Action: ["sns:GetTopicAttributes", "sns:GetSubscriptionAttributes", "sns:ListTagsForResource", "sns:ListSubscriptionsByTopic", "eks:Describe*", "eks:List*"],
      Resource: [`arn:${p}:sns:*:${ctx.accountId}:zenith-*`, `arn:${p}:eks:*:${ctx.accountId}:cluster/zenith-*`,
        `arn:${p}:eks:*:${ctx.accountId}:nodegroup/zenith-*/*/*`, `arn:${p}:eks:*:${ctx.accountId}:addon/zenith-*/*/*`],
    },
    {
      // Lambda and CodeBuild reads return environment variables: Zenith-named resources only (the observe role matches;
      // lambda:ListFunctions is deliberately absent, it needs AllowAccountDiscovery and no session policy enables it).
      Effect: "Allow",
      Action: "lambda:GetFunctionConfiguration",
      Resource: `arn:${p}:lambda:*:${ctx.accountId}:function:zenith-*`,
    },
    {
      Effect: "Allow",
      Action: ["codebuild:BatchGetProjects", "codebuild:BatchGetBuilds"],
      Resource: `arn:${p}:codebuild:*:${ctx.accountId}:project/zenith-*`,
    },
    {
      // Image manifests: match an image index digest to the platform digest ECS reports.
      Effect: "Allow",
      Action: "ecr:BatchGetImage",
      Resource: `arn:${p}:ecr:*:${ctx.accountId}:repository/zenith-*`,
    },
    {
      Effect: "Allow",
      Action: ["s3:GetBucket*", "s3:ListBucket", "s3:GetEncryptionConfiguration"],
      Resource: `arn:${p}:s3:::zenith-*`,
    },
    {
      Effect: "Allow",
      Action: ["iam:GetRole", "iam:GetRolePolicy", "iam:ListRolePolicies", "iam:ListAttachedRolePolicies", "iam:ListRoleTags"],
      Resource: `arn:${p}:iam::${ctx.accountId}:role/zenith-*`,
    },
  ]);
}

function metricsPolicy(): SessionPolicyDocument {
  return doc([
    {
      Effect: "Allow",
      Action: [
        "cloudwatch:GetMetricData",
        "cloudwatch:GetMetricStatistics",
        "cloudwatch:ListMetrics",
        "cloudwatch:DescribeAlarms",
        "cloudwatch:DescribeAlarmHistory",
      ],
      Resource: "*",
    },
  ]);
}

/** Log-group name prefixes that belong to one environment (see `naming.ts`). */
export function logGroupPrefixes(environmentId: string): string[] {
  const name = environmentName(environmentId);
  return [`/zenith/${environmentId}/`, `/aws/ecs/${name}-`, `/aws/lambda/${name}-`, `/aws/codebuild/${name}-`];
}

/** Runtime log groups (`cloudwatch-log-group.ts`). A name prefix only: always pair it with the environment tag. */
export const runtimeLogGroupPrefix = (environmentId: string): string => `/zenith/${environmentName(environmentId)}-`;

const LOG_READS = ["logs:FilterLogEvents", "logs:GetLogEvents", "logs:StartQuery", "logs:DescribeLogStreams"];

function logsPolicy(ctx: SessionPolicyContext): SessionPolicyDocument {
  const env = requireEnvironment(ctx, "logs.read");
  const groups = (prefix: string) => `arn:${partitionOf(ctx)}:logs:${ctx.region}:${ctx.accountId}:log-group:${prefix}*`;
  return doc([
    { Effect: "Allow", Action: LOG_READS, Resource: logGroupPrefixes(env).map(groups) },
    {
      Effect: "Allow",
      Action: LOG_READS,
      Resource: groups(runtimeLogGroupPrefix(env)),
      Condition: { StringEquals: { [`aws:ResourceTag/${TAG_ENVIRONMENT}`]: env } },
    },
    { Effect: "Allow", Action: ["logs:GetQueryResults", "logs:StopQuery", "logs:DescribeQueries"], Resource: "*" },
  ]);
}

function ecsServicePolicy(ctx: SessionPolicyContext, capabilityName: string): SessionPolicyDocument {
  const env = requireEnvironment(ctx, capabilityName);
  const p = partitionOf(ctx);
  const cluster = environmentName(env);
  return doc([
    {
      Effect: "Allow",
      Action: ["ecs:UpdateService", "ecs:DescribeServices"],
      Resource: `arn:${p}:ecs:${ctx.region}:${ctx.accountId}:service/${cluster}/*`,
      Condition: { StringEquals: { [`aws:ResourceTag/${TAG_ENVIRONMENT}`]: env } },
    },
    {
      Effect: "Allow",
      Action: "ecs:DescribeClusters",
      Resource: `arn:${p}:ecs:${ctx.region}:${ctx.accountId}:cluster/${cluster}`,
    },
  ]);
}

function snapshotPolicy(ctx: SessionPolicyContext): SessionPolicyDocument {
  const env = requireEnvironment(ctx, "database.snapshot");
  const p = partitionOf(ctx);
  const base = `arn:${p}:rds:${ctx.region}:${ctx.accountId}`;
  const name = environmentName(env);
  return doc([
    {
      Effect: "Allow",
      Action: ["rds:CreateDBSnapshot", "rds:CreateDBClusterSnapshot", "rds:AddTagsToResource"],
      Resource: [
        `${base}:db:${name}-*`,
        `${base}:cluster:${name}-*`,
        `${base}:snapshot:${name}-*`,
        `${base}:cluster-snapshot:${name}-*`,
      ],
    },
    {
      Effect: "Allow",
      Action: ["rds:DescribeDBSnapshots", "rds:DescribeDBClusterSnapshots", "rds:DescribeDBInstances", "rds:DescribeDBClusters"],
      Resource: "*",
    },
  ]);
}

/**
 * Calls that change, delete or retag the resource they name. Each is evaluated against that resource (not a parent it
 * refers to), so denying them for another environment's tag cannot block work on this environment's own resources.
 */
const CHANGE_ACTIONS = [
  "acm:*Tags*", "acm:Delete*", "acm:Update*",
  "cloudfront:Delete*", "cloudfront:*agResource", "cloudfront:Update*",
  "codebuild:Delete*", "codebuild:StopBuild", "codebuild:Update*",
  "ec2:*Tags", "ec2:Delete*", "ec2:ModifyInstance*", "ec2:ModifySubnet*", "ec2:ModifyVolume*", "ec2:ModifyVpcAttribute", "ec2:StopInstances", "ec2:TerminateInstances",
  "ecr:Delete*", "ecr:PutImage*", "ecr:PutLifecycle*", "ecr:SetRepositoryPolicy", "ecr:*agResource",
  "ecs:Delete*", "ecs:PutCluster*", "ecs:StopTask", "ecs:*agResource", "ecs:Update*",
  "eks:Delete*", "eks:*agResource", "eks:Update*",
  "elasticache:*Tags*", "elasticache:Delete*", "elasticache:Modify*",
  "elasticloadbalancing:*Tags", "elasticloadbalancing:Delete*", "elasticloadbalancing:Modify*", "elasticloadbalancing:Set*",
  "events:Delete*", "events:DisableRule", "events:Put*", "events:Remove*", "events:*agResource",
  "iam:Attach*", "iam:Delete*", "iam:Detach*", "iam:Put*", "iam:Tag*", "iam:Untag*", "iam:Update*",
  "kms:Disable*", "kms:Schedule*", "kms:*agResource", "kms:Update*",
  "lambda:Delete*", "lambda:Put*", "lambda:*agResource", "lambda:Update*",
  "logs:Delete*", "logs:PutRetention*", "logs:*agResource",
  "rds:*Tags*", "rds:Delete*", "rds:Modify*", "rds:Reboot*", "rds:Stop*",
  "secretsmanager:Delete*", "secretsmanager:Put*", "secretsmanager:*agResource", "secretsmanager:Update*",
  "sns:Delete*", "sns:Set*", "sns:*agResource",
  "sqs:Delete*", "sqs:Set*", "sqs:*agQueue",
  "ssm:*Tags*", "ssm:Delete*", "ssm:Put*",
];

function environmentGuard(ctx: SessionPolicyContext, capabilityName: string): SessionPolicyDocument {
  const env = requireEnvironment(ctx, capabilityName);
  // A negated operator also matches when the key is absent, so `Null: false` limits each Deny to requests that carry it.
  const otherEnvironment = (key: string) => ({ StringNotEquals: { [key]: env }, Null: { [key]: "false" } });
  return doc([
    { Effect: "Allow", Action: "*", Resource: "*" },
    { Effect: "Deny", Action: CHANGE_ACTIONS, Resource: "*", Condition: otherEnvironment(`aws:ResourceTag/${TAG_ENVIRONMENT}`) },
    { Effect: "Deny", Action: "*", Resource: "*", Condition: otherEnvironment(`aws:RequestTag/${TAG_ENVIRONMENT}`) },
  ]);
}

const GUARDED = ["infrastructure.apply", "infrastructure.destroy", "deployment.deploy", "deployment.rollback", "drift.repair"];

/** Capabilities that need `ctx.environmentId`. */
const ENVIRONMENT_SCOPED = new Set(["logs.read", "service.restart", "service.scale", "database.snapshot", ...GUARDED]);

export const sessionPolicyNeedsEnvironment = (capabilityName: string): boolean => ENVIRONMENT_SCOPED.has(capabilityName);

/**
 * The narrowing policy for a capability, or `undefined` when the role's own
 * policy is the control (see the module comment). Throws `SessionPolicyError`
 * for an unknown capability or missing/unsafe environment id.
 */
export function sessionPolicyFor(capabilityName: string, ctx: SessionPolicyContext): SessionPolicyDocument | undefined {
  if (!isCapability(capabilityName)) throw new SessionPolicyError(`Unknown capability "${capabilityName}".`);
  switch (capabilityName) {
    case "infrastructure.observe":
    case "topology.read":
    case "firewall.inspect":
      return observePolicy(ctx);
    case "metrics.read":
      return metricsPolicy();
    case "logs.read":
      return logsPolicy(ctx);
    case "service.restart":
    case "service.scale":
      return ecsServicePolicy(ctx, capabilityName);
    case "database.snapshot":
      return snapshotPolicy(ctx);
    case "infrastructure.apply":
    case "infrastructure.destroy":
    case "deployment.deploy":
    case "deployment.rollback":
    case "drift.repair":
      return environmentGuard(ctx, capabilityName);
    default:
      return undefined;
  }
}
