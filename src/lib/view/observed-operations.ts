/** Read models for dashboard operations; no provider calls and no sample fallback. */
import type { AlertEvent, AnyManifest, AuditEvent, Deployment, Revision, ServiceSource } from "@/lib/domain/types";
import { releaseGitSources } from "./deploys-inspect";
import { v1View } from "@/lib/resources/upgrade";
import { reviewScalar } from "./plan-release-redaction";
import { stopReason } from "./deploys-run";

interface EnvScope { projectId: string; environmentId: string; }
type DeploymentScope = EnvScope & { id: string };
const sameEnvironment = (a: EnvScope, b: EnvScope) => a.projectId === b.projectId && a.environmentId === b.environmentId;
const DAY = 86_400_000;

/** Only a recent recorded resolution, never a generated log entry or a still-open alert. */
export function latestAlertNotice(events: readonly AlertEvent[], scope: EnvScope, now: string) {
  const end = Date.parse(now);
  const event = events
    .filter(e => {
      const at = e.resolvedAt ? Date.parse(e.resolvedAt) : NaN;
      return sameEnvironment(e, scope) && at <= end && at >= end - DAY;
    })
    .sort((a, b) => Date.parse(b.resolvedAt!) - Date.parse(a.resolvedAt!))[0];
  return event ? {
    id: event.id, title: "Alert closed", body: event.resolvedReason || event.summary, simulated: event.simulated,
  } : undefined;
}

/** Filtering on all three ids also protects against the previous hook result during a scope change. */
export function exactAlert(event: AlertEvent | undefined, scope: EnvScope, alertId: string | undefined) {
  return event && event.id === alertId && sameEnvironment(event, scope) ? event : undefined;
}

/** The only basis this dashboard has: the alert's own condition record. No causal story or recovery recommendation. */
export function recordedIncidentAssessment(event: AlertEvent) {
  return {
    summary: event.resolvedAt
      ? event.resolvedReason || "Zenith recorded this alert as closed."
      : "Zenith recorded this alert as ongoing. The alert does not establish a cause or measure user impact.",
    evidence: event.detail || event.summary,
    simulated: event.simulated,
  };
}

export function recordedRestartHistory(events: readonly AuditEvent[], scope: EnvScope, serviceId: string) {
  return events.filter(event => event.projectId === scope.projectId && event.environmentId === scope.environmentId &&
    event.actionId === "ops.restartService" && event.result === "ok" && event.input !== null && typeof event.input === "object" &&
    "serviceId" in event.input && event.input.serviceId === serviceId)
    .sort((a,b) => b.ts.localeCompare(a.ts))
    .map(event => ({ id: event.id, at: event.ts, by: event.actor.name, simulated: true as const }));
}

const SHA = /^[a-f\d]{40}(?:[a-f\d]{24})?$/i;

/** A build definition, not an execution transcript or a repository read. */
export function configuredBuild(source: ServiceSource) {
  if (source.type !== "git") return null;
  return {
    dockerfile: reviewScalar(source.dockerfile || "Dockerfile"),
    context: reviewScalar(source.contextDir || "."),
    explicitDockerfile: Boolean(source.dockerfile),
  };
}

/** An image tag or Git ref from this exact revision, not the mutable draft. */
export function recordedServiceVersion(revision: Revision | undefined, projectId: string, serviceId: string) {
  if (!revision || revision.projectId !== projectId) return null;
  const source = v1View(revision.manifest).services.find(s => s.id === serviceId)?.source;
  if (!source) return null;
  if (source.type === "image") {
    const image = reviewScalar(source.image);
    if (!/^[a-z0-9._:/@-]{1,300}$/i.test(image)) return { kind: "revision" as const, label: `Revision ${revision.number}` };
    const digest = image.match(/@(sha256:[a-f\d]{64})$/i)?.[1];
    const tag = image.split("/").at(-1)?.match(/:([a-z\d_][a-z\d_.-]{0,127})$/i)?.[1];
    if (digest) return { kind: "image digest" as const, label: digest };
    if (tag) return { kind: "image tag" as const, label: tag };
  }
  if (source.type === "git" && /^[a-z\d_./-]{1,200}$/i.test(source.ref ?? "")) {
    return { kind: SHA.test(source.ref) ? "configured commit" as const : "git ref" as const, label: source.ref };
  }
  return { kind: "revision" as const, label: `Revision ${revision.number}` };
}

/** Only a singular, completely recorded source pin, never a lookup of a moving branch. */
export function onlyPinnedCommit(manifest?: AnyManifest) {
  if (!manifest) return null;
  const graph = v1View(manifest);
  const git = graph.services.filter(s => s.source.type === "git");
  if (!git.length || !git.every(s => s.source.type === "git" && SHA.test(s.source.ref) &&
      releaseGitSources({ ...graph, services: [s] }).length === 1)) return null;
  const choices = releaseGitSources(graph);
  if (choices.length !== 1 || !choices[0]?.commit) return null;
  return { sha: choices[0].commit, repository: choices[0].repository };
}

export function singleRevisionCommit(revision: Revision | undefined, projectId: string) {
  return revision && revision.projectId === projectId ? onlyPinnedCommit(revision.manifest) : null;
}

export function revisionImages(revision?: Revision): string[] {
  if (!revision) return [];
  return [...new Set(v1View(revision.manifest).services.flatMap(({ source }) => {
    if (source.type !== "image") return [];
    const image = reviewScalar(source.image);
    return /^[a-z0-9._:/@-]{1,300}$/i.test(image) ? [image] : [];
  }))];
}

export function recordedStop(deployment: Deployment, scope: DeploymentScope) {
  if (deployment.id !== scope.id || !sameEnvironment(deployment, scope) ||
      !["failed", "cancelled", "rolled_back"].includes(deployment.status)) return null;
  const reason = stopReason(deployment);
  return {
    summary: reason.detail,
    stepTitle: reason.step?.title,
    phase: reason.step?.phase,
    /** Existing provider error for this record only; never use the latest unrelated deployment. */
    reason: reason.raw,
  };
}
