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
 *  - `logs.read`: log-group ARN prefixes for ONE environment. A group matched
 *    by a `zenith-<env>-` name must also carry this environment's tag, because
 *    `app` is a name prefix of `app-2`. The query-result
 *    calls (`GetQueryResults`, `StopQuery`, `DescribeQueries`) accept only
 *    `Resource: "*"` in IAM; query ids are unguessable and only the caller that
 *    started a query has one, which is the accepted residual.
 *  - `service.restart` / `service.scale`: `ecs:UpdateService` on services in the
 *    environment's clusters (`zenith-<env>-<service>`, one per service),
 *    additionally requiring the exact `zenith:environment` tag. IAM cannot restrict WHICH parameters
 *    UpdateService is called with (a force-new-deployment restart versus a
 *    task-definition change) — the driver only sends what it should; this
 *    policy bounds the blast radius to one environment's services.
 *  - `database.snapshot`: create/tag snapshots named `zenith-<env>-*` of DBs
 *    and clusters named `zenith-<env>-*` that carry this environment's tag; a
 *    snapshot must be created with that tag.
 *  - `infrastructure.apply`/`destroy`, `deployment.deploy`/`rollback` and
 *    `drift.repair`: an environment guard. Tofu applies use about 250 actions,
 *    far more than 2,048 characters can list, so the guard allows what the
 *    role allows and denies two things: every action on a resource tagged for
 *    ANOTHER environment except the short list `ALLOWED_ON_OTHERS`, and
 *    creating or tagging anything as another environment. What it does not do:
 *      - reduce which actions the session may use; the deploy role (tag- and
 *        name-conditioned, permission-boundary-enforced) stays that control;
 *      - protect resources without a `zenith:environment` tag, or services
 *        that do not send `aws:ResourceTag` to IAM (S3 buckets, for example);
 *      - block creating a subnet, security group, instance or similar inside a
 *        VPC of another environment, because environments may share a network.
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

/** The exact tag every name pattern below is paired with: `zenith-app-` also matches the names of an environment `app-2`. */
const taggedFor = (env: string) => ({ StringEquals: { [`aws:ResourceTag/${TAG_ENVIRONMENT}`]: env } });

/**
 * Log-group name prefixes of one environment (see `naming.ts`). Only the first ends in a delimiter that no environment id
 * contains; pair the others with the environment tag.
 */
export function logGroupPrefixes(environmentId: string): string[] {
  const name = environmentName(environmentId);
  return [`/zenith/${environmentId}/`, `/aws/ecs/${name}-`, `/aws/lambda/${name}-`, `/aws/codebuild/${name}-`];
}

/** Runtime log groups (`cloudwatch-log-group.ts`). A name prefix only: always pair it with the environment tag. */
export const runtimeLogGroupPrefix = (environmentId: string): string => `/zenith/${environmentName(environmentId)}-`;

const LOG_READS = ["logs:FilterLogEvents", "logs:GetLogEvents", "logs:StartQuery", "logs:DescribeLogStreams"];

function logsPolicy(ctx: SessionPolicyContext): SessionPolicyDocument {
  const env = requireEnvironment(ctx, "logs.read");
  const [ownFolder, ...named] = logGroupPrefixes(env);
  const groups = (prefix: string) => `arn:${partitionOf(ctx)}:logs:${ctx.region}:${ctx.accountId}:log-group:${prefix}*`;
  return doc([
    { Effect: "Allow", Action: LOG_READS, Resource: groups(ownFolder) },
    { Effect: "Allow", Action: LOG_READS, Resource: [...named, runtimeLogGroupPrefix(env)].map(groups), Condition: taggedFor(env) },
    { Effect: "Allow", Action: ["logs:GetQueryResults", "logs:StopQuery", "logs:DescribeQueries"], Resource: "*" },
  ]);
}

function ecsServicePolicy(ctx: SessionPolicyContext, capabilityName: string): SessionPolicyDocument {
  const env = requireEnvironment(ctx, capabilityName);
  const p = partitionOf(ctx);
  const clusters = `${environmentName(env)}-*`; // one cluster per service: zenith-<env>-<service>
  return doc([
    {
      Effect: "Allow",
      Action: ["ecs:UpdateService", "ecs:DescribeServices"],
      Resource: `arn:${p}:ecs:${ctx.region}:${ctx.accountId}:service/${clusters}/*`,
      Condition: taggedFor(env),
    },
    {
      Effect: "Allow",
      Action: "ecs:DescribeClusters",
      Resource: `arn:${p}:ecs:${ctx.region}:${ctx.accountId}:cluster/${clusters}`,
      Condition: taggedFor(env),
    },
  ]);
}

const CREATE_SNAPSHOT = ["rds:CreateDBSnapshot", "rds:CreateDBClusterSnapshot"];

function snapshotPolicy(ctx: SessionPolicyContext): SessionPolicyDocument {
  const env = requireEnvironment(ctx, "database.snapshot");
  const p = partitionOf(ctx);
  const base = `arn:${p}:rds:${ctx.region}:${ctx.accountId}`;
  const name = environmentName(env);
  return doc([
    { Effect: "Allow", Action: CREATE_SNAPSHOT, Resource: [`${base}:db:${name}-*`, `${base}:cluster:${name}-*`], Condition: taggedFor(env) },
    {
      // A new snapshot has no tags yet, so the tag it is created with decides. An existing one must already be this environment's.
      Effect: "Allow",
      Action: [...CREATE_SNAPSHOT, "rds:AddTagsToResource"],
      Resource: [`${base}:snapshot:${name}-*`, `${base}:cluster-snapshot:${name}-*`],
      Condition: { StringEquals: { [`aws:RequestTag/${TAG_ENVIRONMENT}`]: env }, StringEqualsIfExists: { [`aws:ResourceTag/${TAG_ENVIRONMENT}`]: env } },
    },
    {
      Effect: "Allow",
      Action: ["rds:DescribeDBSnapshots", "rds:DescribeDBClusterSnapshots", "rds:DescribeDBInstances", "rds:DescribeDBClusters"],
      Resource: "*",
    },
  ]);
}

/**
 * What an apply or deploy session may still do to a resource tagged for ANOTHER environment. Every other action is
 * denied there, so an action the deploy role gains later is guarded without a change here. Two kinds are listed:
 * metadata reads (never log lines, parameter values, function settings or objects), and calls that create something new
 * inside a network, or use a key, that environments may share. The test over the deploy role's own actions
 * (tests/credentials/environment-guard.test.ts) holds the written list of the second kind.
 */
const METADATA_READS: Readonly<Record<string, readonly string[]>> = {
  acm: ["Describe*", "List*"], autoscaling: ["Describe*"], cloudfront: ["Get*"], cloudwatch: ["Describe*", "Get*", "List*"],
  codebuild: ["List*"], ec2: ["Describe*", "Get*"], ecr: ["BatchGetImage", "Describe*", "Get*", "List*"], ecs: ["Describe*", "List*"],
  eks: ["Describe*", "List*"], elasticache: ["Describe*", "List*"], elasticloadbalancing: ["Describe*"], events: ["Describe*", "List*"],
  iam: ["Get*", "List*"], kms: ["Describe*", "Get*", "List*"], lambda: ["List*"], logs: ["Describe*", "List*"], rds: ["Describe*", "List*"],
  secretsmanager: ["Describe*", "GetResourcePolicy"], sns: ["Get*", "List*"], sqs: ["Get*", "List*"], ssm: ["Describe*", "List*"],
};
const SHARED_PARENT_ACTIONS = [
  "ec2:CreateFlowLogs", "ec2:CreateNatGateway", "ec2:CreateNetworkAcl", "ec2:CreateRouteTable", "ec2:CreateSecurityGroup", "ec2:CreateSubnet",
  "ec2:CreateVpcEndpoint", "ec2:RunInstances", "kms:Decrypt", "kms:GenerateDataKey",
];
const ALLOWED_ON_OTHERS = [...Object.entries(METADATA_READS).flatMap(([service, verbs]) => verbs.map((verb) => `${service}:${verb}`)), ...SHARED_PARENT_ACTIONS];

function environmentGuard(ctx: SessionPolicyContext, capabilityName: string): SessionPolicyDocument {
  const env = requireEnvironment(ctx, capabilityName);
  // A negated operator also matches when the key is absent, so `Null: false` limits each Deny to requests that carry it.
  const otherEnvironment = (key: string) => ({ StringNotEquals: { [key]: env }, Null: { [key]: "false" } });
  return doc([
    { Effect: "Allow", Action: "*", Resource: "*" },
    { Effect: "Deny", NotAction: ALLOWED_ON_OTHERS, Resource: "*", Condition: otherEnvironment(`aws:ResourceTag/${TAG_ENVIRONMENT}`) },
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
