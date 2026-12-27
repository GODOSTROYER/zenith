/**
 * An in-memory AWS account that authorizes every call the way AWS documents it: the session policy AND the operator
 * role's policies must both allow each action on each resource, with the session tags as principal tags.
 *
 * This is a model, not AWS. It proves that the policies written here agree with the calls written here and keep two
 * environments apart; it does not prove how the real services behave.
 */
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import type { AssumeRoleCommandInput } from "@aws-sdk/client-sts";
import type { ManagedSessionDeps } from "@/lib/managed-aws/session";
import { decide, type Context } from "./iam";
import { operatorPolicies, REGION, TARGET, WORKLOAD } from "./config";

/* eslint-disable @typescript-eslint/no-explicit-any -- command inputs of eight SDK clients */
type Any = any;
type Tags = Record<string, string>;
interface Session { policy: { Statement: Record<string, unknown>[] }; tags: Tags; duration?: number }

const fail = (name: string): never => { throw Object.assign(new Error(name), { name }); };
const tagMap = (t: Any): Tags => Array.isArray(t) ? Object.fromEntries(t.map((x: Any) => [x.Key ?? x.key, x.Value ?? x.value])) : { ...(t ?? {}) };
const upper = (t: Tags) => Object.entries(t).map(([Key, Value]) => ({ Key, Value }));
const lower = (t: Tags) => Object.entries(t).map(([key, value]) => ({ key, value }));
const req = (t: Tags): Context => Object.fromEntries(Object.entries(t).map(([k, v]) => [`aws:RequestTag/${k}`, v]));
const res = (t: Tags): Context => Object.fromEntries(Object.entries(t).map(([k, v]) => [`aws:ResourceTag/${k}`, v]));
const at = (service: string, resource: string) => `arn:aws:${service}:${REGION}:${WORKLOAD}:${resource}`;

export class FakeAccount {
  roles = new Map<string, Any>(); repositories = new Map<string, Any>(); logs = new Map<string, Any>(); groups = new Map<string, Any>();
  targetGroups = new Map<string, Any>(); rules = new Map<string, Any>(); clusters = new Map<string, Any>(); definitions = new Map<string, Any>();
  services = new Map<string, Any>(); tasks = new Map<string, Any>(); secrets = new Map<string, Any>(); objects = new Map<string, Buffer>();
  defaultAction: Any = [{ Type: "fixed-response", FixedResponseConfig: { StatusCode: "404" } }];
  calls: string[] = []; denied: string[] = []; assumed: AssumeRoleCommandInput[] = [];
  /** Called for each command before it runs; a returned name fails it with that provider error. */
  inject?: (command: string, input: Any) => string | undefined;
  now = () => new Date();
  #n = 0; #sessions = new Map<string, Session>();
  readonly #role = [operatorPolicies("operator-workload"), operatorPolicies("operator-platform")];

  id = (prefix: string): string => `${prefix}${(++this.#n).toString(16).padStart(17, "0")}`;
  hex = (length: number): string => (++this.#n).toString(16).padStart(length, "0");

  sts: NonNullable<ManagedSessionDeps["sts"]> = () => ({
    destroy() {},
    send: (async (command: { input: AssumeRoleCommandInput }) => {
      const i = command.input, accessKeyId = `ASIA${this.hex(16)}`;
      this.assumed.push(i);
      this.#sessions.set(accessKeyId, { policy: JSON.parse(i.Policy!), tags: tagMap(i.Tags), duration: i.DurationSeconds });
      return { Credentials: { AccessKeyId: accessKeyId, SecretAccessKey: "secret", SessionToken: "token", Expiration: new Date(this.now().getTime() + i.DurationSeconds! * 1000) }, AssumedRoleUser: { Arn: `arn:aws:sts::${WORKLOAD}:assumed-role/zenith-managed-operator/${i.RoleSessionName}` } };
    }) as Any,
  });

  createSession: NonNullable<ManagedSessionDeps["createSession"]> = input => {
    const s = this.#sessions.get(input.credentials.accessKeyId) ?? fail("InvalidClientTokenId");
    let live = true;
    const guard = () => { if (!live) fail("SessionRevoked"); };
    return {
      revoke: () => { live = false; },
      session: {
        provider: "aws", accountId: input.accountId, region: input.region, expiresAt: input.expiresAt.toISOString(), transport: "direct",
        client: ((ctor: { name: string }) => ({ send: async (command: Any, opts?: { abortSignal?: AbortSignal }) => { guard(); opts?.abortSignal?.throwIfAborted(); return this.call(s, `${ctor.name.replace(/Client$/, "")}.${command.constructor.name.replace(/Command$/, "")}`, command.input); } })) as Any,
        childProcessEnv: () => { guard(); return { AWS_ACCESS_KEY_ID: input.credentials.accessKeyId, AWS_SECRET_ACCESS_KEY: input.credentials.secretAccessKey, AWS_SESSION_TOKEN: input.credentials.sessionToken }; },
      },
    } as Any;
  };

  allowed(s: Session, action: string, resource: string, context: Context = {}): boolean {
    const r = { action, resource, context: { ...context, ...Object.fromEntries(Object.entries(s.tags).map(([k, v]) => [`aws:PrincipalTag/${k}`, v])) } };
    return decide([s.policy], r) === "allow" && decide(this.#role, r) === "allow";
  }

  /** The object a signed link points at, with the rights of the session that signed it. */
  followLink(link: string, method: "GET" | "PUT", body?: Buffer): Buffer | undefined {
    const u = new URL(link), key = decodeURIComponent(u.pathname.slice(1));
    const s = this.#sessions.get(u.searchParams.get("X-Amz-Credential")!.split("/")[0]) ?? fail("InvalidAccessKeyId");
    if (!this.allowed(s, method === "GET" ? "s3:GetObject" : "s3:PutObject", `arn:aws:s3:::${TARGET.buildBucket}/${key}`)) fail("AccessDenied");
    if (method === "PUT") this.objects.set(key, body!);
    return this.objects.get(key);
  }

  call(s: Session, name: string, i: Any): Any {
    this.calls.push(name);
    const need = (action: string, resource: string, context?: Context) => {
      if (!this.allowed(s, action, resource, context)) { this.denied.push(`${action} ${resource}`); fail(action.startsWith("s3:") ? "AccessDenied" : "AccessDeniedException"); }
    };
    const injected = this.inject?.(name, i);
    if (injected) fail(injected);
    const role = (n: string) => at("iam", `role/zenith-managed/${n}`).replace(`iam:${REGION}`, "iam:");
    const cluster = (n: string) => at("ecs", `cluster/${n}`), inCluster = (n: string) => ({ "ecs:cluster": cluster(n) });
    const tagOnCreate = (action: string, resource: string, tags: Tags) => { if (Object.keys(tags).length) need(action, resource, req(tags)); };
    switch (name) {
      /* IAM */
      case "IAM.GetRole": need("iam:GetRole", role(i.RoleName)); return { Role: this.roles.get(i.RoleName) ?? fail("NoSuchEntityException") };
      case "IAM.CreateRole": {
        const t = tagMap(i.Tags);
        need("iam:CreateRole", role(i.RoleName), { ...req(t), "iam:PermissionsBoundary": i.PermissionsBoundary }); tagOnCreate("iam:TagRole", role(i.RoleName), t);
        if (this.roles.has(i.RoleName)) fail("EntityAlreadyExistsException");
        this.roles.set(i.RoleName, { RoleName: i.RoleName, Arn: `arn:aws:iam::${WORKLOAD}:role${i.Path}${i.RoleName}`, Tags: upper(t), AssumeRolePolicyDocument: encodeURIComponent(i.AssumeRolePolicyDocument), PermissionsBoundary: { PermissionsBoundaryArn: i.PermissionsBoundary }, policies: new Map(), attached: [] });
        return {};
      }
      case "IAM.PutRolePolicy": { const r = this.roles.get(i.RoleName) ?? fail("NoSuchEntityException"); need("iam:PutRolePolicy", role(i.RoleName), { "iam:PermissionsBoundary": r.PermissionsBoundary?.PermissionsBoundaryArn }); r.policies.set(i.PolicyName, i.PolicyDocument); return {}; }
      case "IAM.GetRolePolicy": need("iam:GetRolePolicy", role(i.RoleName)); return { PolicyDocument: encodeURIComponent(this.roles.get(i.RoleName).policies.get(i.PolicyName)) };
      case "IAM.ListRolePolicies": need("iam:ListRolePolicies", role(i.RoleName)); return { PolicyNames: [...(this.roles.get(i.RoleName) ?? fail("NoSuchEntityException")).policies.keys()] };
      case "IAM.ListAttachedRolePolicies": need("iam:ListAttachedRolePolicies", role(i.RoleName)); return { AttachedPolicies: this.roles.get(i.RoleName).attached };
      case "IAM.DeleteRolePolicy": need("iam:DeleteRolePolicy", role(i.RoleName)); this.roles.get(i.RoleName).policies.delete(i.PolicyName); return {};
      case "IAM.DeleteRole": { need("iam:DeleteRole", role(i.RoleName)); const r = this.roles.get(i.RoleName) ?? fail("NoSuchEntityException"); if (r.policies.size) fail("DeleteConflictException"); this.roles.delete(i.RoleName); return {}; }

      /* ECR */
      case "ECR.CreateRepository": { const r = at("ecr", `repository/${i.repositoryName}`), t = tagMap(i.tags); need("ecr:CreateRepository", r, req(t)); tagOnCreate("ecr:TagResource", r, t); this.repositories.set(i.repositoryName, { repositoryName: i.repositoryName, registryId: WORKLOAD, imageTagMutability: i.imageTagMutability, tags: t, images: new Map(), layers: new Set(), uploads: new Map() }); return {}; }
      case "ECR.DescribeRepositories": return { repositories: i.repositoryNames.map((n: string) => { need("ecr:DescribeRepositories", at("ecr", `repository/${n}`)); return this.repositories.get(n) ?? fail("RepositoryNotFoundException"); }) };
      case "ECR.PutLifecyclePolicy": need("ecr:PutLifecyclePolicy", at("ecr", `repository/${i.repositoryName}`)); return {};
      case "ECR.DeleteRepository": need("ecr:DeleteRepository", at("ecr", `repository/${i.repositoryName}`)); if (!this.repositories.delete(i.repositoryName)) fail("RepositoryNotFoundException"); return {};
      case "ECR.BatchCheckLayerAvailability": case "ECR.InitiateLayerUpload": case "ECR.UploadLayerPart": case "ECR.CompleteLayerUpload": case "ECR.PutImage": case "ECR.BatchGetImage": {
        const op = name.slice(4); need(`ecr:${op}`, at("ecr", `repository/${i.repositoryName}`));
        const r = this.repositories.get(i.repositoryName) ?? fail("RepositoryNotFoundException");
        if (op === "BatchCheckLayerAvailability") return { layers: i.layerDigests.map((d: string) => ({ layerDigest: d, layerAvailability: r.layers.has(d) ? "AVAILABLE" : "UNAVAILABLE" })) };
        if (op === "InitiateLayerUpload") { const uploadId = this.hex(8); r.uploads.set(uploadId, []); return { uploadId }; }
        if (op === "UploadLayerPart") { const parts = r.uploads.get(i.uploadId); if (parts.reduce((n: number, p: Buffer) => n + p.length, 0) !== i.partFirstByte || i.partLastByte - i.partFirstByte + 1 !== i.layerPartBlob.length) fail("InvalidLayerPartException"); parts.push(Buffer.from(i.layerPartBlob)); return {}; }
        if (op === "CompleteLayerUpload") { const d = `sha256:${createHash("sha256").update(Buffer.concat(r.uploads.get(i.uploadId))).digest("hex")}`; if (i.layerDigests[0] !== d) fail("InvalidLayerException"); r.layers.add(d); return { layerDigest: d }; }
        if (op === "PutImage") { const m = JSON.parse(i.imageManifest), d = `sha256:${createHash("sha256").update(i.imageManifest).digest("hex")}`; if (d !== i.imageDigest) fail("ImageDigestDoesNotMatchException"); if ([m.config, ...m.layers].some((l: Any) => !r.layers.has(l.digest))) fail("LayersNotFoundException"); if (r.images.has(d)) fail("ImageAlreadyExistsException"); r.images.set(d, i.imageManifest); return {}; }
        return { images: i.imageIds.flatMap((x: Any) => (r.images.has(x.imageDigest) ? [{ imageManifest: r.images.get(x.imageDigest) }] : [])) };
      }

      /* Logs */
      case "CloudWatchLogs.CreateLogGroup": { const r = at("logs", `log-group:${i.logGroupName}`), t = tagMap(i.tags); need("logs:CreateLogGroup", r, req(t)); tagOnCreate("logs:TagResource", r, t); this.logs.set(i.logGroupName, { logGroupName: i.logGroupName }); return {}; }
      case "CloudWatchLogs.PutRetentionPolicy": need("logs:PutRetentionPolicy", at("logs", `log-group:${i.logGroupName}`)); this.logs.get(i.logGroupName).retentionInDays = i.retentionInDays; return {};
      case "CloudWatchLogs.DescribeLogGroups": need("logs:DescribeLogGroups", "*"); return { logGroups: [...this.logs.values()].filter(g => g.logGroupName.startsWith(i.logGroupNamePrefix)) };
      case "CloudWatchLogs.DeleteLogGroup": need("logs:DeleteLogGroup", at("logs", `log-group:${i.logGroupName}`)); this.logs.delete(i.logGroupName); return {};

      /* EC2 */
      case "EC2.DescribeSecurityGroups": { need("ec2:DescribeSecurityGroups", "*"); const f = Object.fromEntries(i.Filters.map((x: Any) => [x.Name, x.Values])); return { SecurityGroups: [...this.groups.values()].filter(g => f["vpc-id"].includes(g.VpcId) && f["group-name"].includes(g.GroupName)) }; }
      case "EC2.CreateSecurityGroup": { const t = tagMap(i.TagSpecifications?.[0]?.Tags), GroupId = this.id("sg-"), r = at("ec2", `security-group/${GroupId}`); need("ec2:CreateSecurityGroup", at("ec2", `vpc/${i.VpcId}`), req(t)); need("ec2:CreateSecurityGroup", r, req(t)); need("ec2:CreateTags", r, { ...req(t), "ec2:CreateAction": "CreateSecurityGroup" }); this.groups.set(GroupId, { GroupId, GroupName: i.GroupName, VpcId: i.VpcId, Tags: upper(t), rules: [{ SecurityGroupRuleId: this.id("sgr-"), IsEgress: true, IpProtocol: "-1", FromPort: -1, ToPort: -1, CidrIpv4: "0.0.0.0/0" }] }); return { GroupId }; }
      case "EC2.DescribeSecurityGroupRules": need("ec2:DescribeSecurityGroupRules", "*"); return { SecurityGroupRules: this.groups.get(i.Filters[0].Values[0])?.rules ?? [] };
      case "EC2.AuthorizeSecurityGroupIngress": case "EC2.AuthorizeSecurityGroupEgress": case "EC2.RevokeSecurityGroupIngress": case "EC2.RevokeSecurityGroupEgress": {
        const g = this.groups.get(i.GroupId) ?? fail("InvalidGroup.NotFound"); need(`ec2:${name.slice(4)}`, at("ec2", `security-group/${i.GroupId}`), res(tagMap(g.Tags)));
        if (name.includes("Revoke")) g.rules = g.rules.filter((r: Any) => !i.SecurityGroupRuleIds.includes(r.SecurityGroupRuleId));
        else for (const p of i.IpPermissions) g.rules.push({ SecurityGroupRuleId: this.id("sgr-"), IsEgress: name.endsWith("Egress"), IpProtocol: p.IpProtocol, FromPort: p.FromPort, ToPort: p.ToPort, ...(p.UserIdGroupPairs ? { ReferencedGroupInfo: { GroupId: p.UserIdGroupPairs[0].GroupId } } : { PrefixListId: p.PrefixListIds[0].PrefixListId }) });
        return {};
      }
      case "EC2.DeleteSecurityGroup": { const g = this.groups.get(i.GroupId) ?? fail("InvalidGroup.NotFound"); need("ec2:DeleteSecurityGroup", at("ec2", `security-group/${i.GroupId}`), res(tagMap(g.Tags))); this.groups.delete(i.GroupId); return {}; }

      /* Load balancing */
      case "ElasticLoadBalancingV2.DescribeTargetGroups": need("elasticloadbalancing:DescribeTargetGroups", "*"); return { TargetGroups: [...this.targetGroups.values()] };
      case "ElasticLoadBalancingV2.DescribeRules": need("elasticloadbalancing:DescribeRules", "*"); return { Rules: [...this.rules.values(), { RuleArn: `${TARGET.httpsListenerArn}/default`, IsDefault: true, Priority: "default", Actions: this.defaultAction }] };
      case "ElasticLoadBalancingV2.DescribeTags": need("elasticloadbalancing:DescribeTags", "*"); if (i.ResourceArns.length > 20) fail("ValidationError"); return { TagDescriptions: i.ResourceArns.map((ResourceArn: string) => ({ ResourceArn, Tags: upper((this.rules.get(ResourceArn) ?? this.targetGroups.get(ResourceArn)).tags) })) };
      case "ElasticLoadBalancingV2.CreateTargetGroup": { const t = tagMap(i.Tags), TargetGroupArn = at("elasticloadbalancing", `targetgroup/${i.Name}/${this.hex(16)}`); if (i.Name.length > 32) fail("ValidationError"); need("elasticloadbalancing:CreateTargetGroup", TargetGroupArn, req(t)); tagOnCreate("elasticloadbalancing:AddTags", TargetGroupArn, t); this.targetGroups.set(TargetGroupArn, { TargetGroupArn, TargetGroupName: i.Name, VpcId: i.VpcId, Port: i.Port, Protocol: i.Protocol, TargetType: i.TargetType, HealthCheckPath: i.HealthCheckPath, tags: t }); return {}; }
      case "ElasticLoadBalancingV2.ModifyTargetGroup": case "ElasticLoadBalancingV2.DeleteTargetGroup": { const g = this.targetGroups.get(i.TargetGroupArn) ?? fail("TargetGroupNotFoundException"); need(`elasticloadbalancing:${name.split(".")[1]}`, i.TargetGroupArn, res(g.tags)); if (name.includes("Delete")) { if ([...this.rules.values()].some(r => r.Actions[0].TargetGroupArn === i.TargetGroupArn)) fail("ResourceInUseException"); this.targetGroups.delete(i.TargetGroupArn); } else g.HealthCheckPath = i.HealthCheckPath; return {}; }
      case "ElasticLoadBalancingV2.CreateRule": { const t = tagMap(i.Tags), RuleArn = `${i.ListenerArn.replace(":listener/", ":listener-rule/")}/${this.hex(16)}`; need("elasticloadbalancing:CreateRule", i.ListenerArn, req(t)); tagOnCreate("elasticloadbalancing:AddTags", RuleArn, t); if ([...this.rules.values()].some(r => r.Priority === String(i.Priority))) fail("PriorityInUseException"); this.rules.set(RuleArn, { RuleArn, Priority: String(i.Priority), Conditions: i.Conditions, Actions: i.Actions, tags: t }); return {}; }
      case "ElasticLoadBalancingV2.ModifyRule": case "ElasticLoadBalancingV2.DeleteRule": { const r = this.rules.get(i.RuleArn) ?? fail("RuleNotFoundException"); need(`elasticloadbalancing:${name.split(".")[1]}`, i.RuleArn, res(r.tags)); if (name.includes("Delete")) this.rules.delete(i.RuleArn); else r.Actions = i.Actions; return {}; }

      /* ECS */
      case "ECS.CreateCluster": { const t = tagMap(i.tags); need("ecs:CreateCluster", cluster(i.clusterName), req(t)); tagOnCreate("ecs:TagResource", cluster(i.clusterName), t); this.clusters.set(i.clusterName, { clusterName: i.clusterName, status: "ACTIVE" }); return {}; }
      case "ECS.DescribeClusters": need("ecs:DescribeClusters", cluster(i.clusters[0])); return { clusters: i.clusters.flatMap((n: string) => this.clusters.get(n) ?? []) };
      case "ECS.DeleteCluster": need("ecs:DeleteCluster", cluster(i.cluster)); if ([...this.services.values()].some(x => x.cluster === i.cluster)) fail("ClusterContainsServicesException"); if (!this.clusters.delete(i.cluster)) fail("ClusterNotFoundException"); return {};
      case "ECS.RegisterTaskDefinition": {
        const t = tagMap(i.tags), revision = [...this.definitions.values()].filter(d => d.family === i.family).length + 1, taskDefinitionArn = at("ecs", `task-definition/${i.family}:${revision}`);
        need("ecs:RegisterTaskDefinition", taskDefinitionArn, req(t)); tagOnCreate("ecs:TagResource", taskDefinitionArn, t); need("iam:PassRole", i.executionRoleArn, { "iam:PassedToService": "ecs-tasks.amazonaws.com" }); if (i.taskRoleArn) need("iam:PassRole", i.taskRoleArn, { "iam:PassedToService": "ecs-tasks.amazonaws.com" });
        const d = { ...structuredClone(i), taskDefinitionArn, revision, status: "ACTIVE" }; delete d.tags; d.savedTags = t; this.definitions.set(taskDefinitionArn, d); return { taskDefinition: d };
      }
      case "ECS.DescribeTaskDefinition": { need("ecs:DescribeTaskDefinition", "*"); const d = this.definitions.get(i.taskDefinition) ?? [...this.definitions.values()].filter(x => x.family === i.taskDefinition && x.status === "ACTIVE").at(-1) ?? fail("ClientException"); return { taskDefinition: d, tags: lower(d.savedTags) }; }
      case "ECS.ListTaskDefinitions": need("ecs:ListTaskDefinitions", "*"); return { taskDefinitionArns: [...this.definitions.values()].filter(d => d.family.startsWith(i.familyPrefix) && d.status === i.status).map(d => d.taskDefinitionArn) };
      case "ECS.DeregisterTaskDefinition": need("ecs:DeregisterTaskDefinition", "*"); this.definitions.get(i.taskDefinition).status = "INACTIVE"; return {};
      case "ECS.DeleteTaskDefinitions": for (const d of i.taskDefinitions) { need("ecs:DeleteTaskDefinitions", d); this.definitions.delete(d); } return {};
      case "ECS.CreateService": case "ECS.UpdateService": {
        const n = i.serviceName ?? i.service, arn = at("ecs", `service/${i.cluster}/${n}`), t = tagMap(i.tags), old = this.services.get(arn);
        need(`ecs:${name.slice(4)}`, arn, { ...req(t), ...inCluster(i.cluster) }); tagOnCreate("ecs:TagResource", arn, t);
        if (name.endsWith("UpdateService") && !old) fail("ServiceNotFoundException");
        if (i.loadBalancers && ![...this.rules.values()].some(r => r.Actions[0].TargetGroupArn === i.loadBalancers[0].targetGroupArn)) fail("InvalidParameterException"); // ECS wants the group attached to a listener
        const next = { ...(old ?? { tags: t, status: "ACTIVE", cluster: i.cluster }), ...Object.fromEntries(Object.entries(i).filter(([k, v]) => v !== undefined && !["cluster", "tags"].includes(k))), arn };
        next.deployments = [{ status: "PRIMARY", rolloutState: "COMPLETED" }]; this.services.set(arn, next); this.settle(next); return { service: next };
      }
      case "ECS.DescribeServices": { if (!this.clusters.has(i.cluster)) { need("ecs:DescribeServices", at("ecs", `service/${i.cluster}/${i.services[0]}`)); fail("ClusterNotFoundException"); } return { services: i.services.flatMap((n: string) => { const arn = at("ecs", `service/${i.cluster}/${n}`); need("ecs:DescribeServices", arn, inCluster(i.cluster)); const x = this.services.get(arn); return x ? [{ ...x, tags: lower(x.tags) }] : []; }) }; }
      case "ECS.DeleteService": { const arn = at("ecs", `service/${i.cluster}/${i.service}`); need("ecs:DeleteService", arn, inCluster(i.cluster)); this.services.delete(arn); for (const t of this.tasks.values()) if (t.service === arn) t.lastStatus = t.desiredStatus = "STOPPED"; return {}; }
      case "ECS.ListTasks": need("ecs:ListTasks", "*", inCluster(i.cluster)); if (!this.clusters.has(i.cluster)) fail("ClusterNotFoundException"); return { taskArns: [...this.tasks.values()].filter(t => t.cluster === i.cluster && t.desiredStatus === (i.desiredStatus ?? "RUNNING") && (!i.serviceName || t.service?.endsWith(`/${i.serviceName}`)) && (!i.startedBy || t.startedBy === i.startedBy) && (!i.family || t.taskDefinitionArn.includes(`/${i.family}:`))).map(t => t.taskArn) };
      case "ECS.DescribeTasks": return { tasks: i.tasks.map((a: string) => { need("ecs:DescribeTasks", a, inCluster(i.cluster)); return structuredClone(this.tasks.get(a)); }) };
      case "ECS.StopTask": { need("ecs:StopTask", i.task, inCluster(i.cluster)); const t = this.tasks.get(i.task) ?? fail("InvalidParameterException"); t.desiredStatus = t.lastStatus = "STOPPED"; t.stoppedAt = this.now(); return {}; }
      case "ECS.RunTask": {
        const d = this.definitions.get(i.taskDefinition) ?? fail("ClientException"), t = tagMap(i.tags); need("ecs:RunTask", i.taskDefinition, inCluster(i.cluster)); need("iam:PassRole", d.executionRoleArn, { "iam:PassedToService": "ecs-tasks.amazonaws.com" });
        const taskArn = at("ecs", `task/${i.cluster}/${this.hex(32)}`); tagOnCreate("ecs:TagResource", taskArn, t);
        const previous = [...this.tasks.values()].find(x => x.clientToken === i.clientToken); if (previous) fail("ConflictException");
        const task = { taskArn, cluster: i.cluster, taskDefinitionArn: i.taskDefinition, startedBy: i.startedBy, clientToken: i.clientToken, desiredStatus: "RUNNING", lastStatus: "RUNNING", launchType: i.launchType, enableExecuteCommand: false, createdAt: this.now(), startedAt: this.now(), tags: lower(t), overrides: i.overrides, attachments: [{ details: [{ name: "subnetId", value: i.networkConfiguration.awsvpcConfiguration.subnets[0] }] }], containers: [{ name: "builder", image: d.containerDefinitions[0].image, imageDigest: d.containerDefinitions[0].image.split("@")[1] }] };
        this.tasks.set(taskArn, task); return { tasks: [task], failures: [] };
      }

      /* Secrets */
      case "SecretsManager.CreateSecret": { const t = tagMap(i.Tags); if ([...this.secrets.values()].some(x => x.Name === i.Name)) { need("secretsmanager:CreateSecret", at("secretsmanager", `secret:${i.Name}`), req(t)); fail("ResourceExistsException"); } const ARN = at("secretsmanager", `secret:${i.Name}-${this.hex(6)}`); need("secretsmanager:CreateSecret", ARN, req(t)); tagOnCreate("secretsmanager:TagResource", ARN, t); this.secrets.set(ARN, { ARN, Name: i.Name, value: i.SecretString }); return { ARN, VersionId: i.ClientRequestToken }; }
      case "SecretsManager.PutSecretValue": { const x = [...this.secrets.values()].find(v => v.Name === i.SecretId || v.ARN === i.SecretId) ?? fail("ResourceNotFoundException"); need("secretsmanager:PutSecretValue", x.ARN); x.value = i.SecretString; return { ARN: x.ARN, VersionId: i.ClientRequestToken }; }
      case "SecretsManager.ListSecrets": need("secretsmanager:ListSecrets", "*"); return { SecretList: [...this.secrets.values()].filter(x => x.Name.startsWith(i.Filters[0].Values[0])).map(({ ARN, Name }) => ({ ARN, Name })) };
      case "SecretsManager.DeleteSecret": need("secretsmanager:DeleteSecret", i.SecretId); this.secrets.delete(i.SecretId); return {};

      /* S3 */
      case "S3.PutObject": need("s3:PutObject", `arn:aws:s3:::${i.Bucket}/${i.Key}`); this.objects.set(i.Key, Buffer.from(i.Body)); return {};
      case "S3.GetObject": { need("s3:GetObject", `arn:aws:s3:::${i.Bucket}/${i.Key}`); const b = this.objects.get(i.Key) ?? fail("NoSuchKey"); return { ContentLength: b.length, Body: Object.assign(Readable.from([b]), { transformToByteArray: async () => new Uint8Array(b) }) }; }
      case "S3.DeleteObject": need("s3:DeleteObject", `arn:aws:s3:::${i.Bucket}/${i.Key}`); this.objects.delete(i.Key); return {};
      case "S3.ListObjectsV2": need("s3:ListBucket", `arn:aws:s3:::${i.Bucket}`, { "s3:prefix": i.Prefix }); return { Contents: [...this.objects.keys()].filter(k => k.startsWith(i.Prefix)).map(Key => ({ Key })) };
      default: throw new Error(`The fake account does not implement ${name}.`);
    }
  }

  /** The scheduler: running tasks of a service match its definition and count. */
  settle(service: Any): void {
    for (const [arn, t] of this.tasks) if (t.service === service.arn) this.tasks.delete(arn);
    const d = this.definitions.get(service.taskDefinition);
    for (let n = 0; n < service.desiredCount; n++) {
      const taskArn = at("ecs", `task/${service.cluster}/${this.hex(32)}`);
      this.tasks.set(taskArn, { taskArn, cluster: service.cluster, service: service.arn, taskDefinitionArn: service.taskDefinition, desiredStatus: "RUNNING", lastStatus: "RUNNING", containers: [{ name: "app", imageDigest: d.containerDefinitions[0].image.split("@")[1] }] });
    }
  }

  /** Every resource name or address that carries `key`, for "nothing left" and "nothing changed" checks. */
  holding(key: string): string[] {
    const text = (v: Any): string => JSON.stringify(v, (_k, x) => (x instanceof Map ? [...x] : x instanceof Set ? [...x] : x));
    return Object.entries({ role: this.roles, repository: this.repositories, log: this.logs, group: this.groups, targetGroup: this.targetGroups, rule: this.rules, cluster: this.clusters, definition: this.definitions, service: this.services, secret: this.secrets, object: this.objects, task: new Map([...this.tasks].filter(([, t]) => t.lastStatus !== "STOPPED")) })
      .flatMap(([kind, m]) => [...(m as Map<string, Any>)].filter(([k, v]) => k.includes(key) || (!Buffer.isBuffer(v) && text(v).includes(key))).map(([k]) => `${kind} ${k}`)).sort();
  }
}
