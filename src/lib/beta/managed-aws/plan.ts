/** Bounded desired state for the new ownership mode, NOT a provider/permissions grant or legacy resource compiler. */
import { digest } from "@/lib/controlplane/digest";
import type { StoredAssignment } from "./authority";

export interface SourceSnapshot {
  repositoryId: string; grantId: string; grantVersion: number; commitSha: string;
  root: string; dockerfile: string; contextDigest: string; archiveDigest: string;
}
export interface ReleaseKey { workspaceId: string; projectId: string; environmentId: string; deploymentId: string; revisionId: string }
export interface VersionRequest { key: string; slot: string; version: string }
export interface GrantedSecret extends VersionRequest { arn: string }
export function tenantNamespace(a: StoredAssignment): string {
  return digest(["zenith.managed-aws.tenant.v1", a.scope]).slice(0, 32);
}

export function managedBuildPlan(a: StoredAssignment, key: ReleaseKey, source: SourceSnapshot, policyDigest: string, reviewDigest: string) {
  const tenant = tenantNamespace(a);
  const job = digest(["zenith.managed-aws.build.v1", key, source, policyDigest, reviewDigest]);
  const repository = `zenith-beta/${tenant}/web`;
  const { region, managedWorkloadAccountId: account, builderPool, builderImage } = a.operator;
  return {
    job, tenant, repository, region, account, source, profile: "zenith.managed-aws.ephemeral-microvm.v1",
    // This describes a REQUIRED executor. None is configured/implemented by this planner.
    executor: { pool: builderPool, image: builderImage, boundary: "single-use-microvm", privileged: false,
      guestUser: 10001, hostMounts: [], guestCredentials: [], taskRole: null, sharedWritableCache: false,
      source: "immutable-read-only", network: "dedicated-dependency-mirror-only", metadataAccess: "denied",
      allowedEgress: [{ host: a.operator.mirrorHost, ipv4: a.operator.mirrorIpv4, port:443, tlsServerName:a.operator.mirrorHost }],
      publicDns: false,
      scratchMiB: 4096, maxInputBytes: 32 * 1024 * 1024, maxOutputBytes: 256 * 1024 * 1024,
      maxLogBytes: 1024 * 1024, maxSeconds: 900, vcpu: 1, memoryMiB: 2048 },
    handoff: { kind: "bounded-oci-layout", privateKey: `builds/${tenant}/${job}`, retentionSeconds: 3600 },
    publish: { repositoryUri: `${account}.dkr.ecr.${region}.amazonaws.com/${repository}`,
      role: `arn:aws:iam::${account}:role/zenith-beta/${tenant}/publisher`,
      // Publishing occurs AFTER the untrusted sandbox ends, never with its process/credentials.
      sourceDigest: source.archiveDigest, contextDigest: source.contextDigest, sourceCommit: source.commitSha, policyDigest },
  };
}
export type ManagedBuildPlan = ReturnType<typeof managedBuildPlan>;

export function managedRuntimePlan(a: StoredAssignment, build: ManagedBuildPlan, imageDigest: string, port: number, secrets: readonly GrantedSecret[]) {
  const { region, account, tenant, repository } = build;
  const { appSg, ingressSg, endpointSg, s3PrefixList, targetGroupId, vpcId, subnetA, subnetB } = a.network;
  const prefix = `zm-${tenant}`, executionRole = `arn:aws:iam::${account}:role/zenith-beta/${tenant}/ecs-execution`;
  const repoArn = `arn:aws:ecr:${region}:${account}:repository/${repository}`;
  const group = `/zenith-beta/${tenant}/web`, logArn = `arn:aws:logs:${region}:${account}:log-group:${group}:log-stream:web/web/*`;
  const targetGroup = `arn:aws:elasticloadbalancing:${region}:${account}:targetgroup/zm-${tenant.slice(0, 24)}/${targetGroupId}`;
  const image = `${build.publish.repositoryUri}@${imageDigest}`;
  const versioned = [...secrets].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const executionStatements = [
    { actions: ["ecr:GetAuthorizationToken"], resources: ["*"] }, // The token API has no resource scope; layer APIs do.
    { actions: ["ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer"], resources: [repoArn] },
    { actions: ["logs:CreateLogStream", "logs:PutLogEvents"], resources: [logArn] },
    ...(versioned.length ? [{ actions: ["secretsmanager:GetSecretValue"], resources: [...new Set(versioned.map(s => s.arn))].sort() }] : []),
  ];
  return {
    account, region, tenant,
    taskDefinition: { family: prefix, networkMode: "awsvpc", requiresCompatibilities: ["FARGATE"],
      cpu: "256", memory: "512", runtimePlatform: { cpuArchitecture: "X86_64", operatingSystemFamily: "LINUX" },
      executionRoleArn: executionRole, volumes: [], // no application task role; no host/shared mounts or injected credentials
      containerDefinitions: [{ name: "web", image, essential: true, user: "10001:10001", readonlyRootFilesystem: true, privileged: false,
        linuxParameters: { capabilities: { drop: ["ALL"] } }, portMappings: [{ containerPort: port, protocol: "tcp" }],
        mountPoints: [], environment: [], secrets: versioned.map(s => ({ name: s.key, valueFrom: `${s.arn}:::${s.version}` })),
        logConfiguration: { logDriver: "awslogs", options: { "awslogs-group": group, "awslogs-region": region, "awslogs-stream-prefix": "web", mode: "non-blocking", "max-buffer-size": "1m" } } }] },
    // No task-definition pointer can be sent to ECS before a native ARN is independently verified.
    serviceTemplate: { serviceName: prefix, cluster: `arn:aws:ecs:${region}:${account}:cluster/zenith-beta-managed`, launchType: "FARGATE",
      platformVersion: "1.4.0", desiredCount: 1, enableExecuteCommand: false,
      deploymentConfiguration: { minimumHealthyPercent: 100, maximumPercent: 200, deploymentCircuitBreaker: { enable: true, rollback: true } },
      networkConfiguration: { awsvpcConfiguration: { subnets: [subnetA, subnetB].sort(), securityGroups: [appSg], assignPublicIp: "DISABLED" } },
      loadBalancers: [{ targetGroupArn: targetGroup, containerName: "web", containerPort: port }] },
    network: { vpcId, applicationGroup: appSg, ingress: [{ fromSecurityGroup: ingressSg, protocol: "tcp", port }],
      egress: [{ toSecurityGroup: endpointSg, protocol: "tcp", port: 443 }, { toPrefixList: s3PrefixList, protocol: "tcp", port: 443 }],
      publicIp: false, defaultInternetRoute: false, allowIpv6Internet: false, twoDistinctAvailabilityZones: true,
      requiredPrivateEndpoints: ["ecr.api", "ecr.dkr", "logs", ...(versioned.length ? ["secretsmanager"] : [])], s3GatewayScope: "region-ecr-layer-bucket-only",
      applicationEgress: "no-general-internet", ingressLoadBalancerOnly: true },
    identities: { taskRole: null, executionRole, executionStatements, registryPublisher: build.publish.role,
      executionTrust: { service:"ecs-tasks.amazonaws.com", sourceAccount:account, sourceRegion:region },
      publisherStatements: [{ actions:["ecr:GetAuthorizationToken"],resources:["*"] },{ actions:["ecr:BatchCheckLayerAvailability","ecr:CompleteLayerUpload","ecr:InitiateLayerUpload","ecr:PutImage","ecr:UploadLayerPart"],resources:[repoArn] }],
      execSession: false },
    registry: { repositoryArn: repoArn, repositoryName: repository, imageTagMutability: "IMMUTABLE", scanOnPush: true,
      currentDigest: imageDigest, lifecycleExpiration: "none", deletion: "retention-aware-operator-only" },
    logging: { group, retentionDays: 7 }, bounds: { taskSlots: 2, cpuUnitsPerTask: 256, memoryMiBPerTask: 512, reserveUntilVerifiedCleanup: true },
  };
}
export type ManagedRuntimePlan = ReturnType<typeof managedRuntimePlan>;

/** Compare an exhaustively NORMALIZED, independently observed projection. Extra permissions/ports/containers are mismatches, not optional. */
export function matchesProjection(expected: unknown, observed: unknown): boolean {
  if (expected === null || typeof expected !== "object") return Object.is(expected, observed);
  if (observed === null || typeof observed !== "object") return false;
  if (Array.isArray(expected)) return Array.isArray(observed) && observed.length === expected.length &&
    expected.every((v, i) => Object.hasOwn(observed, i) && matchesProjection(v, observed[i]));
  if (Array.isArray(observed) || ![Object.prototype, null].includes(Object.getPrototypeOf(observed))) return false;
  const keys = Object.keys(expected);
  return Object.keys(observed).length === keys.length && keys.every(k => Object.hasOwn(observed, k) &&
    matchesProjection((expected as Record<string, unknown>)[k], (observed as Record<string, unknown>)[k]));
}
