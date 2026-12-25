/**
 * Read-only basis for reviewing a code rollback. A revision number, mutable tag,
 * "cutover" without readback, or an arbitrary older run is not a rollback baseline.
 * The reducer consumes server-owned product history, a terminal platform operation,
 * its write-once reviewed semantics and its own plan apply + release records.
 */
import { digest } from "@/lib/controlplane/digest";
import type { EvidenceRecord, OperationRecord } from "@/lib/controlplane/types";
import type { Deployment, Environment, Revision } from "@/lib/domain/types";
import { readExecutableSemantics, SEMANTICS_FORMAT } from "@/lib/execution/semantics/digest";
import type { ApprovedSemanticsRecord } from "@/lib/execution/semantics/store";
import { recordedProofOf } from "./rollback-decision";
import { HEX64, IMAGE_DIGEST, type ReleaseRun } from "./types";

type Scope = Pick<Environment, "id" | "projectId" | "deployedRevisionId" | "activeDeploymentId">;
export type RollbackHold =
  | "no_previous_revision" | "not_current" | "newer_history" | "another_deployment" | "previous_run_unknown"
  | "previous_run_ambiguous" | "history_unavailable" | "unsupported_manifest"
  | "operation_unverified" | "configuration_unverified" | "image_unverified";

/** Which part of the release evidence is absent, when `reason` alone does not say. */
export type RollbackGap = "runtime_configuration" | "secret_versions" | "hostname_proof";

export type RollbackBaseline =
  | { state: "held"; reason: RollbackHold; missing?: RollbackGap }
  | {
      state: "recorded";
      revisionNumber: number;
      imageDigest: string;
      appliedPlanConfigurationDigest: string;
      /** digest of the task definition that ran, without its image and secret version selectors */
      runtimeConfigurationDigest: string;
      /** how many secret references are recorded with an exact version; the references themselves are not returned */
      pinnedSecretVersions: number;
      /** hostnames proven to serve this image when that release was verified. Says nothing about now. */
      provenHosts: string[];
      provenAt: string;
      /** Hash of the exact recorded tuple. Not a grant and not a statement about current AWS state. */
      baselineDigest: string;
    };

type Selection = { previous: Deployment } | { reason: RollbackHold };
const timestamp = (value: string | undefined) => Date.parse(value ?? "");
const validSpan = (start: number, end: number) => Number.isFinite(start) && Number.isFinite(end) && end >= start;
const inRange = (at: string, start: number, end: number) => {
  const observed = timestamp(at);
  return observed >= start && observed <= end;
};

export function chooseRollbackBaseline(
  current: Deployment,
  environment: Scope,
  history: readonly Deployment[],
): Selection {
  if (current.status !== "succeeded" || current.executor !== "workflow" || !current.operationId
    || current.projectId !== environment.projectId || current.environmentId !== environment.id
    || current.revisionId !== environment.deployedRevisionId) return { reason: "not_current" };
  if (environment.activeDeploymentId) return { reason: "another_deployment" };
  if (!current.previousRevisionId || current.previousRevisionId === current.revisionId) return { reason: "no_previous_revision" };

  const created = timestamp(current.createdAt);
  if (!validSpan(created, timestamp(current.endedAt))) return { reason: "history_unavailable" };
  const siblings = history.filter(d => d.id !== current.id && d.projectId === current.projectId && d.environmentId === current.environmentId);
  // A second run of the same revision can move or partially change what's serving without changing its revision ID.
  if (siblings.some(d => !Number.isFinite(timestamp(d.createdAt)))) return { reason: "history_unavailable" };
  if (siblings.some(d => timestamp(d.createdAt) >= created)) return { reason: "newer_history" };

  const candidates = siblings.filter(d => d.revisionId === current.previousRevisionId && d.status === "succeeded");
  // There is no previousDeploymentId in historical records. Do not guess which image was serving
  // when multiple successful runs used the same saved revision or retry against an older one.
  if (candidates.length > 1) return { reason: "previous_run_ambiguous" };
  const previous = candidates[0];
  if (!previous || previous.executor !== "workflow" || !previous.operationId || previous.operationId === current.operationId
    || !validSpan(timestamp(previous.createdAt), timestamp(previous.endedAt)) || timestamp(previous.endedAt) > created)
    return { reason: "previous_run_unknown" };
  const otherSuccesses = siblings.filter(d => d.id !== previous.id && d.status === "succeeded");
  // A malformed successful row can hide the true predecessor. Missing or
  // inconsistent timestamps are not evidence that it served earlier.
  if (otherSuccesses.some(d => !validSpan(timestamp(d.createdAt), timestamp(d.endedAt))))
    return { reason: "history_unavailable" };
  if (otherSuccesses.some(d => timestamp(d.endedAt) >= timestamp(previous.endedAt)))
    return { reason: "previous_run_ambiguous" };
  return { previous };
}

/** The first guided AWS lane: one managed web workload. Don't infer artifact completeness for native/mixed/multi-service graphs. */
function guidedWorkload(revision: Revision): string | undefined {
  const { manifest } = revision;
  if (!Array.isArray(manifest.services)) return;
  const service = manifest.services[0];
  if (manifest.services.length !== 1 || !service || service.kind !== "web" || service.ownership !== "managed"
    || !["git", "image"].includes(service.source?.type)) return;
  if (manifest.version === 2 && (manifest.native?.length || Object.keys(manifest.nodePlacement ?? {}).length ||
    (manifest.placement && !["aws", "auto"].includes(manifest.placement.provider)))) return;
  return `container_service/${service.name}`;
}

const held = (reason: RollbackHold, missing?: RollbackGap): RollbackBaseline => ({ state: "held", reason, ...(missing ? { missing } : {}) });
const componentDigest = (component: "revision" | "configuration" | "savedPlan", value: unknown) =>
  digest({ format: SEMANTICS_FORMAT, component, value });
const isSha256 = (v: unknown): v is string => typeof v === "string" && HEX64.test(v);

export function verifyRollbackBaseline(input: {
  workspaceId: string;
  previous: Deployment;
  revision: Revision | null;
  operation: OperationRecord | null;
  reviewed: ApprovedSemanticsRecord | null;
  applyEvidence: readonly EvidenceRecord[];
  releases: readonly ReleaseRun[];
  /** `http_probe` evidence of the same operation */
  probeEvidence: readonly EvidenceRecord[];
}): RollbackBaseline {
  const { workspaceId, previous, revision, operation: op, reviewed } = input;
  const { projectId, environmentId, revisionId, operationId } = previous;
  if (!revision || revision.id !== revisionId || revision.projectId !== projectId || !revision.manifest) return held("history_unavailable");
  const address = guidedWorkload(revision);
  if (!address) return held("unsupported_manifest");

  const bound = op?.proposal.input as Record<string, unknown> | undefined;
  const start = timestamp(op?.startedAt);
  const end = timestamp(op?.finishedAt);
  const proposalScope = op?.proposal.scope;
  if (!op || op.status !== "succeeded" || !validSpan(start, end) || previous.status !== "succeeded" || previous.executor !== "workflow"
    || op.id !== operationId || op.workspaceId !== workspaceId || op.projectId !== projectId || op.environmentId !== environmentId
    || !["deployment.deploy", "deployment.rollback"].includes(op.capability) || op.capability !== op.proposal.capability
    || bound?.deploymentId !== previous.id || bound?.revisionId !== revisionId
    || proposalScope?.workspaceId !== workspaceId || proposalScope?.projectId !== projectId || proposalScope?.environmentId !== environmentId
    || op.proposalDigest !== digest(op.proposal) || op.inputDigest !== digest(op.proposal.input)) return held("operation_unverified");

  const plan = op.planDigest;
  const semantics = readExecutableSemantics(reviewed?.semantics);
  const manifestDigest = digest(revision.manifest);
  if (!isSha256(plan) || !reviewed || !semantics || reviewed.workspaceId !== workspaceId || reviewed.operationId !== op.id
    || reviewed.planDigest !== plan || semantics.components.savedPlan !== componentDigest("savedPlan", { planDigest: plan })
    || semantics.components.revision !== componentDigest("revision", { id: revisionId, deployedRevisionId: previous.previousRevisionId ?? null, manifestDigest }))
    return held("configuration_unverified");

  // Accept only the execution worker's successful apply evidence for that exact reviewed config.
  // An approval, plan artifact or a hash of today's draft does not prove anything was applied.
  const applied = input.applyEvidence.filter(e => {
    if (e.workspaceId !== workspaceId || e.operationId !== op.id || e.kind !== "tofu_apply" || e.simulated !== false
      || e.summary.planDigest !== plan || e.summary.exitCode !== 0 || !isSha256(e.summary.configDigest)
      || !isSha256(e.summary.outputsDigest) || !inRange(e.createdAt, start, end)) return false;
    const counts = e.summary.applied as Record<string, unknown> | undefined;
    const values = [counts?.create, counts?.update, counts?.delete, counts?.replace];
    if (!values.every((n): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0)) return false;
    return e.digest === digest({ planDigest: plan, outputsDigest: e.summary.outputsDigest, applied: values.reduce((sum, n) => sum + n, 0) })
      && semantics.components.configuration === componentDigest("configuration", { configDigest: e.summary.configDigest });
  });
  if (applied.length !== 1) return held("configuration_unverified");

  // Require one complete, matching readback from this release operation, not a per-service
  // newest-digest lookup which can borrow an image from a different deploy of the same revision.
  const runs = input.releases.filter(r => r.workspaceId === workspaceId && r.operationId === op.id);
  const run = runs[0];
  // A provider observation before apply cannot prove the resulting configuration served that image.
  const appliedAt = timestamp(applied[0].createdAt);
  if (runs.length !== 1 || !run || run.projectId !== projectId || run.environmentId !== environmentId || run.revisionId !== revisionId
    || run.serviceAddress !== address || run.kind !== (op.capability === "deployment.rollback" ? "rollback" : "deploy")
    || !["readback_verified", "rolled_back"].includes(run.state) || run.rollout?.percent !== 100 || run.readback?.status !== "verified"
    || !IMAGE_DIGEST.test(run.imageDigest) || run.readback.observedDigest !== run.imageDigest || !inRange(run.readback.at, appliedAt, end)
    || typeof run.imageUri !== "string" || !run.imageUri.endsWith(`@${run.imageDigest}`) || !/^[a-zA-Z0-9_./:-]+@sha256:[0-9a-f]{64}$/.test(run.imageUri)
    || !["pinned_digest", "build_record", "attested"].includes(run.provenance?.level)
    || (revision.manifest.services[0]?.source.type === "git" && run.provenance.level !== "attested"))
    return held("image_unverified");

  // What ran, exactly: without it a rollback could only guess the configuration and which secret versions it read.
  const effective = run.readback.effective;
  if (!effective || effective.imageDigest !== run.imageDigest || effective.serviceAddress !== address || !isSha256(effective.configurationDigest)) return held("configuration_unverified", "runtime_configuration");
  if (effective.secrets.some(s => !s.versionId || !s.secretArn)) return held("configuration_unverified", "secret_versions");

  // The hostname served this image, shown after the readback by the same operation. A generic response is not that.
  const readAt = timestamp(run.readback.at);
  // The newest check decides: one that did not prove the hostname outweighs an earlier one that did.
  const [proof] = input.probeEvidence.filter(e => e.workspaceId === workspaceId && e.operationId === op.id && e.kind === "http_probe" && e.simulated === false)
    .sort((a, b) => timestamp(b.createdAt) - timestamp(a.createdAt));
  if (!proof || !inRange(proof.createdAt, readAt, end) || recordedProofOf(proof.summary, run) !== "proven") return held("image_unverified", "hostname_proof");

  const config = applied[0].summary.configDigest as string;
  return {
    state: "recorded",
    revisionNumber: revision.number,
    imageDigest: run.imageDigest,
    appliedPlanConfigurationDigest: config,
    runtimeConfigurationDigest: effective.configurationDigest,
    pinnedSecretVersions: effective.secrets.length,
    provenHosts: [...(effective.hosts ?? [])],
    provenAt: new Date(proof.createdAt).toISOString(),
    baselineDigest: digest({
      format: "zenith.rollback-baseline.v2", workspaceId, projectId, environmentId, operationId: op.id,
      previousDeploymentId: previous.id, revisionId, manifestDigest, plan, semanticsDigest: semantics.digest,
      applyEvidenceId: applied[0].id, releaseRunId: run.id, imageUri: run.imageUri, imageDigest: run.imageDigest,
      serviceAddress: address, configurationDigest: config, effective, probeEvidenceId: proof.id,
    }),
  };
}
