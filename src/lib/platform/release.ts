/** Provider-selected release ports. AWS launches use PostgreSQL authority; sessions never leave a call. */
import { ECRClient, DescribeRepositoriesCommand } from "@aws-sdk/client-ecr";
import { ECSClient, DescribeTaskDefinitionCommand, DescribeTasksCommand, RunTaskCommand } from "@aws-sdk/client-ecs";
import type { AwsSession } from "@/lib/credentials/types";
import type { Sql } from "@/lib/controlplane/types";
import { BuildLaunchError } from "@/lib/controlplane/db/repos/build-launches";
import type { DriverContext } from "@/lib/drivers/types";
import type { ResourceNode } from "@/lib/resources/types";
import type { ArtifactSpec } from "@/lib/resources/specs";
import { digest } from "@/lib/controlplane/digest";
import { StepFailedError, type BuildPort, type MigrationsPort, type WorkloadsPort } from "@/lib/execution";
import { startBuild, waitForBuild, deployImage, waitForServiceSteady } from "@/lib/providers/aws/drivers/compute";
import { describeService, locateService } from "@/lib/providers/aws/drivers/compute/ecs-read";
import { assertNodeTags, lowerTagMap, sleep } from "@/lib/providers/aws/drivers/compute/support/sdk";
import { nodeName } from "@/lib/providers/aws/drivers/shared";
import { createGcpBuildPort, createGcpWorkloadsPort, createGcpMigrationsPort } from "./release-gcp";
import { createOciBuildPort, createOciWorkloadsPort, createOciMigrationsPort } from "./release-oci";
import { createAzureBuildPort, createAzureWorkloadsPort, createAzureMigrationsPort, createAzureReleaseLaunchJournal, type AzureBuildOptions } from "./release-azure";
import { startBuildOnce } from "@/lib/effects/build-launch";
import { progressiveUnsupportedReason } from "@/lib/release-safety/rollout";
import { managedOperationOf } from "@/lib/managed-aws/facade";
import { createManagedReleasePorts, type ManagedReleaseOptions } from "@/lib/managed-aws/release";
import type { ManagedSubstratePort } from "@/lib/providers/zenith/managed-port";
import { createZenithBuildPort, createKubernetesBuildPort } from "@/lib/providers/kubernetes/build";
import { createZenithWorkloadsPort, createZenithMigrationsPort } from "./release-zenith";
import { createKubernetesWorkloadsPort, createKubernetesMigrationsPort } from "./release-k8s";
import { restorePortOf, servingProofOf, type ReleaseRestorePort, type ServingProofPort, type ServingReadback } from "@/lib/release-safety/serving";
import { readRestoreFacts, restoreEcsRelease } from "@/lib/release-safety/aws/restore";
import { proveAwsHost, type HostProofOptions } from "@/lib/release-safety/aws/host-proof";
import { readEcsServing } from "@/lib/release-safety/aws/ecs-serving";
import { readEffectiveRelease } from "@/lib/release-safety/aws/effective-release";
import type { EvidenceTiming } from "@/lib/release-safety/aws/support";

/** Dispatch on the environment's driver context, then each adapter verifies its broker session. */
export function createReleasePorts(options: { db?: Sql; azure?: AzureBuildOptions; managed?: ManagedSubstratePort; aws?: AwsWorkloadsOptions; managedAws?: ManagedReleaseOptions } = {}): { build: BuildPort; workloads: WorkloadsPort & ServingProofPort & { restore: ReleaseRestorePort }; migrations: MigrationsPort } {
  const azure = { ...options.azure, launches: options.azure?.launches ?? (options.db ? createAzureReleaseLaunchJournal(options.db) : undefined) };
  const ports: Record<string, { build: BuildPort; workloads: WorkloadsPort; migrations: MigrationsPort }> = {
    aws: { build: createAwsBuildPort(options.db), workloads: createAwsWorkloadsPort(options.aws), migrations: createAwsMigrationsPort() },
    gcp: { build: createGcpBuildPort(), workloads: createGcpWorkloadsPort(), migrations: createGcpMigrationsPort() },
    azure: { build: createAzureBuildPort(azure), workloads: createAzureWorkloadsPort(), migrations: createAzureMigrationsPort(azure.launches) },
    kubernetes: { build: createKubernetesBuildPort(), workloads: createKubernetesWorkloadsPort(), migrations: createKubernetesMigrationsPort() },
    oci: { build: createOciBuildPort(), workloads: createOciWorkloadsPort(), migrations: createOciMigrationsPort() },
    // PROD-MAN-01: the Zenith-operated cluster. Present only when a managed substrate is composed (never faked).
    ...(options.managed ? { zenith: { build: createZenithBuildPort({ managed: options.managed }), workloads: createZenithWorkloadsPort(options.managed), migrations: createZenithMigrationsPort() } } : {}),
  };
  // Zenith Managed AWS shares the provider key with customer accounts; the session, not the provider, says which one it is.
  const managedAws = createManagedReleasePorts(options.managedAws ?? {});
  const select = (ctx: DriverContext) => {
    if (managedOperationOf(ctx.session)) return managedAws;
    if (ctx.provider === "zenith" && !("zenith" in ports)) throw new StepFailedError("Zenith-managed release requires the managed substrate; set the ZENITH_MANAGED_* configuration.");
    if (ctx.provider !== "aws" && ctx.provider !== "gcp" && ctx.provider !== "azure" && ctx.provider !== "kubernetes" && ctx.provider !== "oci" && ctx.provider !== "zenith") throw new StepFailedError("Release ports are unavailable for this provider.");
    if ((ctx.session as { provider?: string } | undefined)?.provider !== ctx.provider) throw new StepFailedError("Release provider does not match the broker session.");
    return ports[ctx.provider];
  };
  return {
    build: { startBuild: async (ctx, input) => ctx.provider === "aws" ? select(ctx).build.startBuild(ctx, input) : startBuildOnce(options.db, ctx, input, select(ctx).build), waitForBuild: async (ctx, handle, opts) => select(ctx).build.waitForBuild(ctx, handle, opts) },
    workloads: {
      deployImage: async (ctx, node, image, opts) => select(ctx).workloads.deployImage(ctx, node, image, opts),
      waitSteady: async (ctx, node, opts) => select(ctx).workloads.waitSteady(ctx, node, opts),
      // Optional capabilities: an adapter that lacks one reports it plainly instead of faking it.
      readServing: async (ctx, node) => {
        const read = select(ctx).workloads.readServing;
        return read ? read(ctx, node) : { supported: false, detail: "This provider's release adapter cannot read the serving digest." };
      },
      proveServing: async (ctx, input) => {
        const prover = servingProofOf(select(ctx).workloads);
        if (prover) return prover.proveServing(ctx, input);
        return {
          host: input.host, path: input.path, urlPath: input.urlPath, verdict: "unproven", attempts: 0, checkedAt: ctx.now().toISOString(),
          links: [{ step: "load_balancer", verdict: "unproven", code: "not_supported", detail: "This provider's release adapter cannot tie a hostname to the image it serves." }],
        };
      },
      restore: {
        supported: (ctx) => restorePortOf(select(ctx).workloads)?.supported(ctx) ?? false,
        readFacts: async (ctx, node, input) => {
          const port = restorePortOf(select(ctx).workloads);
          if (!port) throw new StepFailedError("This provider's release adapter cannot restore a recorded release.");
          return port.readFacts(ctx, node, input);
        },
        restore: async (ctx, node, target) => {
          const port = restorePortOf(select(ctx).workloads);
          if (!port) throw new StepFailedError("This provider's release adapter cannot restore a recorded release.");
          return port.restore(ctx, node, target);
        },
      },
      progressive: {
        support: async (ctx, node) => {
          const p = select(ctx).workloads.progressive;
          return p ? p.support(ctx, node) : { supported: false, reason: progressiveUnsupportedReason(ctx.provider, node.kind) };
        },
        stageCandidate: async (ctx, node, image, opts) => {
          const p = select(ctx).workloads.progressive;
          if (!p) throw new StepFailedError(progressiveUnsupportedReason(ctx.provider, node.kind));
          return p.stageCandidate(ctx, node, image, opts);
        },
        abort: async (ctx, node, input) => {
          const p = select(ctx).workloads.progressive;
          if (!p) throw new StepFailedError(progressiveUnsupportedReason(ctx.provider, node.kind));
          return p.abort(ctx, node, input);
        },
        setTrafficPercent: async (ctx, node, input) => {
          const p = select(ctx).workloads.progressive;
          if (!p) throw new StepFailedError(progressiveUnsupportedReason(ctx.provider, node.kind));
          return p.setTrafficPercent(ctx, node, input);
        },
      },
    },
    migrations: { runOneOffTask: async (ctx, node, command, opts) => select(ctx).migrations.runOneOffTask(ctx, node, command, opts) },
  };
}

const awsContext = (ctx: DriverContext): DriverContext<AwsSession> => {
  const session = ctx.session as Partial<AwsSession> | undefined;
  if (session?.provider !== "aws") throw new StepFailedError("This release helper requires an AWS session.");
  return { ...ctx, session: session as AwsSession };
};

export function createAwsBuildPort(db?: Sql): BuildPort {
  // Receipt-bound executed settings provide output identity across workers.
  return {
    async startBuild(ctx, input) {
      return startBuild(awsContext(ctx), input.pipeline, { sourceS3Key: input.source.s3Key, sourceDigest: input.source.digest, externalId: input.pipeline.externalRef, service:input.service }, db);
    },
    async waitForBuild(ctx, handle, opts) {
      if ((db as Sql & {kind?:string} | undefined)?.kind !== "postgres") throw new BuildLaunchError();
      const aws = awsContext(ctx);
      const result = await waitForBuild(aws, handle.buildId, opts, db);
      // A polling deadline is not provider termination. Preserve the retained
      // accepted writer as uncertain instead of classifying a clean failure.
      if (result.status === "WAIT_TIMEOUT") throw new BuildLaunchError();
      if (result.status !== "SUCCEEDED") return { status: result.status === "STOPPED" ? "stopped" : ["TIMED_OUT", "WAIT_TIMEOUT"].includes(result.status) ? "timed_out" : "failed", detail: result.failureReason ?? result.failedPhase ?? result.status };
      const uri = result.repositoryUri;
      if (!uri || !result.imageDigest) throw new BuildLaunchError();
      const match = /^(\d{12})\.dkr\.ecr\.([a-z0-9-]+)\.amazonaws\.com\/([a-z0-9._/-]+)$/.exec(uri);
      if (!match || match[1] !== aws.session.accountId || match[2] !== aws.region) throw new StepFailedError("Build output registry is outside this AWS session.");
      const repos = await aws.session.client(ECRClient).send(new DescribeRepositoriesCommand({ repositoryNames: [match[3]] }), { abortSignal: ctx.signal });
      if (!repos.repositories?.some((r) => r.repositoryUri === uri)) throw new StepFailedError("Build output repository could not be verified.");
      return { status: "succeeded", digest: result.imageDigest, imageUri: `${uri}@${result.imageDigest}`, ...(result.attestation ? { attestation: result.attestation } : {}) };
    },
  };
}

export interface AwsWorkloadsOptions {
  /** pacing of the evidence reads; tests replace the pauses */
  timing?: EvidenceTiming;
  /** the independent HTTPS request; tests use a local server and certificate authority */
  https?: HostProofOptions;
}

export type AwsWorkloadsPort = Omit<WorkloadsPort, "readServing"> & { readServing(ctx: DriverContext, service: ResourceNode): Promise<ServingReadback> } & ServingProofPort & { restore: ReleaseRestorePort };

export function createAwsWorkloadsPort(options: AwsWorkloadsOptions = {}): AwsWorkloadsPort {
  return {
    async deployImage(ctx, service, image) {
      const artifact = service.spec.artifact as ArtifactSpec | undefined;
      if (artifact?.type === "image") {
        // These task definitions belong to tofu, rather than the built-image
        // pointer. A build step can still return their already pinned image.
        if (artifact.ref !== image.uri || !/@sha256:[a-f0-9]{64}$/.test(image.uri)) throw new StepFailedError("Pin this image digest in the manifest before deploying it.");
        return { detail: "The manifest's pinned image was applied by OpenTofu; waiting for ECS steady state." };
      }
      const result = await deployImage(awsContext(ctx), service, { image: image.uri, externalId: service.externalRef });
      if (!result.ok) throw new StepFailedError(result.summary);
      return { detail: result.summary };
    },
    async waitSteady(ctx, service, opts) {
      const result = await waitForServiceSteady(awsContext(ctx), service, opts);
      return { steady: result.state === "steady", detail: result.state };
    },
    /** What the service's running tasks report. A digest is returned only for one complete, settled reading. */
    async readServing(ctx, service): Promise<ServingReadback> {
      if (service.kind !== "container_service") return { supported: false, detail: "Only ECS services report what they are serving." };
      const aws = awsContext(ctx);
      const serving = await readEcsServing(aws, service, options.timing);
      if (serving.state === "unknown") return { supported: true, steady: false, detail: `${serving.code}: ${serving.detail}` };
      const effective = await readEffectiveRelease(aws, service.address, serving, options.timing);
      const tasks = `${serving.tasks.length} running task${serving.tasks.length === 1 ? "" : "s"}`;
      return { supported: true, steady: true, digest: serving.digest, effective, detail: `${tasks} of one completed deployment report this digest${serving.rolledBack ? "; ECS rolled a failed deployment back to it" : ""}` };
    },
    proveServing: async (ctx, input) => proveAwsHost(awsContext(ctx), input, options.https, options.timing),
    restore: {
      supported: () => true,
      readFacts: async (ctx, service, input) => readRestoreFacts(awsContext(ctx), service, input, options.timing),
      restore: async (ctx, service, target) => restoreEcsRelease(awsContext(ctx), service, target, options.timing),
    },
  };
}

/**
 * The compute group has no run-one-off helper at this integration base.
 * Use its tag-scoped service resolver and the service's OWN task/network.
 * A stable ECS clientToken prevents duplicate launches; unknown exits refuse
 * to claim success. This adapter has contract evidence only.
 */
export function createAwsMigrationsPort(): MigrationsPort {
  return {
    async runOneOffTask(ctx, node, command, opts) {
      const aws = awsContext(ctx);
      if (!command.length || command.some((arg) => typeof arg !== "string" || arg.includes("\0"))) throw new StepFailedError("Migration command must be a nonempty argv vector.");
      const loc = await locateService(aws, node, node.externalRef);
      if (!loc.ok) throw new StepFailedError("Migration service could not be located.");
      const ecs = aws.session.client(ECSClient);
      const service = await describeService(aws, ecs, loc.value);
      if (!service?.taskDefinition || !service.networkConfiguration?.awsvpcConfiguration) throw new StepFailedError("Migration service has no task definition or VPC configuration.");
      assertNodeTags(aws, node, lowerTagMap(service.tags), "Migration service");
      const td = (await ecs.send(new DescribeTaskDefinitionCommand({ taskDefinition: service.taskDefinition }), { abortSignal: ctx.signal })).taskDefinition;
      const container = td?.containerDefinitions?.find((c) => c.name === nodeName(node.address)) ?? td?.containerDefinitions?.[0];
      if (!container?.name) throw new StepFailedError("Migration container could not be identified.");
      const launched = await ecs.send(new RunTaskCommand({ cluster: loc.value.cluster, taskDefinition: service.taskDefinition, launchType: "FARGATE", count: 1, clientToken: digest(opts.idempotencyKey), networkConfiguration: service.networkConfiguration, overrides: { containerOverrides: [{ name: container.name, command: [...command] }] }, tags: Object.entries(ctx.tags ?? {}).map(([key, value]) => ({ key, value })) }), { abortSignal: ctx.signal });
      const task = launched.tasks?.[0]?.taskArn;
      if (!task || launched.tasks?.length !== 1 || launched.failures?.length) throw new Error("Migration launch did not return a single task; its outcome must be reconciled.");
      const deadline = Date.now() + opts.timeoutMs;
      for (;;) {
        const res = await ecs.send(new DescribeTasksCommand({ cluster: loc.value.cluster, tasks: [task] }), { abortSignal: ctx.signal });
        const observed = res.tasks?.[0];
        if (!observed || res.failures?.length) throw new Error("Migration task state is unknown.");
        if (observed.lastStatus === "STOPPED") {
          const exitCode = observed.containers?.find((c) => c.name === container.name)?.exitCode;
          if (exitCode === undefined) throw new Error("Migration task stopped without an observed exit code.");
          return { exitCode };
        }
        if (Date.now() + 1000 > deadline) throw new Error("Migration task timed out; outcome is unknown.");
        await sleep(1000, ctx.signal);
      }
    },
  };
}
