/**
 * Revision stubs — slice S8 (38 Restore a revision, 50 Deployment details),
 * also S9 (29 Review recovery) and S4 (49 commit on the request).
 *
 * Revisions, their manifests, `deployedTo` and the rollback plan's cost delta
 * are real. Missing: an environment-priced estimate of a revision exposed over
 * HTTP, and the source commit a revision (or the draft) pins. Titles and
 * change lines are client-side diffs (`src/lib/view`).
 */
import { readStub } from "./define";
import { exampleSha, nameKey, seeded } from "./example";
import type { NodeRef } from "./shared";

export interface RevisionEstimate {
  revisionId: string;
  environmentId: string;
  totalUsd: number;
  /** node id → est. monthly USD */
  perNode: Record<string, number>;
  simulated: boolean;
  /** pricing provenance label (ChangesetCost.label) */
  label: string;
}

export interface RevisionCommit {
  /** "be27c91" */
  sha: string;
  repository: string;
  ref: string;
  message?: string;
}

/** The design's per-service monthly estimate (42 s2, 48, 50). */
const DESIGN_USD: Record<string, number> = { web: 12, api: 24, worker: 5, postgres: 18, redis: 6 };

const estimate = readStub(
  {
    id: "revisions.estimate",
    kind: "read",
    summary:
      "GET /api/revisions/:id/estimate?environmentId= — price one revision's manifest for an environment (estimateForEnvironment): total, per node, simulated flag and provenance label. Used for \"Before deployment\", \"After rollback\" and recovery impact.",
    screens: ["50", "29", "38"],
    replaceWith: "estimateForEnvironment (src/lib/cost/environment.ts) — no route",
    label: "Example estimate",
  },
  (revisionId: string, environmentId: string, hints: { nodes: NodeRef[] }): RevisionEstimate => {
    const perNode = Object.fromEntries(
      hints.nodes.map((n) => [n.id, DESIGN_USD[nameKey(n.name)] ?? seeded("revisions.estimate", revisionId, n.id).int(3, 20)])
    );
    return {
      revisionId,
      environmentId,
      totalUsd: Object.values(perNode).reduce((s, v) => s + v, 0),
      perNode,
      simulated: false,
      label: "Estimate from list prices",
    };
  }
);

const commit = readStub(
  {
    id: "revisions.commit",
    kind: "read",
    summary:
      "The source commit a revision pinned (sha, repository, ref, message), or — with no revisionId — the commit the draft would pin (project-source ref / project.origin.commitSha). Null when no git source is known. Old name: revision.sourceCommit.",
    screens: ["38", "49"],
    replaceWith: "project.origin.commitSha (src/lib/domain/types.ts), GET /api/platform/v1/github/project-source",
    label: "Example commit — commits aren't recorded with revisions yet",
  },
  (input: { projectId: string; revisionId?: string }): RevisionCommit | null => ({
    sha: exampleSha(input.projectId, input.revisionId ?? "draft"),
    repository: "team/atlas-api",
    ref: "main",
    message: "Scaled the API to three instances",
  })
);

export const revisions = { estimate, commit } as const;
