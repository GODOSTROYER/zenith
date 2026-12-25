/**
 * Restoring a recorded ECS release.
 *
 * `readRestoreFacts` is read-only and answers what `decideRollback` asks. `restoreEcsRelease` acts on its yes: it
 * registers a copy of the recorded task definition in which every secret names the exact version that release used,
 * points the service at it, and moves the image pointer the infrastructure plan reads. The recorded definition itself
 * is not reused, because it names secrets without a version and new tasks would read whatever is current.
 *
 * A retry finds the copy this operation already registered. The copy is compared with the target again immediately
 * before the service is updated, so a definition that changed meanwhile stops the restore.
 */
import { DescribeImagesCommand, ECRClient } from "@aws-sdk/client-ecr";
import { DescribeTaskDefinitionCommand, ECSClient, ListTaskDefinitionsCommand, RegisterTaskDefinitionCommand, UpdateServiceCommand, type Tag, type TaskDefinition } from "@aws-sdk/client-ecs";
import { DescribeSecretCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { StepFailedError } from "@/lib/execution/errors";
import { registerInputFrom, setImagePointer } from "@/lib/providers/aws/drivers/compute/ecs-operations";
import { describeService, locateService } from "@/lib/providers/aws/drivers/compute/ecs-read";
import { ecrCoordinates, parseImageRef } from "@/lib/providers/aws/drivers/compute/support/image";
import { assertNodeTags, lowerTagMap } from "@/lib/providers/aws/drivers/compute/support/sdk";
import type { ArtifactSpec } from "@/lib/resources/specs";
import type { ResourceNode } from "@/lib/resources/types";
import type { RestoreFacts, RestoreSecretFact, RestoreTarget } from "../rollback-decision";
import type { EffectiveRelease } from "../serving";
import { configurationDigestOf, parseSecretReference, pinnedSecretReference, VERSION_ID } from "./effective-release";
import { EvidenceUnavailable, read, type AwsEvidenceContext, type EvidenceTiming } from "./support";

const absent = (e: unknown): "missing" | "unknown" => {
  if (e instanceof EvidenceUnavailable) return e.code === "not_found" ? "missing" : "unknown";
  throw e;
};

/** ECS reads a `<json-key>::<version-id>` reference on platform 1.4.0 and later; `LATEST` is 1.4.0 or later. */
const pinsSecrets = (launchType: string | undefined, platform: string | undefined): boolean => {
  if (launchType === "EC2" || launchType === "EXTERNAL") return false;
  if (!platform || platform === "LATEST") return true;
  const [major, minor] = platform.split(".").map(Number);
  return major > 1 || (major === 1 && minor >= 4);
};

async function describeDefinition(ctx: AwsEvidenceContext, ecs: ECSClient, arn: string, timing: EvidenceTiming) {
  return read(ctx, "The recorded task definition", timing, async () => {
    try {
      return await ecs.send(new DescribeTaskDefinitionCommand({ taskDefinition: arn, include: ["TAGS"] }), { abortSignal: ctx.signal });
    } catch (e) {
      // ECS answers ClientException, not a not-found error, for a definition that does not exist
      if ((e as { name?: string }).name === "ClientException" && /unable to describe task definition/i.test((e as Error).message)) throw new EvidenceUnavailable("not_found", "The recorded task definition does not exist.");
      throw e;
    }
  });
}

export async function readRestoreFacts(ctx: AwsEvidenceContext, service: ResourceNode, input: { imageUri: string; release: EffectiveRelease }, timing: EvidenceTiming = {}): Promise<RestoreFacts> {
  const { imageUri, release } = input;
  const options = { abortSignal: ctx.signal };

  let image: RestoreFacts["image"] = "unknown";
  const ref = parseImageRef(imageUri);
  const coords = ecrCoordinates(ref);
  if (coords && ref.digest && coords.account === ctx.session.accountId && coords.region === ctx.region) {
    const ecr = ctx.session.client(ECRClient);
    image = await read(ctx, "The image", timing, async () => {
      try {
        const r = await ecr.send(new DescribeImagesCommand({ repositoryName: coords.repository, imageIds: [{ imageDigest: ref.digest }] }), options);
        return (r.imageDetails ?? []).some((d) => d.imageDigest === ref.digest) ? ("present" as const) : ("missing" as const);
      } catch (e) {
        if (["ImageNotFoundException", "RepositoryNotFoundException"].includes((e as { name?: string }).name ?? "")) return "missing" as const;
        throw e;
      }
    }).catch(absent);
  }

  const secrets: Record<string, RestoreSecretFact> = {};
  const sm = ctx.session.client(SecretsManagerClient);
  for (const arn of new Set(release.secrets.map((s) => s.secretArn).filter(Boolean))) {
    secrets[arn] = await read(ctx, "A secret's versions", timing, () => sm.send(new DescribeSecretCommand({ SecretId: arn }), options)).then(
      (s): RestoreSecretFact => (s.DeletedDate ? { state: "pending_deletion" } : { state: "present", versions: Object.entries(s.VersionIdsToStages ?? {}).filter(([, stages]) => stages.length > 0).map(([id]) => id) }),
      (e: unknown): RestoreSecretFact => ({ state: absent(e) })
    );
  }

  const ecs = ctx.session.client(ECSClient);
  const definition = await describeDefinition(ctx, ecs, release.taskDefinitionArn, timing).then(
    ({ taskDefinition: td }): RestoreFacts["definition"] => (td?.family ? { state: "present", configurationDigest: configurationDigestOf(td, release.containerName) } : { state: "unknown" }),
    (e: unknown): RestoreFacts["definition"] => ({ state: absent(e) })
  );

  const now = await read(ctx, "The service", timing, async (): Promise<RestoreFacts["service"]> => {
    const located = await locateService(ctx, service, service.externalRef);
    if (!located.ok) return { state: "unknown" };
    const s = await describeService(ctx, ecs, located.value);
    if (!s) return { state: "missing" };
    assertNodeTags(ctx, service, lowerTagMap(s.tags), "The ECS service");
    return { state: "present", attachments: (s.loadBalancers ?? []).flatMap((l) => (l.containerName && l.containerPort ? [{ containerName: l.containerName, containerPort: l.containerPort }] : [])), pinsSecrets: pinsSecrets(s.launchType, s.platformVersion) };
  }).catch((e: unknown): RestoreFacts["service"] => {
    absent(e);
    return { state: "unknown" };
  });
  return { image, secrets, definition, service: now };
}

/** The recorded definition with this image and every secret pinned; throws when a secret has no recorded version. */
function pinnedDefinition(td: TaskDefinition, target: RestoreTarget): TaskDefinition {
  return {
    ...td,
    containerDefinitions: (td.containerDefinitions ?? []).map((c) => ({
      ...c,
      ...(c.secrets?.length
        ? {
            secrets: c.secrets.map((s) => {
              const ref = parseSecretReference(s.valueFrom);
              const pin = target.secrets.find((p) => p.env === s.name && p.secretArn === ref?.secretArn && (p.jsonKey ?? "") === (ref?.jsonKey ?? ""));
              if (!pin || !VERSION_ID.test(pin.versionId)) throw new StepFailedError(`The secret behind ${s.name} has no recorded version; nothing was restored.`);
              return { name: s.name, valueFrom: pinnedSecretReference(pin) };
            }),
          }
        : {}),
    })),
  };
}

const secretRefs = (td: TaskDefinition): string => JSON.stringify((td.containerDefinitions ?? []).map((c) => [c.name, (c.secrets ?? []).map((s) => [s.name, s.valueFrom]).sort()]));

/** Exactly the target: image, configuration and every secret version. */
function isTarget(td: TaskDefinition | undefined, pinned: TaskDefinition, target: RestoreTarget): td is TaskDefinition {
  return !!td && td.containerDefinitions?.find((c) => c.name === target.containerName)?.image === target.imageUri && configurationDigestOf(td, target.containerName) === target.configurationDigest && secretRefs(td) === secretRefs(pinned);
}

export async function restoreEcsRelease(ctx: AwsEvidenceContext, node: ResourceNode, target: RestoreTarget, timing: EvidenceTiming = {}): Promise<{ detail: string; taskDefinitionArn: string }> {
  const options = { abortSignal: ctx.signal };
  const ecs = ctx.session.client(ECSClient);
  if (target.serviceAddress !== node.address) throw new StepFailedError("The restore target belongs to another service; nothing was changed.");
  if (!ctx.operationId) throw new StepFailedError("A restore needs an operation; nothing was changed.");
  const located = await locateService(ctx, node, node.externalRef);
  if (!located.ok) throw new StepFailedError(`The service of ${node.address} could not be located; nothing was changed.`);
  const service = await describeService(ctx, ecs, located.value);
  if (!service) throw new StepFailedError(`The service of ${node.address} does not exist; nothing was changed.`);
  assertNodeTags(ctx, node, lowerTagMap(service.tags), "The ECS service");

  const { taskDefinition: recorded, tags } = await describeDefinition(ctx, ecs, target.taskDefinitionArn, timing);
  if (!recorded?.family || configurationDigestOf(recorded, target.containerName) !== target.configurationDigest) throw new StepFailedError("The recorded task definition no longer matches the release being restored; nothing was changed.");
  const pinned = pinnedDefinition(recorded, target);

  let restored: TaskDefinition | undefined;
  const listed = await ecs.send(new ListTaskDefinitionsCommand({ familyPrefix: recorded.family, status: "ACTIVE", sort: "DESC", maxResults: 10 }), options);
  for (const arn of listed.taskDefinitionArns ?? []) {
    const d = await ecs.send(new DescribeTaskDefinitionCommand({ taskDefinition: arn, include: ["TAGS"] }), options);
    if (lowerTagMap(d.tags)["zenith:operation"] === ctx.operationId && d.taskDefinition?.family === recorded.family && isTarget(d.taskDefinition, pinned, target)) {
      restored = d.taskDefinition;
      break;
    }
  }
  if (!restored) {
    const inherited = Object.entries(lowerTagMap(tags)).filter(([k]) => !k.startsWith("aws:") && k !== "zenith:operation" && k !== "zenith:fence");
    const registerTags: Tag[] = [...inherited.map(([key, value]) => ({ key, value })), { key: "zenith:operation", value: ctx.operationId }, ...(ctx.fence ? [{ key: "zenith:fence", value: `${ctx.fence.scope}:${ctx.fence.token}`.slice(0, 256) }] : [])];
    restored = (await ecs.send(new RegisterTaskDefinitionCommand(registerInputFrom(pinned, target.containerName, target.imageUri, registerTags)), options)).taskDefinition;
  }
  if (!restored?.taskDefinitionArn || !isTarget(restored, pinned, target)) throw new StepFailedError("ECS did not register the release being restored as requested; the service was not changed.");

  if (service.taskDefinition !== restored.taskDefinitionArn) await ecs.send(new UpdateServiceCommand({ cluster: located.value.cluster, service: located.value.service, taskDefinition: restored.taskDefinitionArn }), options);
  // A later infrastructure apply renders a built service from this pointer. If it cannot be written the step is retried;
  // everything above finds its own work and does it once.
  if ((node.spec.artifact as ArtifactSpec | undefined)?.type === "built") await setImagePointer(ctx, node, target.imageUri);
  return { taskDefinitionArn: restored.taskDefinitionArn, detail: `Restoring ${target.imageDigest.slice(0, 19)} with its recorded configuration and ${target.secrets.length} pinned secret version(s).` };
}
