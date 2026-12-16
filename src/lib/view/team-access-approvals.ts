/**
 * Production approvals view model (S2: 43 Production approvals, both states).
 *
 * - `pendingApprovals()` composes the workspace-wide request list from rows the
 *   store already holds — projects, environments, deployments, revisions — and
 *   is what `GET /api/workspace/approvals` returns. A request is a deployment
 *   parked `awaiting_approval` (`deploy.apply` on an environment whose policy
 *   requires approval). Nothing is invented: the monthly cost is the stored
 *   `estCostDeltaUsd`; the current → projected totals are not stored on a
 *   deployment, so they are not sent.
 * - `approvalRowView()`, `approvalsFootnote()`, `previewCandidate()` and
 *   `requestApprovalSummary()` turn the real payloads into what the screen draws.
 *
 * Pure: no React, no store import.
 */
import type { WorkspaceRole } from "@/lib/domain/roles";
import type {
  Actor,
  Changeset,
  CloudConnection,
  Deployment,
  Environment,
  EnvironmentClass,
  Project,
  Revision,
} from "@/lib/domain/types";
import { groupChangeItems } from "./changes";
import { estimateDelta, money, type EstimateDelta } from "./cost";
import type { ManifestGraph } from "./manifest-shape";
import type { MemberRow } from "./team-access-members";
import { ENV_CLASS_LABEL, ENV_CLASS_ORDER } from "./team-access-members";

/* ------------------------------ the wire shape ------------------------------ */

/** One pending request, as `GET /api/workspace/approvals` sends it (shaped like the `approvals.list` stub). */
export interface ApprovalRequestRow {
  /** the parked deployment's id (also the row key) */
  id: string;
  deploymentId: string;
  source: "deployment";
  projectId: string;
  projectSlug: string;
  projectName: string;
  environmentId: string;
  environmentName: string;
  environmentClass: EnvironmentClass;
  /** who started the deployment that waits */
  requester: Actor;
  /** the revision message: the person's own words, or the change tally + environment */
  title: string;
  /** the deployment's change tally ("1 added, 1 changed") */
  summary: string;
  /** the revision the request would deploy; null when the revision is gone */
  revisionNumber: number | null;
  /** the revision live before it, when one was */
  currentRevisionNumber?: number;
  /** stored monthly estimate delta of the changeset (est., D2) */
  costDeltaUsd: number;
  createdAt: string;
}

export interface WorkspaceApprovalsPayload {
  workspaceId: string;
  requests: ApprovalRequestRow[];
  total: number;
}

type ProjectLike = Pick<Project, "id" | "workspaceId" | "slug" | "name">;
type EnvLike = Pick<Environment, "id" | "projectId" | "name" | "class">;
type DeploymentLike = Pick<
  Deployment,
  "id" | "projectId" | "environmentId" | "revisionId" | "status" | "changeSummary" | "estCostDeltaUsd" | "actor" | "createdAt" | "previousRevisionId"
>;
type RevisionLike = Pick<Revision, "id" | "number" | "message">;

/**
 * Every deployment awaiting approval in `workspaceId`'s projects, newest first.
 * A deployment only counts through an environment of a project of this
 * workspace — a row whose project or environment is elsewhere is never read.
 */
export function pendingApprovals(
  workspaceId: string,
  rows: {
    projects: readonly ProjectLike[];
    environments: readonly EnvLike[];
    deployments: readonly DeploymentLike[];
    revisions: readonly RevisionLike[];
  }
): ApprovalRequestRow[] {
  const projects = new Map(rows.projects.filter((p) => p.workspaceId === workspaceId).map((p) => [p.id, p]));
  const environments = new Map(rows.environments.filter((e) => projects.has(e.projectId)).map((e) => [e.id, e]));
  const revisions = new Map(rows.revisions.map((r) => [r.id, r]));
  const out: ApprovalRequestRow[] = [];
  for (const d of rows.deployments) {
    if (d.status !== "awaiting_approval") continue;
    const env = environments.get(d.environmentId);
    if (!env || env.projectId !== d.projectId) continue;
    const project = projects.get(env.projectId)!;
    const revision = revisions.get(d.revisionId);
    const previous = d.previousRevisionId ? revisions.get(d.previousRevisionId) : undefined;
    out.push({
      id: d.id,
      deploymentId: d.id,
      source: "deployment",
      projectId: project.id,
      projectSlug: project.slug,
      projectName: project.name,
      environmentId: env.id,
      environmentName: env.name,
      environmentClass: env.class,
      requester: { type: d.actor.type, id: d.actor.id, name: d.actor.name },
      title: revision?.message.trim() || d.changeSummary,
      summary: d.changeSummary,
      revisionNumber: revision?.number ?? null,
      ...(previous ? { currentRevisionNumber: previous.number } : {}),
      costDeltaUsd: d.estCostDeltaUsd,
      createdAt: d.createdAt,
    });
  }
  return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

/* ------------------------------ state 1: list ------------------------------- */

/** Only owners and admins approve (`deploy.approve` requires admin). */
export function canApprove(role: WorkspaceRole | null | undefined): boolean {
  return role === "admin";
}

export interface ApprovalRowView {
  key: string;
  title: string;
  /** "Atlas / production" */
  where: string;
  /** "Revision 3", "Revision 2 → 3" */
  revision?: string;
  createdAt: string;
  /** "Maya Rao", "Gimbal for Maya Rao" */
  requester: string;
  /** "+$6/mo est.", "No cost change est." */
  cost: string;
  /** the deployment detail, where approving happens */
  href: string;
  /** "Review" for approvers, "View" for everyone else */
  actionLabel: "Review" | "View";
}

/** "+$6/mo est." — every price carries est. (D2). */
export function costDeltaLabel(usd: number): string {
  if (!Number.isFinite(usd)) return "Cost unknown";
  if (Math.abs(usd) < 0.005) return "No cost change est.";
  return `${money(usd, { perMonth: true, sign: true })} est.`;
}

export function approvalRowView(row: ApprovalRequestRow, role: WorkspaceRole | null | undefined): ApprovalRowView {
  const revision =
    row.revisionNumber === null
      ? undefined
      : row.currentRevisionNumber !== undefined
        ? `Revision ${row.currentRevisionNumber} → ${row.revisionNumber}`
        : `Revision ${row.revisionNumber}`;
  return {
    key: row.id,
    title: row.title,
    where: `${row.projectName} / ${row.environmentName}`,
    ...(revision ? { revision } : {}),
    createdAt: row.createdAt,
    requester: row.requester.type === "navigator" ? `Gimbal for ${row.requester.name}` : row.requester.name,
    cost: costDeltaLabel(row.costDeltaUsd),
    href: `/p/${encodeURIComponent(row.projectSlug)}/deploys/${encodeURIComponent(row.deploymentId)}`,
    actionLabel: canApprove(role) ? "Review" : "View",
  };
}

type PolicyEnv = Pick<Environment, "class"> & { policies: Pick<Environment["policies"], "approvalRequired"> };

const joinWords = (words: string[]) =>
  words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;

/**
 * The footnote under "Who can deploy", made true for this workspace: approval
 * is a per-environment policy, so name the classes that need it and the ones
 * that don't. With no environments yet, say how the defaults work.
 */
export function approvalsFootnote(environments: readonly PolicyEnv[]): string {
  const viewers = "Viewers can inspect changes only.";
  if (environments.length === 0)
    return `Production environments need approval by default; Preview and Staging don't. ${viewers}`;
  const present = ENV_CLASS_ORDER.filter((c) => environments.some((e) => e.class === c));
  const gated = present.filter((c) => environments.some((e) => e.class === c && e.policies.approvalRequired));
  const open = present.filter((c) => !gated.includes(c));
  const label = (c: EnvironmentClass) => ENV_CLASS_LABEL[c];
  if (gated.length === 0) return `Developers can deploy to every environment — none requires approval. ${viewers}`;
  if (open.length === 0) return `Developers need approval to deploy to ${joinWords(gated.map(label))}. ${viewers}`;
  return `Developers can deploy to ${joinWords(open.map(label))}; ${joinWords(gated.map(label))} needs approval. Approval is set per environment. ${viewers}`;
}

/**
 * Whom "Preview as" should show: the first developer who isn't you, else the
 * first viewer, else the first other admin. Null when you're alone.
 */
export function previewCandidate(rows: readonly MemberRow[]): MemberRow | null {
  const others = rows.filter((r) => !r.you);
  return (
    others.find((r) => r.role === "editor") ??
    others.find((r) => r.role === "viewer") ??
    others.find((r) => !r.isOwner) ??
    others[0] ??
    null
  );
}

/** The environment a permission preview is about: the first production environment that requires approval, else any production one, else the first. */
export function previewEnvironment<E extends Pick<Environment, "id" | "class" | "projectId"> & PolicyEnv>(
  environments: readonly E[]
): E | undefined {
  return (
    environments.find((e) => e.class === "production" && e.policies.approvalRequired) ??
    environments.find((e) => e.class === "production") ??
    environments[0]
  );
}

/** "Maya Rao" → "Maya" (the design's "Preview as Maya"). */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/* --------------------------- state 2: the request --------------------------- */

export type RequestApprovalSummary =
  | { kind: "no_environment" }
  | { kind: "no_approval"; environmentName: string }
  | { kind: "no_changes"; environmentName: string }
  | {
      kind: "ready";
      environmentName: string;
      title: string;
      subtitle?: string;
      /** "+2 more changes" */
      more?: string;
      /** "Revision 2" or "Not deployed yet" */
      currentRelease: string;
      hosting: string;
      simulated: boolean;
      region: string;
      estimate: EstimateDelta;
    };

/**
 * What the requester's card shows for one project + environment, from the real
 * project payload (`GET /api/projects/:id?env=`), its revisions and the
 * workspace's connections and providers.
 */
export function requestApprovalSummary(input: {
  environment: (Pick<Environment, "id" | "name" | "region" | "connectionId" | "deployedRevisionId"> & PolicyEnv) | undefined;
  changeset: Changeset | undefined;
  workingManifest?: ManifestGraph;
  revisions: readonly Pick<Revision, "id" | "number">[];
  connections: readonly Pick<CloudConnection, "id" | "provider">[];
  providers: readonly { id: string; displayName: string }[];
}): RequestApprovalSummary {
  const env = input.environment;
  if (!env) return { kind: "no_environment" };
  if (!env.policies.approvalRequired) return { kind: "no_approval", environmentName: env.name };
  const changeset = input.changeset;
  if (!changeset || changeset.items.length === 0) return { kind: "no_changes", environmentName: env.name };
  const groups = groupChangeItems(changeset, input.workingManifest ? { working: input.workingManifest } : {});
  const lead = groups[0];
  const rest = groups.length - 1;
  const current = env.deployedRevisionId ? input.revisions.find((r) => r.id === env.deployedRevisionId) : undefined;
  const providerId = input.connections.find((c) => c.id === env.connectionId)?.provider;
  const provider = input.providers.find((p) => p.id === providerId);
  const estimate = estimateDelta(changeset);
  const simulated = estimate.simulated || providerId === "sandbox" || providerId === "localstack";
  return {
    kind: "ready",
    environmentName: env.name,
    title: lead?.title || changeset.items[0].explanation,
    ...(lead?.subtitle ? { subtitle: lead.subtitle } : {}),
    ...(rest > 0 ? { more: `+${rest} more ${rest === 1 ? "change" : "changes"}` } : {}),
    currentRelease: current ? `Revision ${current.number}` : env.deployedRevisionId ? "Unknown revision" : "Not deployed yet",
    hosting: provider?.displayName ?? providerId ?? "Not chosen",
    simulated,
    region: env.region,
    estimate,
  };
}
