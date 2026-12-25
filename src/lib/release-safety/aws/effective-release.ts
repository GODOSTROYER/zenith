/**
 * The configuration a verified ECS release runs with, in a form a rollback can restore exactly.
 *
 * Kept: digests, container ports, environment KEYS and secret references pinned to versions. Never kept: a
 * plain environment value (it stays in the task definition, covered by `configurationDigest`) or a secret value.
 *
 * Secret versions. Task definitions name a secret without a version, so a task reads whatever is AWSCURRENT when
 * it starts. The version is recorded only when `DescribeSecret` shows one AWSCURRENT version and the secret has
 * not been modified since the oldest running task was created. Otherwise the version those tasks hold is not
 * known, the pin says `changed_since_start`, and a later rollback to this release is refused rather than guessed.
 */
import type { TaskDefinition } from "@aws-sdk/client-ecs";
import { DescribeSecretCommand, SecretsManagerClient, type DescribeSecretCommandOutput } from "@aws-sdk/client-secrets-manager";
import { digest } from "@/lib/controlplane/digest";
import { registerInputFrom } from "@/lib/providers/aws/drivers/compute/ecs-operations";
import type { EffectiveRelease, SecretPin } from "../serving";
import { EvidenceUnavailable, read, type AwsEvidenceContext, type EvidenceTiming } from "./support";
import type { EcsServing } from "./ecs-serving";

export const VERSION_ID = /^[A-Za-z0-9-]{32,64}$/;
const SECRET_ARN = /^arn:aws(?:-cn|-us-gov)?:secretsmanager:[a-z0-9-]+:\d{12}:secret:[^:\s]+$/;

export interface SecretReference {
  secretArn: string;
  jsonKey?: string;
  stage?: string;
  versionId?: string;
}

/** `arn:…:secret:<name>[:json-key:version-stage:version-id]` → its parts; `undefined` for anything else (SSM, a bare name). */
export function parseSecretReference(valueFrom: string | undefined): SecretReference | undefined {
  const parts = (valueFrom ?? "").split(":");
  if (parts.length !== 7 && parts.length !== 10) return undefined;
  const secretArn = parts.slice(0, 7).join(":");
  if (!SECRET_ARN.test(secretArn)) return undefined;
  const [jsonKey, stage, versionId] = parts.slice(7);
  return { secretArn, ...(jsonKey ? { jsonKey } : {}), ...(stage ? { stage } : {}), ...(versionId ? { versionId } : {}) };
}

/** The reference ECS resolves to exactly this version (Fargate platform 1.4.0 or later). */
export const pinnedSecretReference = (pin: Pick<SecretPin, "secretArn" | "jsonKey"> & { versionId: string }): string => `${pin.secretArn}:${pin.jsonKey ?? ""}::${pin.versionId}`;

/** Absent, null and empty mean the same to ECS and differ between a request and its description. */
function normalized(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalized);
  if (value === null || typeof value !== "object" || value instanceof Date) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0))
      .map(([k, v]) => [k, normalized(v)])
  );
}

/** Digest of everything a task definition configures except the image and WHICH version of a secret is read. */
export function configurationDigestOf(td: TaskDefinition, containerName: string): string {
  const input = registerInputFrom(td, containerName, "image", []);
  const containerDefinitions = (input.containerDefinitions ?? []).map((c) => ({
    ...c,
    secrets: (c.secrets ?? []).map((s) => {
      const ref = parseSecretReference(s.valueFrom);
      return { name: s.name, valueFrom: ref ? `${ref.secretArn}:${ref.jsonKey ?? ""}` : s.valueFrom };
    }),
  }));
  return digest(normalized({ ...input, tags: undefined, containerDefinitions }));
}

function pinFor(env: string, ref: SecretReference, secret: DescribeSecretCommandOutput, oldestTask: Date | undefined): SecretPin {
  const pin: SecretPin = { env, secretArn: ref.secretArn, ...(ref.jsonKey ? { jsonKey: ref.jsonKey } : {}) };
  if (secret.DeletedDate) return { ...pin, unpinned: "pending_deletion" };
  if (ref.versionId) return { ...pin, versionId: ref.versionId };
  const versions = Object.entries(secret.VersionIdsToStages ?? {}).filter(([, stages]) => stages.includes(ref.stage ?? "AWSCURRENT"));
  if (versions.length !== 1 || !VERSION_ID.test(versions[0][0]) || !oldestTask || !secret.LastChangedDate) return { ...pin, unpinned: "unreadable" };
  if (secret.LastChangedDate.getTime() > oldestTask.getTime()) return { ...pin, unpinned: "changed_since_start" };
  return { ...pin, versionId: versions[0][0] };
}

export async function readEffectiveRelease(ctx: AwsEvidenceContext, serviceAddress: string, serving: EcsServing, timing: EvidenceTiming = {}): Promise<EffectiveRelease> {
  const td = serving.taskDefinition;
  const container = (td.containerDefinitions ?? []).find((c) => c.name === serving.containerName);
  const created = serving.tasks.map((t) => t.createdAt);
  const oldestTask = created.every((d): d is Date => d instanceof Date) && created.length ? new Date(Math.min(...created.map((d) => d.getTime()))) : undefined;
  const sm = ctx.session.client(SecretsManagerClient);
  const described = new Map<string, DescribeSecretCommandOutput | undefined>();
  const secrets: SecretPin[] = [];
  for (const s of (td.containerDefinitions ?? []).flatMap((c) => c.secrets ?? [])) {
    const env = s.name ?? "";
    const ref = parseSecretReference(s.valueFrom);
    if (!ref) {
      secrets.push({ env, secretArn: "", unpinned: "unsupported_reference" });
      continue;
    }
    if (!described.has(ref.secretArn)) {
      described.set(
        ref.secretArn,
        await read(ctx, "A secret's versions", timing, () => sm.send(new DescribeSecretCommand({ SecretId: ref.secretArn }), { abortSignal: ctx.signal })).catch((e: unknown) => {
          if (e instanceof EvidenceUnavailable) return undefined;
          throw e;
        })
      );
    }
    const secret = described.get(ref.secretArn);
    secrets.push(secret ? pinFor(env, ref, secret, oldestTask) : { env, secretArn: ref.secretArn, ...(ref.jsonKey ? { jsonKey: ref.jsonKey } : {}), unpinned: "unreadable" });
  }
  return {
    format: "zenith.effective-release.v1",
    provider: "aws",
    serviceAddress,
    imageDigest: serving.digest,
    taskDefinitionArn: serving.taskDefinitionArn,
    configurationDigest: configurationDigestOf(td, serving.containerName),
    containerName: serving.containerName,
    containerPorts: (container?.portMappings ?? []).flatMap((p) => (p.containerPort ? [p.containerPort] : [])).sort((a, b) => a - b),
    environmentKeys: (container?.environment ?? []).flatMap((e) => (e.name ? [e.name] : [])).sort(),
    secrets: secrets.sort((a, b) => (a.env < b.env ? -1 : a.env > b.env ? 1 : 0)),
    observedAt: ctx.now().toISOString(),
  };
}
