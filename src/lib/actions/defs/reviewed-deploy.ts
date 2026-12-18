import { digest } from "@/lib/controlplane/digest";
import { q } from "@/lib/db/store";
import type { ActionContext, ActionResult } from "@/lib/actions/core";
import type { Environment, Project } from "@/lib/domain/types";

export const staleReview = "The draft, serving revision, or deployment target changed after review. Refresh and review the current plan before deploying.";

/** Compare the same snapshot before/after async planning and at the write boundary. No credentials or raw manifests leave the server. */
export function reviewToken(project: Project, env: Environment, draftDigest = digest(project.workingManifest)): string {
  const c = q.connection(env.connectionId);
  return digest({
    v: 1, workspace: project.workspaceId, project: project.id, environment: env.id,
    manifest: draftDigest, previous: env.deployedRevisionId ?? null,
    name: env.name, class: env.class, region: env.region, baseDomain: env.baseDomain, mode: env.managementMode, target: env.target,
    policies: env.policies, connection: c ? {
      id: c.id, workspace: c.workspaceId, provider: c.provider, region: c.region, status: c.status,
      platform: c.platformConnectionId, revokedAt: c.revokedAt,
    } : { id: env.connectionId },
  });
}

/** A deterministic reservation belongs to the review, not a tab, click or server process. */
export function reviewedRevisionId(workspaceId: string, projectId: string, environmentId: string, token: string) {
  return `rvw-${digest([workspaceId, projectId, environmentId, token])}`;
}

export function existingReviewedOutcome(ctx: ActionContext, project: Project, env: Environment, revisionId: string): ActionResult | undefined {
  const existing = q.revision(revisionId);
  if (!existing) return;
  if (existing.projectId !== project.id || existing.author.id !== ctx.actor.id || existing.author.type !== ctx.actor.type)
    return { ok: false, summary: "This review has already been reserved.", error: "Check deployment history before starting anything else." };
  const record = q.deploymentsOf(env.id).find((d) => d.projectId === project.id && d.revisionId === revisionId && !d.retryOf);
  if (!record) return {
    ok: false, summary: "This deployment request is already recorded; its dispatch is unconfirmed.",
    error: "Inspect deployment history with a workspace admin. Retrying this review will not start another deployment.",
    data: { revisionId },
  };
  return { ok: true, summary: "Opened the existing deployment. No new deployment was started.",
    data: { deploymentId: record.id, revisionId, revisionNumber: existing.number, status: record.status, resumed: true } };
}
