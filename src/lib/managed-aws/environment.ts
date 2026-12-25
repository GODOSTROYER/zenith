/**
 * The AWS resources of one managed environment: create or confirm, then read back.
 *
 * Everything is found by a derived name and must carry this environment's `zenith:key` tag. An object that exists with a
 * different owner, boundary, trust or rule is refused, never adopted or overwritten.
 */
import { CreateLogGroupCommand, CloudWatchLogsClient, DescribeLogGroupsCommand, PutRetentionPolicyCommand } from "@aws-sdk/client-cloudwatch-logs";
import { AuthorizeSecurityGroupEgressCommand, AuthorizeSecurityGroupIngressCommand, CreateSecurityGroupCommand, DescribeSecurityGroupRulesCommand, DescribeSecurityGroupsCommand, EC2Client, RevokeSecurityGroupEgressCommand, RevokeSecurityGroupIngressCommand, type SecurityGroup, type SecurityGroupRule } from "@aws-sdk/client-ec2";
import { CreateRepositoryCommand, DescribeRepositoriesCommand, ECRClient, PutLifecyclePolicyCommand } from "@aws-sdk/client-ecr";
import { CreateClusterCommand, CreateServiceCommand, DescribeServicesCommand, DescribeTaskDefinitionCommand, DescribeTasksCommand, ECSClient, ListTasksCommand, RegisterTaskDefinitionCommand, UpdateServiceCommand, type Service, type TaskDefinition } from "@aws-sdk/client-ecs";
import { CreateTargetGroupCommand, DescribeTagsCommand, DescribeTargetGroupsCommand, ElasticLoadBalancingV2Client, ModifyTargetGroupCommand, type TargetGroup } from "@aws-sdk/client-elastic-load-balancing-v2";
import { CreateRoleCommand, GetRoleCommand, GetRolePolicyCommand, IAMClient, ListAttachedRolePoliciesCommand, ListRolePoliciesCommand, PutRolePolicyCommand } from "@aws-sdk/client-iam";
import { CreateSecretCommand, PutSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { digest } from "@/lib/controlplane/digest";
import { fargateSize } from "@/lib/providers/aws/drivers/compute/support/fargate";
import { absentOn, isAwsError, pause } from "./aws-errors";
import { ManagedAwsError } from "./errors";
import { MANAGED_ROLE_PATH, TAG_KEY } from "./names";
import { managedArns } from "./policies";
import type { ManagedOperation } from "./session";
import type { ManagedAwsTarget } from "./target";

const INLINE_POLICY = "zenith-managed";
const LOG_RETENTION_DAYS = 14;
const MAX_REPLICAS = 2;
const TAG_OPERATION = "zenith:operation";
export const FALLBACK_USER = "10001:10001";

export interface ManagedServiceSpec {
  /** `<workload registry>/zenith-managed/<key>@sha256:…`, from a publish receipt */
  image: string;
  /** user the image config declares; empty or root runs as a fixed unprivileged user instead */
  imageUser?: string;
  port: number;
  healthPath: string;
  vcpu: number;
  memoryMb: number;
  replicas: number;
  environment: Readonly<Record<string, string>>;
  /** exact versions, so a rollback runs with the values it was reviewed with */
  secrets: ReadonlyArray<{ name: string; arn: string; versionId: string }>;
}

const conflict = (what: string): never => { throw new ManagedAwsError("ownership_conflict", `${what} exists with an unexpected owner or configuration; it was not changed.`); };
const ecsTags = (tags: Readonly<Record<string, string>>) => Object.entries(tags).map(([key, value]) => ({ key, value }));
const upperTags = (tags: Readonly<Record<string, string>>) => Object.entries(tags).map(([Key, Value]) => ({ Key, Value }));

/* --------------------------------- identity ------------------------------- */

const statement = (Action: string[], Resource: string | string[], Condition?: object) => ({ Effect: "Allow", Action, Resource, ...(Condition ? { Condition } : {}) });

export function executionTrust(target: ManagedAwsTarget): object {
  const { region, workloadAccountId: a } = target.config;
  return { Version: "2012-10-17", Statement: [{ Effect: "Allow", Principal: { Service: "ecs-tasks.amazonaws.com" }, Action: "sts:AssumeRole",
    Condition: { StringEquals: { "aws:SourceAccount": a }, ArnLike: { "aws:SourceArn": `arn:aws:ecs:${region}:${a}:*` } } }] };
}

const PULL = ["ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"];
const WRITE_LOG = ["logs:CreateLogStream", "logs:PutLogEvents"];

export function runRolePolicy(target: ManagedAwsTarget): object {
  const a = managedArns(target);
  return { Version: "2012-10-17", Statement: [statement(["ecr:GetAuthorizationToken"], "*"), statement(PULL, a.repository), statement(WRITE_LOG, `${a.logGroups[0]}:*`), statement(["secretsmanager:GetSecretValue"], a.secrets)] };
}

/** The builder's execution role: pull the builder image, write the build log. No source, registry write or secret. */
export function buildRolePolicy(target: ManagedAwsTarget): object {
  const a = managedArns(target), t = target.config;
  const builderRepository = t.builderImage.slice(t.builderImage.indexOf("/") + 1, t.builderImage.indexOf("@"));
  return { Version: "2012-10-17", Statement: [statement(["ecr:GetAuthorizationToken"], "*"), statement(PULL, `arn:aws:ecr:${t.region}:${t.workloadAccountId}:repository/${builderRepository}`), statement(WRITE_LOG, `${a.logGroups[1]}:*`)] };
}

const decoded = (doc: string | undefined): unknown => { try { return JSON.parse(decodeURIComponent(doc ?? "")); } catch { return undefined; } };

export async function ensureIdentity(op: ManagedOperation): Promise<void> {
  const { target } = op, n = target.names, a = managedArns(target);
  await op.step("identity", async session => {
    const iam = session.client(IAMClient);
    for (const r of [
      { name: n.runRole, arn: a.runRole, boundary: target.config.runBoundaryArn, policy: runRolePolicy(target) },
      { name: n.buildRole, arn: a.buildRole, boundary: target.config.buildBoundaryArn, policy: buildRolePolicy(target) },
    ]) {
      const read = () => absentOn(["NoSuchEntityException", "NoSuchEntity"], async () => (await iam.send(new GetRoleCommand({ RoleName: r.name }))).Role);
      let role = await read();
      if (!role) {
        await iam.send(new CreateRoleCommand({ RoleName: r.name, Path: MANAGED_ROLE_PATH, AssumeRolePolicyDocument: JSON.stringify(executionTrust(target)), PermissionsBoundary: r.boundary, MaxSessionDuration: 3600, Tags: upperTags(target.tags) }));
        role = await read();
      }
      const owner = role?.Tags?.find(t => t.Key === TAG_KEY)?.Value;
      if (!role || role.Arn !== r.arn || owner !== n.key || role.PermissionsBoundary?.PermissionsBoundaryArn !== r.boundary || digest(decoded(role.AssumeRolePolicyDocument)) !== digest(executionTrust(target))) conflict("An execution role");
      await iam.send(new PutRolePolicyCommand({ RoleName: r.name, PolicyName: INLINE_POLICY, PolicyDocument: JSON.stringify(r.policy) }));
      const [inline, attached, stored] = await Promise.all([
        iam.send(new ListRolePoliciesCommand({ RoleName: r.name })), iam.send(new ListAttachedRolePoliciesCommand({ RoleName: r.name })), iam.send(new GetRolePolicyCommand({ RoleName: r.name, PolicyName: INLINE_POLICY })),
      ]);
      if (inline.IsTruncated || inline.PolicyNames?.join() !== INLINE_POLICY || attached.IsTruncated || attached.AttachedPolicies?.length || digest(decoded(stored.PolicyDocument)) !== digest(r.policy)) conflict("An execution role policy");
    }
  });
}

/* ----------------------------------- data --------------------------------- */

export async function ensureData(op: ManagedOperation): Promise<void> {
  const { target } = op, n = target.names;
  await op.step("data", async session => {
    const ecr = session.client(ECRClient);
    const describe = () => absentOn(["RepositoryNotFoundException"], async () => (await ecr.send(new DescribeRepositoriesCommand({ repositoryNames: [n.repository] }))).repositories?.[0]);
    if (!(await describe())) {
      await ecr.send(new CreateRepositoryCommand({ repositoryName: n.repository, imageTagMutability: "IMMUTABLE", imageScanningConfiguration: { scanOnPush: true }, encryptionConfiguration: { encryptionType: "AES256" }, tags: upperTags(target.tags) }));
    }
    const repository = await describe();
    if (repository?.repositoryName !== n.repository || repository.registryId !== target.config.workloadAccountId || repository.imageTagMutability !== "IMMUTABLE") conflict("The image repository");
    await ecr.send(new PutLifecyclePolicyCommand({ repositoryName: n.repository, lifecyclePolicyText: JSON.stringify({ rules: [{ rulePriority: 1, description: "Keep recent releases for rollback", selection: { tagStatus: "any", countType: "imageCountMoreThan", countNumber: 50 }, action: { type: "expire" } }] }) }));
    const logs = session.client(CloudWatchLogsClient);
    for (const logGroupName of [n.appLogGroup, n.buildLogGroup]) {
      const find = async () => (await logs.send(new DescribeLogGroupsCommand({ logGroupNamePrefix: logGroupName }))).logGroups?.find(g => g.logGroupName === logGroupName);
      if (!(await find())) await logs.send(new CreateLogGroupCommand({ logGroupName, tags: { ...target.tags } })).catch(e => { if (!isAwsError(e, "ResourceAlreadyExistsException")) throw e; });
      await logs.send(new PutRetentionPolicyCommand({ logGroupName, retentionInDays: LOG_RETENTION_DAYS }));
      if ((await find())?.retentionInDays !== LOG_RETENTION_DAYS) throw new ManagedAwsError("readback_failed", "A log group could not be confirmed.");
    }
  });
}

/* --------------------------------- network -------------------------------- */

export async function findSecurityGroup(ec2: EC2Client, target: ManagedAwsTarget): Promise<SecurityGroup | undefined> {
  const found = (await ec2.send(new DescribeSecurityGroupsCommand({ Filters: [{ Name: "vpc-id", Values: [target.config.vpcId] }, { Name: "group-name", Values: [target.names.securityGroup] }] }))).SecurityGroups ?? [];
  if (found.length > 1) conflict("The security group");
  const [group] = found;
  if (group && (group.VpcId !== target.config.vpcId || group.GroupName !== target.names.securityGroup || group.Tags?.find(t => t.Key === TAG_KEY)?.Value !== target.names.key)) conflict("The security group");
  return group;
}

export async function findTargetGroups(elb: ElasticLoadBalancingV2Client, target: ManagedAwsTarget): Promise<TargetGroup[]> {
  const out: TargetGroup[] = [];
  let Marker: string | undefined;
  do {
    const page = await elb.send(new DescribeTargetGroupsCommand({ PageSize: 400, Marker }));
    // The call cannot be scoped to one environment; everything that is not ours by exact name is dropped here.
    out.push(...(page.TargetGroups ?? []).filter(g => new RegExp(`^${target.names.key}-p\\d{1,5}$`).test(g.TargetGroupName ?? "")));
    Marker = page.NextMarker;
  } while (Marker);
  return out;
}

/** The only four facts a rule may state, in a comparable form. */
function ruleKey(r: SecurityGroupRule): string {
  const peers = [r.ReferencedGroupInfo?.GroupId, r.PrefixListId, r.CidrIpv4, r.CidrIpv6].filter(Boolean);
  return `${r.IsEgress ? "out" : "in"} ${r.IpProtocol} ${r.FromPort ?? "-"}-${r.ToPort ?? "-"} ${peers.join("+")}`;
}

export function expectedRules(target: ManagedAwsTarget, port: number): string[] {
  const t = target.config;
  return [`in tcp ${port}-${port} ${t.loadBalancerSecurityGroupId}`, `out tcp 443-443 ${t.endpointSecurityGroupId}`, `out tcp 443-443 ${t.s3PrefixListId}`].sort();
}

async function readRules(ec2: EC2Client, groupId: string): Promise<SecurityGroupRule[]> {
  const out: SecurityGroupRule[] = [];
  let NextToken: string | undefined;
  do {
    const page = await ec2.send(new DescribeSecurityGroupRulesCommand({ Filters: [{ Name: "group-id", Values: [groupId] }], NextToken }));
    out.push(...(page.SecurityGroupRules ?? []));
    NextToken = page.NextToken;
  } while (NextToken);
  return out;
}

export async function ensureNetwork(op: ManagedOperation, spec: Pick<ManagedServiceSpec, "port" | "healthPath">): Promise<{ securityGroupId: string; targetGroupArn: string }> {
  const { target } = op, t = target.config, n = target.names;
  assertHttp(spec);
  return op.step("network", async session => {
    const ec2 = session.client(EC2Client);
    let group = await findSecurityGroup(ec2, target);
    if (!group) {
      await ec2.send(new CreateSecurityGroupCommand({ GroupName: n.securityGroup, VpcId: t.vpcId, Description: "One Zenith managed environment", TagSpecifications: [{ ResourceType: "security-group", Tags: upperTags(target.tags) }] }));
      group = await findSecurityGroup(ec2, target);
    }
    const securityGroupId = group?.GroupId;
    if (!securityGroupId) throw new ManagedAwsError("readback_failed", "The security group could not be confirmed.");
    const want = expectedRules(target, spec.port);
    const before = await readRules(ec2, securityGroupId);
    for (const r of before) {
      const key = ruleKey(r);
      if (want.includes(key)) continue;
      // Two rules may be replaced: AWS's own allow-all egress on a new group, and our load balancer rule for an older port.
      if (key === "out -1 -1--1 0.0.0.0/0" || key === "out -1 -1--1 ::/0" || key === "out -1 --- 0.0.0.0/0") await ec2.send(new RevokeSecurityGroupEgressCommand({ GroupId: securityGroupId, SecurityGroupRuleIds: [r.SecurityGroupRuleId!] }));
      else if (/^in tcp (\d+)-\1 /.test(key) && key.endsWith(` ${t.loadBalancerSecurityGroupId}`)) await ec2.send(new RevokeSecurityGroupIngressCommand({ GroupId: securityGroupId, SecurityGroupRuleIds: [r.SecurityGroupRuleId!] }));
      else conflict("A network rule");
    }
    const have = before.map(ruleKey);
    const tcp = (port: number, peer: object) => [{ IpProtocol: "tcp", FromPort: port, ToPort: port, ...peer }];
    if (!have.includes(`in tcp ${spec.port}-${spec.port} ${t.loadBalancerSecurityGroupId}`)) await ec2.send(new AuthorizeSecurityGroupIngressCommand({ GroupId: securityGroupId, IpPermissions: tcp(spec.port, { UserIdGroupPairs: [{ GroupId: t.loadBalancerSecurityGroupId }] }) }));
    if (!have.includes(`out tcp 443-443 ${t.endpointSecurityGroupId}`)) await ec2.send(new AuthorizeSecurityGroupEgressCommand({ GroupId: securityGroupId, IpPermissions: tcp(443, { UserIdGroupPairs: [{ GroupId: t.endpointSecurityGroupId }] }) }));
    if (!have.includes(`out tcp 443-443 ${t.s3PrefixListId}`)) await ec2.send(new AuthorizeSecurityGroupEgressCommand({ GroupId: securityGroupId, IpPermissions: tcp(443, { PrefixListIds: [{ PrefixListId: t.s3PrefixListId }] }) }));
    const after = (await readRules(ec2, securityGroupId)).map(ruleKey).sort();
    if (digest(after) !== digest(want)) throw new ManagedAwsError("readback_failed", "The environment's network rules are not exactly the expected ones, so nothing was deployed.");

    const elb = session.client(ElasticLoadBalancingV2Client);
    const name = n.targetGroup(spec.port);
    const find = async () => (await findTargetGroups(elb, target)).find(g => g.TargetGroupName === name);
    let tg = await find();
    if (!tg) {
      await elb.send(new CreateTargetGroupCommand({ Name: name, Protocol: "HTTP", Port: spec.port, VpcId: t.vpcId, TargetType: "ip", HealthCheckPath: spec.healthPath, HealthCheckIntervalSeconds: 15, HealthyThresholdCount: 2, UnhealthyThresholdCount: 3, Matcher: { HttpCode: "200-399" }, Tags: upperTags(target.tags) }));
      tg = await find();
    } else if (tg.HealthCheckPath !== spec.healthPath) {
      await assertTagged(elb, target, tg.TargetGroupArn);
      await elb.send(new ModifyTargetGroupCommand({ TargetGroupArn: tg.TargetGroupArn, HealthCheckPath: spec.healthPath }));
      tg = await find();
    }
    if (!tg?.TargetGroupArn || tg.VpcId !== t.vpcId || tg.Port !== spec.port || tg.Protocol !== "HTTP" || tg.TargetType !== "ip" || tg.HealthCheckPath !== spec.healthPath) conflict("The target group");
    await assertTagged(elb, target, tg!.TargetGroupArn);
    return { securityGroupId, targetGroupArn: tg!.TargetGroupArn! };
  });
}

export async function assertTagged(elb: ElasticLoadBalancingV2Client, target: ManagedAwsTarget, arn: string | undefined): Promise<void> {
  if (!arn) conflict("A load balancer resource");
  const tags = (await elb.send(new DescribeTagsCommand({ ResourceArns: [arn!] }))).TagDescriptions?.find(d => d.ResourceArn === arn)?.Tags;
  if (tags?.find(t => t.Key === TAG_KEY)?.Value !== target.names.key) conflict("A load balancer resource");
}

/* --------------------------------- workload ------------------------------- */

function assertHttp(spec: Pick<ManagedServiceSpec, "port" | "healthPath">): void {
  if (!Number.isInteger(spec.port) || spec.port < 1024 || spec.port > 65535) throw new ManagedAwsError("invalid_input", "Managed AWS services listen on a port from 1024 to 65535.");
  if (!/^\/[A-Za-z0-9_\-./~]{0,255}$/.test(spec.healthPath)) throw new ManagedAwsError("invalid_input", "The health path is not valid.");
}

const imagePrefix = (target: ManagedAwsTarget): string => `${target.config.workloadAccountId}.dkr.ecr.${target.config.region}.amazonaws.com/${target.names.repository}@`;
export const isOwnImage = (target: ManagedAwsTarget, image: string): boolean => image.startsWith(imagePrefix(target)) && /^sha256:[0-9a-f]{64}$/.test(image.slice(imagePrefix(target).length));

export function assertServiceSpec(target: ManagedAwsTarget, spec: ManagedServiceSpec): void {
  assertHttp(spec);
  const t = target.config;
  const prefix = `${t.workloadAccountId}.dkr.ecr.${t.region}.amazonaws.com/${target.names.repository}@`;
  if (!spec.image.startsWith(prefix) || !/^sha256:[0-9a-f]{64}$/.test(spec.image.slice(prefix.length))) throw new ManagedAwsError("invalid_input", "Managed AWS deploys only images from this environment's own repository, pinned by digest.");
  if (!Number.isInteger(spec.replicas) || spec.replicas < 0 || spec.replicas > MAX_REPLICAS) throw new ManagedAwsError("invalid_input", `Managed AWS runs at most ${MAX_REPLICAS} copies of a service.`);
  if (spec.vcpu > 1 || spec.memoryMb > 4096) throw new ManagedAwsError("invalid_input", "Managed AWS services are limited to 1 vCPU and 4 GB.");
  const names = [...Object.keys(spec.environment), ...spec.secrets.map(s => s.name)];
  if (names.length > 100 || new Set(names).size !== names.length || names.some(k => !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(k) || /^(AWS|ECS)_/.test(k))) throw new ManagedAwsError("invalid_input", "An environment variable name is duplicated, reserved or invalid.");
  const own = `arn:aws:secretsmanager:${t.region}:${t.workloadAccountId}:secret:${target.names.secretPrefix}`;
  if (spec.secrets.some(s => !s.arn.startsWith(own) || !/^[A-Za-z0-9_/-]{1,200}$/.test(s.arn.slice(own.length)) || !/^[A-Za-z0-9-]{32,64}$/.test(s.versionId))) throw new ManagedAwsError("invalid_input", "A secret does not belong to this environment or has no exact version.");
}

export const effectiveUser = (declared: string | undefined): string => {
  const user = (declared ?? "").trim();
  return user === "" || /^(root|0+)(:|$)/.test(user) || user.length > 64 || !/^[A-Za-z0-9_.-]+(:[A-Za-z0-9_.-]+)?$/.test(user) ? FALLBACK_USER : user;
};

export function appTaskDefinition(target: ManagedAwsTarget, spec: ManagedServiceSpec, operationId: string) {
  assertServiceSpec(target, spec);
  const size = fargateSize(spec.vcpu, spec.memoryMb), a = managedArns(target);
  return {
    family: target.names.appFamily,
    // No taskRoleArn, on purpose: app code gets no AWS identity.
    executionRoleArn: a.runRole,
    networkMode: "awsvpc" as const,
    requiresCompatibilities: ["FARGATE" as const],
    cpu: String(size.cpu), memory: String(size.memoryMb),
    runtimePlatform: { cpuArchitecture: "X86_64" as const, operatingSystemFamily: "LINUX" as const },
    containerDefinitions: [{
      name: "app", image: spec.image, essential: true, privileged: false, user: effectiveUser(spec.imageUser),
      portMappings: [{ containerPort: spec.port, protocol: "tcp" as const }],
      environment: Object.entries(spec.environment).sort(([x], [y]) => (x < y ? -1 : 1)).map(([name, value]) => ({ name, value })),
      secrets: spec.secrets.map(s => ({ name: s.name, valueFrom: `${s.arn}:::${s.versionId}` })),
      linuxParameters: { initProcessEnabled: true, capabilities: { drop: ["ALL"] } },
      logConfiguration: { logDriver: "awslogs" as const, options: { "awslogs-group": target.names.appLogGroup, "awslogs-region": target.config.region, "awslogs-stream-prefix": "app", mode: "non-blocking", "max-buffer-size": "4m" } },
    }],
    tags: ecsTags({ ...target.tags, [TAG_OPERATION]: operationId }),
  };
}

async function latest(ecs: ECSClient, family: string): Promise<{ td: TaskDefinition; operation?: string } | undefined> {
  return absentOn(["ClientException"], async () => {
    const r = await ecs.send(new DescribeTaskDefinitionCommand({ taskDefinition: family, include: ["TAGS"] }));
    return r.taskDefinition ? { td: r.taskDefinition, operation: r.tags?.find(t => t.key === TAG_OPERATION)?.value } : undefined;
  });
}

export async function describeManagedService(ecs: ECSClient, target: ManagedAwsTarget): Promise<Service | undefined> {
  const r = await absentOn(["ClusterNotFoundException"], () => ecs.send(new DescribeServicesCommand({ cluster: target.names.cluster, services: [target.names.service], include: ["TAGS"] })));
  const s = r?.services?.[0];
  if (!s || s.status === "INACTIVE") return undefined;
  if (s.tags?.find(t => t.key === TAG_KEY)?.value !== target.names.key) conflict("The service");
  return s;
}

/** Registers the revision and points the service at it. Safe to repeat for one operation. */
export async function deployWorkload(op: ManagedOperation, spec: ManagedServiceSpec, network: { securityGroupId: string; targetGroupArn: string }): Promise<{ taskDefinitionArn: string }> {
  const { target } = op, t = target.config, n = target.names;
  const definition = appTaskDefinition(target, spec, op.operationId);
  return op.step("workload", async session => {
    const ecs = session.client(ECSClient);
    await ecs.send(new CreateClusterCommand({ clusterName: n.cluster, tags: ecsTags(target.tags) }));
    const existing = await latest(ecs, n.appFamily);
    const same = existing?.operation === op.operationId && existing.td.containerDefinitions?.[0]?.image === spec.image;
    const taskDefinitionArn = same ? existing.td.taskDefinitionArn : (await ecs.send(new RegisterTaskDefinitionCommand(definition))).taskDefinition?.taskDefinitionArn;
    if (!taskDefinitionArn) throw new ManagedAwsError("readback_failed", "The task definition could not be confirmed.");
    const networkConfiguration = { awsvpcConfiguration: { subnets: t.appSubnetIds, securityGroups: [network.securityGroupId], assignPublicIp: "DISABLED" as const } };
    const loadBalancers = [{ targetGroupArn: network.targetGroupArn, containerName: "app", containerPort: spec.port }];
    const deploymentConfiguration = { minimumHealthyPercent: 100, maximumPercent: 200, deploymentCircuitBreaker: { enable: true, rollback: true } };
    if (await describeManagedService(ecs, target)) {
      await ecs.send(new UpdateServiceCommand({ cluster: n.cluster, service: n.service, taskDefinition: taskDefinitionArn, desiredCount: spec.replicas, networkConfiguration, loadBalancers, deploymentConfiguration, enableExecuteCommand: false }));
    } else {
      await ecs.send(new CreateServiceCommand({ cluster: n.cluster, serviceName: n.service, taskDefinition: taskDefinitionArn, desiredCount: spec.replicas, launchType: "FARGATE", networkConfiguration, loadBalancers, deploymentConfiguration, enableExecuteCommand: false, healthCheckGracePeriodSeconds: 60, propagateTags: "SERVICE", enableECSManagedTags: true, tags: ecsTags(target.tags), clientToken: digest([n.key, op.operationId]).slice(0, 32) }));
    }
    return { taskDefinitionArn };
  });
}

/* --------------------------------- readback ------------------------------- */

export interface ManagedServingState {
  state: "serving" | "rolling_out" | "failed" | "absent" | "drifted";
  /** digest every running task reports; set only when they all agree */
  runningDigest?: string;
  taskDefinitionArn?: string;
  problems: string[];
}

/** What is really running, from AWS. `serving` requires every task to report the expected image digest. */
export async function readServing(op: ManagedOperation, expected: { image: string; taskDefinitionArn: string }): Promise<ManagedServingState> {
  const { target } = op, t = target.config, a = managedArns(target);
  return op.step("observe", async session => {
    const ecs = session.client(ECSClient);
    const service = await describeManagedService(ecs, target);
    if (!service) return { state: "absent", problems: [] };
    const problems: string[] = [];
    const net = service.networkConfiguration?.awsvpcConfiguration;
    if (net?.assignPublicIp !== "DISABLED") problems.push("the service may assign public addresses");
    if (net?.securityGroups?.length !== 1) problems.push("the service has unexpected security groups");
    if (!net?.subnets?.length || net.subnets.some(s => !t.appSubnetIds.includes(s))) problems.push("the service runs in unexpected subnets");
    if (service.enableExecuteCommand) problems.push("remote shell is enabled");
    const failed = service.deployments?.some(d => d.status === "PRIMARY" && d.rolloutState === "FAILED");
    if (service.taskDefinition !== expected.taskDefinitionArn) {
      return { state: failed ? "failed" : "drifted", taskDefinitionArn: service.taskDefinition, problems: [...problems, "the service does not run the expected revision"] };
    }
    const { taskDefinition: td } = await ecs.send(new DescribeTaskDefinitionCommand({ taskDefinition: expected.taskDefinitionArn }));
    const c = td?.containerDefinitions?.[0];
    if (!td || td.taskRoleArn || td.executionRoleArn !== a.runRole || td.containerDefinitions?.length !== 1 || c?.image !== expected.image || c.privileged || c.linuxParameters?.capabilities?.drop?.join() !== "ALL" || c.linuxParameters.capabilities.add?.length || td.volumes?.length) problems.push("the task definition is not the expected one");
    const arns = (await ecs.send(new ListTasksCommand({ cluster: target.names.cluster, serviceName: target.names.service, desiredStatus: "RUNNING", maxResults: 100 }))).taskArns ?? [];
    const tasks = arns.length ? (await ecs.send(new DescribeTasksCommand({ cluster: target.names.cluster, tasks: arns }))).tasks ?? [] : [];
    const running = tasks.filter(x => x.lastStatus === "RUNNING" && x.taskDefinitionArn === expected.taskDefinitionArn);
    const digests = new Set(running.map(x => x.containers?.find(y => y.name === "app")?.imageDigest ?? ""));
    const want = expected.image.split("@")[1];
    if (running.length && (digests.size !== 1 || !digests.has(want))) problems.push("a running task reports another image");
    if (problems.length) return { state: "drifted", taskDefinitionArn: td?.taskDefinitionArn, problems };
    if (failed) return { state: "failed", taskDefinitionArn: td?.taskDefinitionArn, problems };
    const done = service.deployments?.length === 1 && service.deployments[0].rolloutState === "COMPLETED" && running.length === service.desiredCount && tasks.length === running.length && running.length > 0;
    return { state: done ? "serving" : "rolling_out", ...(running.length ? { runningDigest: want } : {}), taskDefinitionArn: td?.taskDefinitionArn, problems };
  });
}

export async function waitServing(op: ManagedOperation, expected: { image: string; taskDefinitionArn: string }, opts: { timeoutMs: number; pollMs?: number; signal?: AbortSignal; now?: () => number }): Promise<ManagedServingState> {
  const now = opts.now ?? Date.now, deadline = now() + opts.timeoutMs;
  for (;;) {
    const state = await readServing(op, expected);
    if (state.state !== "rolling_out" || now() >= deadline) return state;
    await pause(opts.pollMs ?? 10_000, opts.signal);
  }
}

export interface ManagedLiveState extends ManagedServingState { image?: string; targetGroupArn?: string; running: number; desired: number }

/** What the environment serves now, whichever release put it there. The caller compares the digest. */
export async function readLive(op: ManagedOperation): Promise<ManagedLiveState> {
  const { target } = op;
  const now = await op.step("observe", async session => {
    const ecs = session.client(ECSClient), service = await describeManagedService(ecs, target);
    if (!service?.taskDefinition) return undefined;
    const { taskDefinition: td } = await ecs.send(new DescribeTaskDefinitionCommand({ taskDefinition: service.taskDefinition }));
    return { arn: service.taskDefinition, image: td?.containerDefinitions?.[0]?.image ?? "", targetGroupArn: service.loadBalancers?.[0]?.targetGroupArn, running: service.runningCount ?? 0, desired: service.desiredCount ?? 0 };
  });
  if (!now) return { state: "absent", problems: [], running: 0, desired: 0 };
  const facts = { image: now.image, targetGroupArn: now.targetGroupArn, running: now.running, desired: now.desired };
  if (!isOwnImage(target, now.image)) return { state: "drifted", taskDefinitionArn: now.arn, problems: ["the service runs an image from outside its own repository"], ...facts };
  return { ...await readServing(op, { image: now.image, taskDefinitionArn: now.arn }), ...facts };
}

/* ---------------------------------- secrets ------------------------------- */

/** Writes one value and returns the exact version a deployment must reference. The value is never returned or logged. */
export async function writeManagedSecret(op: ManagedOperation, name: string, value: string, token: string): Promise<{ arn: string; versionId: string }> {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name) || !/^[A-Za-z0-9-]{32,64}$/.test(token)) throw new ManagedAwsError("invalid_input", "The secret name or request token is not valid.");
  const Name = `${op.target.names.secretPrefix}${name}`;
  return op.step("secret.write", async session => {
    const client = session.client(SecretsManagerClient);
    let out;
    try { out = await client.send(new CreateSecretCommand({ Name, SecretString: value, ClientRequestToken: token, Tags: upperTags(op.target.tags) })); }
    catch (e) {
      if (!isAwsError(e, "ResourceExistsException")) throw e;
      out = await client.send(new PutSecretValueCommand({ SecretId: Name, SecretString: value, ClientRequestToken: token }));
    }
    if (!out.ARN || !out.VersionId) throw new ManagedAwsError("readback_failed", "The secret version could not be confirmed.");
    return { arn: out.ARN, versionId: out.VersionId };
  });
}
