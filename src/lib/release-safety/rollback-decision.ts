/**
 * May this environment go back to an earlier release, and to exactly what?
 *
 * `decideRollback` is pure. It takes what was recorded when that release was verified and what the provider reports
 * now, and returns either the exact restore target (image digest, task definition, configuration digest, secret
 * versions, hostnames) or one non-secret reason to refuse. It runs BEFORE anything changes. It never picks a
 * replacement: a secret version, image or configuration that is gone, or that could not be read, refuses.
 *
 * Limits of a yes: a recorded secret version still exists and is still labelled, which is not a promise that the
 * credential inside it is still accepted by the database or service it opens. Data is never restored.
 */
import type { EffectiveRelease, HostProof } from "./serving";
import type { RollbackSafety } from "./service";
import { IMAGE_DIGEST, type ReleaseRun } from "./types";

export type RestoreSecretFact = { state: "present"; versions: string[] } | { state: "missing" | "pending_deletion" | "unknown" };

/** The provider's answers, read just before the decision. `unknown` always refuses. */
export interface RestoreFacts {
  image: "present" | "missing" | "unknown";
  definition: { state: "present"; configurationDigest: string } | { state: "missing" | "unknown" };
  /** by secret ARN */
  secrets: Record<string, RestoreSecretFact>;
  /** where the service's load balancer registrations send traffic now, and whether secret versions can be pinned */
  service: { state: "present"; attachments: { containerName: string; containerPort: number }[]; pinsSecrets: boolean } | { state: "missing" | "unknown" };
}

export interface RestoreTarget {
  format: "zenith.restore-target.v1";
  releaseRunId: string;
  revisionId?: string;
  serviceAddress: string;
  imageUri: string;
  imageDigest: string;
  taskDefinitionArn: string;
  configurationDigest: string;
  containerName: string;
  containerPorts: number[];
  secrets: { env: string; secretArn: string; jsonKey?: string; versionId: string }[];
  /** the hostnames that must be proven again after the cutover */
  hosts: string[];
}

export type RollbackRefusal =
  | "scheduled_job" | "no_recorded_release" | "release_not_verified" | "hostname_not_proven" | "configuration_not_recorded" | "unsafe_migration"
  | "secret_version_not_recorded" | "secret_missing" | "secret_version_unavailable" | "image_missing"
  | "configuration_missing" | "configuration_changed" | "incompatible_target" | "hostname_changed" | "state_unknown";

export type RollbackDecision = { ok: true; target: RestoreTarget } | { ok: false; code: RollbackRefusal; reason: string };

/** What the application verification of the restored release's own operation recorded about its hostnames. */
export type RecordedProof = "proven" | "not_proven" | "not_recorded";

export interface RollbackDecisionInput {
  scope: { workspaceId: string; environmentId: string; serviceAddress: string };
  /** the saved revision being restored, when the caller restores a revision */
  revisionId?: string;
  /** the release that last served that revision */
  restore: ReleaseRun | null;
  /** the release serving now, if any */
  current: ReleaseRun | null;
  /** `ReleaseSafetyService.rollbackSafety` for the restored digest */
  code: Pick<RollbackSafety, "allowed">;
  proof: RecordedProof;
  facts: RestoreFacts;
}

/** The recorded half of the decision, usable before any provider session is opened. */
export function recordedRelease(input: Omit<RollbackDecisionInput, "facts">): { ok: true; effective: EffectiveRelease } | Extract<RollbackDecision, { ok: false }> {
  const no = (code: RollbackRefusal, reason: string) => ({ ok: false as const, code, reason });
  const { restore: run, scope } = input;
  if (scope.serviceAddress.startsWith("scheduled_job/")) {
    return no("scheduled_job", "This environment has a scheduled job. AWS does not report which image a scheduled job runs, so Zenith has no known-good version of it to go back to. Deploy the version you want as a new deployment instead.");
  }
  if (!run || run.workspaceId !== scope.workspaceId || run.environmentId !== scope.environmentId || run.serviceAddress !== scope.serviceAddress || (input.revisionId !== undefined && run.revisionId !== input.revisionId)) {
    return no("no_recorded_release", "No release of this service is recorded for that revision in this environment.");
  }
  if (run.readback?.status !== "verified" || run.readback.observedDigest !== run.imageDigest || !IMAGE_DIGEST.test(run.imageDigest) || !run.imageUri.endsWith(`@${run.imageDigest}`)) {
    return no("release_not_verified", "That release was never confirmed as the one being served, so it is not a known-good release.");
  }
  const effective = run.readback.effective;
  if (!effective || effective.format !== "zenith.effective-release.v1" || effective.imageDigest !== run.imageDigest || effective.serviceAddress !== run.serviceAddress || !effective.hosts) {
    return no("configuration_not_recorded", "Zenith did not record the configuration and secret versions that release ran with, so it cannot restore it exactly. This applies to every release verified before Zenith began recording them. Deploy that version as a new deployment instead.");
  }
  if (effective.hosts.length > 0 && input.proof !== "proven") return no("hostname_not_proven", "That release was never proven to serve its hostname, so it is not a known-good release.");
  if (!input.code.allowed) return no("unsafe_migration", "A migration that the older code may not understand has run since that release. A rollback does not undo it.");
  const loose = effective.secrets.find((s) => !s.versionId || !s.secretArn);
  if (loose) return no("secret_version_not_recorded", `The version of the secret behind ${loose.env} that release used is not known. A newer version is never used in its place.`);
  const now = input.current?.readback?.effective?.hosts;
  if (now && (now.length !== effective.hosts.length || now.some((h) => !effective.hosts!.includes(h)))) {
    return no("hostname_changed", "The service's hostnames changed since that release, so the same hostnames could not be verified after going back.");
  }
  return { ok: true, effective };
}

export function decideRollback(input: RollbackDecisionInput): RollbackDecision {
  const no = (code: RollbackRefusal, reason: string): RollbackDecision => ({ ok: false, code, reason });
  const recorded = recordedRelease(input);
  if (!recorded.ok) return recorded;
  const { effective } = recorded;
  const run = input.restore!;
  const { image, definition, service, secrets } = input.facts;

  if (image === "missing") return no("image_missing", "The registry no longer has the image that release ran.");
  if (image !== "present") return no("state_unknown", "The registry could not confirm that release's image is still available.");

  for (const pin of effective.secrets) {
    const fact = secrets[pin.secretArn];
    if (!fact || fact.state === "unknown") return no("state_unknown", `The secret behind ${pin.env} could not be checked.`);
    if (fact.state !== "present") return no("secret_missing", `The secret behind ${pin.env} ${fact.state === "missing" ? "no longer exists" : "is scheduled for deletion"}.`);
    if (!fact.versions.includes(pin.versionId!)) return no("secret_version_unavailable", `The version of the secret behind ${pin.env} that release used was revoked or retired. A newer version is never used in its place.`);
  }

  if (definition.state === "missing") return no("configuration_missing", "The task definition that release ran no longer exists.");
  if (definition.state !== "present") return no("state_unknown", "The task definition that release ran could not be read.");
  if (definition.configurationDigest !== effective.configurationDigest) return no("configuration_changed", "The task definition of that release does not match the configuration recorded when it was verified.");

  if (service.state === "missing") return no("incompatible_target", "The service no longer exists, so there is nothing to restore into.");
  if (service.state !== "present") return no("state_unknown", "The service's current state could not be read.");
  if (service.attachments.some((a) => a.containerName !== effective.containerName || !effective.containerPorts.includes(a.containerPort)) || (effective.hosts!.length > 0 && service.attachments.length === 0)) {
    return no("incompatible_target", "The load balancer now sends traffic to a container or port that release does not have.");
  }
  if (effective.secrets.length > 0 && !service.pinsSecrets) return no("incompatible_target", "The service's platform version cannot start tasks with an exact secret version.");

  return {
    ok: true,
    target: {
      format: "zenith.restore-target.v1",
      releaseRunId: run.id,
      ...(run.revisionId ? { revisionId: run.revisionId } : {}),
      serviceAddress: run.serviceAddress,
      imageUri: run.imageUri,
      imageDigest: run.imageDigest,
      taskDefinitionArn: effective.taskDefinitionArn,
      configurationDigest: effective.configurationDigest,
      containerName: effective.containerName,
      containerPorts: [...effective.containerPorts],
      secrets: effective.secrets.map((s) => ({ env: s.env, secretArn: s.secretArn, ...(s.jsonKey ? { jsonKey: s.jsonKey } : {}), versionId: s.versionId! })),
      hosts: [...effective.hosts!],
    },
  };
}

/**
 * Read the recorded application verification (the `summary` of `http_probe` evidence) for one release. `proven`
 * needs an entry for every recorded hostname, naming this exact run and digest.
 */
export function recordedProofOf(summary: Record<string, unknown> | undefined, run: Pick<ReleaseRun, "id" | "imageDigest" | "serviceAddress" | "readback">): RecordedProof {
  const proofs = summary?.proofs;
  if (!Array.isArray(proofs)) return "not_recorded";
  const own = proofs.filter((p): p is { host: string; result: string; imageDigest: string; proof?: Partial<HostProof> } => !!p && typeof p === "object" && (p as { releaseRunId?: unknown }).releaseRunId === run.id && (p as { service?: unknown }).service === run.serviceAddress);
  const hosts = run.readback?.effective?.hosts ?? [];
  const holds = (host: string) => own.some((p) => p.host === host && p.result === "proven" && p.imageDigest === run.imageDigest && p.proof?.verdict === "proven" && p.proof.servedDigest === run.imageDigest);
  return own.length > 0 && hosts.length > 0 && hosts.every(holds) && !own.some((p) => p.result === "contradicted") ? "proven" : "not_proven";
}

/** Whether a running release is the restore target: same image, configuration and secret versions. */
export function matchesTarget(running: EffectiveRelease | undefined, target: Pick<RestoreTarget, "imageDigest" | "configurationDigest" | "secrets">): boolean {
  if (!running || running.imageDigest !== target.imageDigest || running.configurationDigest !== target.configurationDigest || running.secrets.length !== target.secrets.length) return false;
  return target.secrets.every((t) => running.secrets.some((s) => s.env === t.env && s.secretArn === t.secretArn && (s.jsonKey ?? "") === (t.jsonKey ?? "") && s.versionId === t.versionId));
}
