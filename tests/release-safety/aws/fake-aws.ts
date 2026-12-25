/**
 * A stateful, hand-written model of the AWS objects behind one released web service: ECS service, tasks and task
 * definitions, secrets with versions, ECR images, the load balancer, its alias record and its certificate. Served
 * through mocked SDK clients. It models only the documented behaviour these tests rely on; it is NOT evidence about AWS.
 */
import { ACMClient, DescribeCertificateCommand } from "@aws-sdk/client-acm";
import { DescribeImagesCommand, ECRClient } from "@aws-sdk/client-ecr";
import { DescribeServicesCommand, DescribeTaskDefinitionCommand, DescribeTasksCommand, ECSClient, ListTaskDefinitionsCommand, ListTasksCommand, RegisterTaskDefinitionCommand, UpdateServiceCommand, type Deployment, type RegisterTaskDefinitionCommandInput, type Service, type Tag, type Task, type TaskDefinition } from "@aws-sdk/client-ecs";
import { DescribeListenerCertificatesCommand, ElasticLoadBalancingV2Client } from "@aws-sdk/client-elastic-load-balancing-v2";
import { GetResourcesCommand, ResourceGroupsTaggingAPIClient } from "@aws-sdk/client-resource-groups-tagging-api";
import { ListHostedZonesByNameCommand, ListResourceRecordSetsCommand, Route53Client } from "@aws-sdk/client-route-53";
import { DescribeSecretCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { PutParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { mockClient } from "aws-sdk-client-mock";
import type { AwsSession } from "@/lib/credentials/types";
import type { DriverContext } from "@/lib/drivers/types";
import { FakeAlb, TG_WEB } from "../../providers/aws/drivers/fixtures/alb";
import { driverCtx } from "../../providers/aws/drivers/fixtures/env";
import { FIXTURE_TAGS, fixtureGraph, nodeOf } from "../../providers/aws/drivers/fixtures/graph";

export const HOST = "app.acme.io";
export const WEB = "container_service/web";
export const A = `sha256:${"a".repeat(64)}`;
export const B = `sha256:${"b".repeat(64)}`;
export const REPO = "123456789012.dkr.ecr.us-east-1.amazonaws.com/acme-prod-web";
export const uri = (digest: string) => `${REPO}@${digest}`;
export const SECRET = "arn:aws:secretsmanager:us-east-1:123456789012:secret:zenith/env_prod/db-url-AbCdEf";
export const V1 = "11111111-1111-4111-8111-111111111111";
export const V2 = "22222222-2222-4222-8222-222222222222";
export const V3 = "33333333-3333-4333-8333-333333333333";
export const PLAIN_CANARY = "plain-environment-value-canary";

const REGION_ACCOUNT = "us-east-1:123456789012";
const SERVICE_ARN = `arn:aws:ecs:${REGION_ACCOUNT}:service/acme-prod/web`;
const REGISTRY_ARN = `arn:aws:ecr:${REGION_ACCOUNT}:repository/acme-prod-web`;
const CERT_ARN = `arn:aws:acm:${REGION_ACCOUNT}:certificate/00000000-0000-0000-0000-000000000001`;
const lowerTags = (address: string): Tag[] => Object.entries({ ...FIXTURE_TAGS, "zenith:resource": address }).map(([key, value]) => ({ key, value }));

export const throttled = () => Object.assign(new Error("Rate exceeded"), { name: "ThrottlingException", $metadata: { httpStatusCode: 400 } });
export const denied = () => Object.assign(new Error("not authorized"), { name: "AccessDeniedException", $metadata: { httpStatusCode: 403 } });

export interface FakeTask {
  arn: string;
  ip: string;
  digest: string | undefined;
  taskDefinitionArn: string;
  startedBy: string;
  createdAt: Date;
  /** env name → the secret version the task read when it started */
  secrets: Record<string, string>;
}

export class FakeAwsRelease {
  readonly graph = fixtureGraph();
  readonly web = nodeOf(this.graph, WEB);
  readonly alb = new FakeAlb();
  readonly ecs = mockClient(ECSClient);
  readonly elb = mockClient(ElasticLoadBalancingV2Client);
  readonly tagging = mockClient(ResourceGroupsTaggingAPIClient);
  readonly sm = mockClient(SecretsManagerClient);
  readonly dns = mockClient(Route53Client);
  readonly acm = mockClient(ACMClient);
  readonly ecr = mockClient(ECRClient);
  readonly ssm = mockClient(SSMClient);
  clock = Date.parse("2026-09-30T12:00:00.000Z");
  definitions = new Map<string, { td: TaskDefinition; tags: Tag[] }>();
  tasks: FakeTask[] = [];
  deployments: Deployment[] = [];
  desired = 2;
  images = new Set([A, B]);
  secrets: Record<string, { versions: Record<string, string[]>; changedAt: Date; deletedAt?: Date }> = { [SECRET]: { versions: { [V1]: ["AWSCURRENT"] }, changedAt: new Date(this.clock - 3600_000) } };
  aliasTarget = `${this.alb.lb.DNSName}.`;
  certificateSerial = "0a:bc";
  serviceTags = lowerTags(WEB);
  private seq = 0;
  private taskSeq = 10;

  constructor() {
    for (const m of this.mocks()) (m as unknown as { onAnyCommand(): { rejects(e: Error): void } }).onAnyCommand().rejects(new Error("Unexpected AWS call"));
    this.web.spec.artifact = { type: "built", registry: "container_registry/web", pipeline: "build_pipeline/web" };
    this.alb.install(this.elb);
    this.elb.on(DescribeListenerCertificatesCommand).callsFake(() => ({ Certificates: [{ CertificateArn: CERT_ARN, IsDefault: true }] }));
    this.acm.on(DescribeCertificateCommand).callsFake(() => ({ Certificate: { CertificateArn: CERT_ARN, Serial: this.certificateSerial, Status: "ISSUED" } }));
    this.dns.on(ListHostedZonesByNameCommand).resolves({ HostedZones: [{ Id: "/hostedzone/Z1", Name: "acme.io.", CallerReference: "x", Config: { PrivateZone: false } }] });
    this.dns.on(ListResourceRecordSetsCommand).callsFake(() => ({ ResourceRecordSets: [{ Name: `${HOST}.`, Type: "A", AliasTarget: { DNSName: this.aliasTarget, HostedZoneId: "Z35SXDOTRQ7X7K", EvaluateTargetHealth: true } }] }));
    this.tagging.on(GetResourcesCommand).callsFake((input) => {
      const address = input.TagFilters?.find((f: { Key?: string }) => f.Key === "zenith:resource")?.Values?.[0];
      const arn = address === WEB ? SERVICE_ARN : address === "container_registry/web" ? REGISTRY_ARN : undefined;
      return { ResourceTagMappingList: arn ? [{ ResourceARN: arn, Tags: lowerTags(address).map((t) => ({ Key: t.key, Value: t.value })) }] : [] };
    });
    this.sm.on(DescribeSecretCommand).callsFake((input) => {
      const s = this.secrets[input.SecretId];
      if (!s) throw Object.assign(new Error("gone"), { name: "ResourceNotFoundException" });
      return { ARN: input.SecretId, VersionIdsToStages: s.versions, LastChangedDate: s.changedAt, ...(s.deletedAt ? { DeletedDate: s.deletedAt } : {}) };
    });
    this.ecr.on(DescribeImagesCommand).callsFake((input) => {
      const digest = input.imageIds[0].imageDigest;
      if (!this.images.has(digest)) throw Object.assign(new Error("no image"), { name: "ImageNotFoundException" });
      return { imageDetails: [{ imageDigest: digest }] };
    });
    this.ssm.on(PutParameterCommand).resolves({});
    this.ecs.on(DescribeServicesCommand).callsFake(() => ({ services: [this.service()] }));
    this.ecs.on(ListTasksCommand).callsFake((input) => ({ taskArns: input.desiredStatus === "STOPPED" ? [] : this.tasks.map((t) => t.arn) }));
    this.ecs.on(DescribeTasksCommand).callsFake((input) => ({ tasks: this.tasks.filter((t) => input.tasks.includes(t.arn)).map(describeTask) }));
    this.ecs.on(DescribeTaskDefinitionCommand).callsFake((input) => {
      const found = this.definitions.get(input.taskDefinition);
      if (!found) throw Object.assign(new Error("Unable to describe task definition."), { name: "ClientException" });
      return { taskDefinition: found.td, tags: found.tags };
    });
    this.ecs.on(ListTaskDefinitionsCommand).callsFake(() => ({ taskDefinitionArns: [...this.definitions.keys()].reverse().filter((a) => this.definitions.get(a)!.td.status === "ACTIVE") }));
    this.ecs.on(RegisterTaskDefinitionCommand).callsFake((input) => ({ taskDefinition: this.register(input) }));
    this.ecs.on(UpdateServiceCommand).callsFake((input) => {
      if (input.taskDefinition) this.rollTo(input.taskDefinition);
      return { service: this.service() };
    });
  }

  ctx(over: Partial<DriverContext<AwsSession>> = {}): DriverContext<AwsSession> {
    return driverCtx({ now: () => new Date(this.clock), operationId: "op-1", ...over });
  }

  /** Register a release's task definition the way the infrastructure apply does (secrets without a version). */
  define(digest: string, over: { logLevel?: string; port?: number; container?: string; secrets?: { name: string; valueFrom: string }[]; imageRef?: string } = {}): string {
    return this.register({
      family: "acme-prod-web",
      networkMode: "awsvpc",
      requiresCompatibilities: ["FARGATE"],
      cpu: "512",
      memory: "1024",
      executionRoleArn: "arn:aws:iam::123456789012:role/acme-prod-web-exec",
      containerDefinitions: [
        {
          name: over.container ?? "web",
          image: over.imageRef ?? uri(digest),
          essential: true,
          portMappings: [{ containerPort: over.port ?? 3000, protocol: "tcp" }],
          environment: [{ name: "LOG_LEVEL", value: over.logLevel ?? PLAIN_CANARY }],
          secrets: over.secrets ?? [{ name: "DATABASE_URL", valueFrom: SECRET }],
        },
      ],
    }).taskDefinitionArn!;
  }

  register(input: RegisterTaskDefinitionCommandInput): TaskDefinition {
    const arn = `arn:aws:ecs:${REGION_ACCOUNT}:task-definition/${input.family}:${this.definitions.size + 1}`;
    const { tags, ...rest } = input;
    // DescribeTaskDefinition returns empty lists and a zero cpu nobody asked for.
    const td = { ...rest, taskDefinitionArn: arn, revision: this.definitions.size + 1, status: "ACTIVE", volumes: rest.volumes ?? [], placementConstraints: [], containerDefinitions: rest.containerDefinitions?.map((c) => ({ mountPoints: [], volumesFrom: [], systemControls: [], ...c })) } as TaskDefinition;
    this.definitions.set(arn, { td, tags: tags ?? [] });
    return td;
  }

  /** Every task is replaced by one that reads its secrets now. */
  rollTo(arn: string): void {
    const td = this.definitions.get(arn)!.td;
    if (td.status !== "ACTIVE") throw Object.assign(new Error("TaskDefinition is inactive"), { name: "ClientException" });
    this.clock += 60_000;
    const id = `ecs-svc/${++this.seq}`;
    this.deployments = [{ id, status: "PRIMARY", rolloutState: "COMPLETED", taskDefinition: arn, desiredCount: this.desired, runningCount: this.desired, pendingCount: 0, createdAt: new Date(this.clock) }];
    this.tasks = Array.from({ length: this.desired }, () => this.startTask(arn, id));
    this.syncTargets();
  }

  startTask(arn: string, startedBy: string): FakeTask {
    const c = this.definitions.get(arn)!.td.containerDefinitions![0];
    const secrets = Object.fromEntries((c.secrets ?? []).map((s) => {
      const parts = s.valueFrom!.split(":");
      const held = this.secrets[parts.slice(0, 7).join(":")];
      const version = parts[9] || Object.entries(held?.versions ?? {}).find(([, st]) => st.includes("AWSCURRENT"))?.[0];
      return [s.name!, version ?? "none"];
    }));
    const n = ++this.taskSeq;
    return { arn: `arn:aws:ecs:${REGION_ACCOUNT}:task/acme-prod/${n}`, ip: `10.0.10.${n}`, digest: /@(sha256:.*)$/.exec(c.image!)?.[1], taskDefinitionArn: arn, startedBy, createdAt: new Date(this.clock), secrets };
  }

  syncTargets(): void {
    this.alb.health[TG_WEB] = this.tasks.map((t) => ({ Target: { Id: t.ip, Port: 3000 }, TargetHealth: { State: "healthy" } }));
  }

  rotateSecret(to: string, from: string): void {
    this.clock += 60_000;
    const s = this.secrets[SECRET];
    s.versions = { [to]: ["AWSCURRENT"], [from]: ["AWSPREVIOUS"] };
    s.changedAt = new Date(this.clock);
  }

  service(over: Partial<Service> = {}): Service {
    return {
      serviceArn: SERVICE_ARN, serviceName: "web", status: "ACTIVE", launchType: "FARGATE", platformVersion: "1.4.0",
      desiredCount: this.desired, runningCount: this.tasks.length, pendingCount: 0,
      taskDefinition: this.deployments.find((d) => d.status === "PRIMARY")?.taskDefinition,
      deployments: this.deployments, tags: this.serviceTags,
      loadBalancers: [{ targetGroupArn: TG_WEB, containerName: "web", containerPort: 3000 }],
      ...over,
    };
  }

  private mocks() {
    return [this.ecs, this.elb, this.tagging, this.sm, this.dns, this.acm, this.ecr, this.ssm];
  }
  restore(): void {
    for (const m of this.mocks()) m.restore();
  }
}

export function describeTask(t: FakeTask): Task {
  return {
    taskArn: t.arn, taskDefinitionArn: t.taskDefinitionArn, lastStatus: "RUNNING", desiredStatus: "RUNNING", startedBy: t.startedBy, createdAt: t.createdAt,
    attachments: [{ type: "ElasticNetworkInterface", details: [{ name: "privateIPv4Address", value: t.ip }] }],
    containers: [{ name: "web", ...(t.digest ? { imageDigest: t.digest } : {}) }],
  };
}

/** No real waiting: an unsettled reading is taken again immediately, and the pauses are counted. */
export function fastTiming() {
  const slept: number[] = [];
  return { settleAttempts: 3, settleIntervalMs: 7, throttleAttempts: 3, throttleBaseMs: 1, slept, sleep: async (ms: number) => void slept.push(ms) };
}
