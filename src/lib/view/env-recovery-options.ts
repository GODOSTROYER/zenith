/**
 * 29 Review recovery — the fixes the panel offers for one node, built from the
 * real manifest, environment and revision history (no stub numbers).
 *
 *   scale             `ops.scaleService` replicas n → n+1 (a draft edit; reaches the
 *                     environment only after `deploy.apply`)
 *   restart           `ops.restartService` (always simulated server-side)
 *   restore_revision  `deploy.rollback` to the revision before the live one
 *
 * Resources (postgres, redis…) have no replicas and no restart, so only the
 * environment-wide restore applies to them. Pure: no React, no store.
 */
import type { Deployment, Environment, Resource, Service } from "@/lib/domain/types";
import type { ManifestGraph } from "./manifest-shape";

export type RecoveryKind = "scale" | "restart" | "restore_revision";

/** What the panel needs of a revision (the project payload's `RevisionMeta`). */
export interface RevisionRef {
  id: string;
  number: number;
  message?: string;
}

export interface RecoveryOptionView {
  kind: RecoveryKind;
  /** "Scale the API", "Restart web", "Restore revision 2" */
  title: string;
  /** second line without the cost ("2 to 3 instances", "Keep the current capacity") */
  detail: string;
  actionId: "ops.scaleService" | "ops.restartService" | "deploy.rollback";
  input: Record<string, unknown>;
  /** primary button before planning: "Scale to 3 instances", "Restart service", "Review restore" */
  cta: string;
  /** the change edits the draft and needs a deploy to take effect */
  editsDraft: boolean;
  /** set when the option cannot run here; the card is disabled with this reason */
  unavailable?: string;
  /** scale only */
  replicas?: { from: number; to: number };
  /** restore only */
  revision?: RevisionRef;
}

export type RecoveryNode =
  | { type: "service"; node: Service }
  | { type: "resource"; node: Resource };

/** Highest replica count `ops.scaleService` accepts. */
export const MAX_REPLICAS = 10;

/** The node a `service=` param names: a service, a resource, or nothing. */
export function findRecoveryNode(manifest: ManifestGraph, nodeId: string | undefined): RecoveryNode | undefined {
  if (!nodeId) return undefined;
  const service = manifest.services.find((s) => s.id === nodeId);
  if (service) return { type: "service", node: service };
  const resource = manifest.resources.find((r) => r.id === nodeId);
  if (resource) return { type: "resource", node: resource };
  return undefined;
}

/** "API" for an `api` service (as the design writes it), the name otherwise. */
export function serviceLabel(name: string): string {
  return /^api$/i.test(name) ? "API" : name;
}

/** "the API" / "web" — the object of "Scale …", "Restart …", "your live …". */
export function serviceObject(name: string): string {
  return /^api$/i.test(name) ? "the API" : name;
}

/**
 * The revision before the one an environment runs: the highest-numbered
 * revision below the live one. None when nothing is live or the live one is
 * the first.
 */
export function previousRevision(
  revisions: readonly RevisionRef[],
  deployedRevisionId: string | undefined
): RevisionRef | undefined {
  if (!deployedRevisionId) return undefined;
  const live = revisions.find((r) => r.id === deployedRevisionId);
  if (!live) return undefined;
  return revisions
    .filter((r) => r.number < live.number)
    .reduce<RevisionRef | undefined>((best, r) => (!best || r.number > best.number ? r : best), undefined);
}

/**
 * The immediately previous live snapshot comes from the last success that
 * actually put the current snapshot in this environment. A higher revision
 * number may be the exact predecessor after a rollback; sorting alone is not
 * evidence that any revision ran here.
 */
export function recordedRecoveryPredecessor(
  history: readonly Pick<Deployment, "id" | "projectId" | "status" | "environmentId" | "revisionId" | "previousRevisionId" | "endedAt" | "createdAt">[],
  environment: Pick<Environment, "id" | "projectId" | "deployedRevisionId">,
  revisions: readonly RevisionRef[]
): RevisionRef | undefined {
  if (!environment.deployedRevisionId) return undefined;
  const release = history.filter(d => d.environmentId === environment.id && d.projectId === environment.projectId &&
    d.status === "succeeded" && d.revisionId === environment.deployedRevisionId)
    .sort((a, b) => (b.endedAt ?? b.createdAt).localeCompare(a.endedAt ?? a.createdAt) || b.id.localeCompare(a.id))[0];
  const previous = release?.previousRevisionId;
  return previous && previous !== environment.deployedRevisionId ? revisions.find(r => r.id === previous) : undefined;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** The options for one node in one environment, in the design's order. */
export function buildRecoveryOptions(args: {
  target: RecoveryNode;
  environment: Pick<Environment, "id" | "name" | "deployedRevisionId">;
  revisions: readonly RevisionRef[];
  /** null requires recorded release evidence; undefined is the older list helper behavior. */
  recordedPreviousId?: string | null;
  runningServiceIds?: readonly string[];
}): RecoveryOptionView[] {
  const { target, environment, revisions, recordedPreviousId, runningServiceIds } = args;
  const out: RecoveryOptionView[] = [];
  const deployed = Boolean(environment.deployedRevisionId);

  if (target.type === "service") {
    const s = target.node;
    const from = s.replicas;
    const to = from + 1;
    out.push({
      kind: "scale",
      title: `Scale ${serviceObject(s.name)}`,
      detail: `${from} to ${plural(to, "instance")}`,
      actionId: "ops.scaleService",
      input: { serviceId: s.id, replicas: to },
      cta: `Scale to ${plural(to, "instance")}`,
      editsDraft: true,
      replicas: { from, to },
      ...(from >= MAX_REPLICAS
        ? { unavailable: `${s.name} already runs ${MAX_REPLICAS} instances, the most Zenith can scale to.` }
        : s.kind === "cron"
          ? { unavailable: `${s.name} is a scheduled job — more instances do not change how often it runs.` }
          : {}),
    });
    out.push({
      kind: "restart",
      title: `Restart ${serviceObject(s.name)}`,
      detail: "Simulated; keep the current capacity",
      actionId: "ops.restartService",
      input: { serviceId: s.id, environmentId: environment.id },
      cta: "Restart service",
      editsDraft: false,
      ...(!deployed ? { unavailable: `${environment.name} has never been deployed, so there is nothing running to restart.` }
        : runningServiceIds && !runningServiceIds.includes(s.id) ? { unavailable: "This service is not confirmed in the live revision." } : {}),
    });
  }

  const prev = recordedPreviousId === undefined
    ? previousRevision(revisions, environment.deployedRevisionId)
    : revisions.find(r => r.id === recordedPreviousId && r.id !== environment.deployedRevisionId);
  out.push({
    kind: "restore_revision",
    title: prev ? `Restore revision ${prev.number}` : "Restore a revision",
    detail: prev
      ? prev.message
        ? `Return to “${prev.message}”`
        : `Return to revision ${prev.number}`
      : deployed
        ? `No previous release is recorded for ${environment.name}`
        : `${environment.name} has never been deployed`,
    actionId: "deploy.rollback",
    input: { environmentId: environment.id, ...(prev ? { toRevisionId: prev.id } : {}) },
    cta: "Review restore",
    editsDraft: false,
    ...(prev ? { revision: prev } : {}),
    ...(prev
      ? {}
      : {
          unavailable: deployed
            ? `No previous release of ${environment.name} is confirmed in its deployment history.`
            : `${environment.name} has never been deployed, so there is no revision to restore.`,
        }),
  });
  return out;
}

/** The option selected when the panel opens: the first one that can run. */
export function defaultRecoveryKind(options: readonly RecoveryOptionView[]): RecoveryKind | null {
  return options.find((o) => !o.unavailable)?.kind ?? null;
}

/** Where ← goes: back to the incident when the panel came from one, else nowhere (close). */
export function recoveryBackTarget(params: Readonly<Record<string, string>>):
  | { panel: "incident"; params: { alert: string; service?: string } }
  | null {
  const alert = params.alert;
  if (!alert) return null;
  return { panel: "incident", params: { alert, ...(params.service ? { service: params.service } : {}) } };
}

/** "This change affects your live API." / "…your staging environment." */
export function recoveryAffects(
  env: Pick<Environment, "name" | "class">,
  serviceName: string | undefined
): string {
  if (env.class === "production")
    return serviceName ? `This change affects your live ${serviceLabel(serviceName)}.` : "This change affects your live environment.";
  return `This change affects your ${env.name} environment.`;
}

export interface ImpactRow {
  label: string;
  before: string;
  after: string;
}

/**
 * "Expected impact · Monthly estimate" for a planned scale: capacity from the
 * manifest, money from the real plan's `costDeltaUsd` added to the
 * environment's priced figures (`changeset.cost.perNodeMonthlyUsd` and
 * `projectedMonthlyUsd`). Without a plan the money rows are absent — never
 * guessed.
 */
export function scaleImpact(args: {
  option: RecoveryOptionView;
  serviceName: string;
  projectName: string;
  serviceUsd: number | undefined;
  projectUsd: number | undefined;
  costDeltaUsd: number | undefined;
  money: (usd: number) => string;
}): ImpactRow[] {
  const { option, serviceName, projectName, serviceUsd, projectUsd, costDeltaUsd, money } = args;
  const rows: ImpactRow[] = [];
  if (option.replicas)
    rows.push({ label: "Capacity", before: String(option.replicas.from), after: plural(option.replicas.to, "instance") });
  if (costDeltaUsd === undefined) return rows;
  if (serviceUsd !== undefined)
    rows.push({ label: `${serviceLabel(serviceName)} cost`, before: money(serviceUsd), after: money(serviceUsd + costDeltaUsd) });
  if (projectUsd !== undefined)
    rows.push({ label: `${projectName} total`, before: money(projectUsd), after: money(projectUsd + costDeltaUsd) });
  return rows;
}
