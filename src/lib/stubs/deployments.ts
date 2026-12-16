/**
 * Deployment stubs — slice S8 (08 Deploys, 15–16b, 36 Build failed, 38, 50
 * Deployment details), also S1 (01 Recent deployments) and S9 (53 approved by).
 *
 * The engine, steps, events, outputs, cancel, approve and rollback are real.
 * Missing: a workspace-wide recent list, before/after impact, the source commit
 * and trigger, who approved, a per-deployment investigation, and a retry of the
 * same revision. Phase roll-up (Build / Deploy / Verify), failure wording, node
 * status and log narration are pure selectors (`src/lib/view`).
 */
import type { DeploymentStatus, EnvironmentClass } from "@/lib/domain/types";
import { readStub, writeStub } from "./define";
import { EXAMPLE_NOW, exampleId, exampleSha, minutesAgo } from "./example";
import type { ActorRef, BeforeAfter } from "./shared";

export interface RecentDeployment {
  id: string;
  projectId: string;
  projectSlug: string;
  projectName: string;
  /** change summary ("Scaled api from 1 to 3 replicas") */
  summary: string;
  environmentId: string;
  environmentName: string;
  environmentClass: EnvironmentClass;
  revisionNumber: number;
  status: DeploymentStatus;
  at: string;
}

export interface DeploymentImpact {
  deploymentId: string;
  /** the one change worth a headline ("API instances 1 → 3") */
  headline: BeforeAfter;
  costBeforeUsd: number;
  costAfterUsd: number;
  /** provider display name ("Zenith") */
  hosting: string;
  simulated: boolean;
}

export type DeploymentTrigger = "manual" | "gimbal" | "push" | "rollback" | "retry";

export interface DeploymentSource {
  deploymentId: string;
  /** "team/atlas-api"; absent for image-only systems */
  repository?: string;
  branch?: string;
  /** "a82f1c4" — only when a commit was pinned */
  commitSha?: string;
  /** "Add file uploads" */
  commitMessage?: string;
  /** "Maya Rao" */
  author?: string;
  trigger: DeploymentTrigger;
  /** 1 for the first run of a revision in this environment, 2 for its first retry… ("Attempt 2") */
  attempt: number;
}

export interface DeploymentApproval {
  deploymentId: string;
  approvedBy?: ActorRef;
  at?: string;
}

export interface DeploymentInvestigation {
  deploymentId: string;
  /** plain summary for "Why did it stop?" */
  summary: string;
  failedStep?: { phase: "prepare" | "provision" | "release" | "verify"; title: string; error: string };
  /** revision still serving traffic */
  liveRevisionNumber: number;
  rollbackAvailable: boolean;
}

interface ProjectHint {
  id: string;
  slug: string;
  name: string;
}

/** The design's recent deployments (01). */
const RECENT = [
  { project: 0, summary: "Scaled api from 1 to 3 replicas", revision: 2, minutes: 16 },
  { project: 1, summary: "Updated service configuration", revision: 2, minutes: 16 },
  { project: 0, summary: "Initial deployment", revision: 1, minutes: 1440 },
] as const;

const recent = readStub(
  {
    id: "deployments.recent",
    kind: "read",
    summary:
      "Derivable today: the newest deployments across every project in a workspace (server read of `data.deployments` in the overview page; bootstrap carries only the newest per environment), each with project, change summary, environment name and class, revision number, status and finish time.",
    screens: ["01"],
    replaceWith: "src/app/(product)/overview/page.tsx store read (data.deployments) → helper beside overview/rows.ts",
    label: "Example deployments — not from this workspace",
  },
  (workspaceId: string, opts: { limit?: number } = {}, hints: { projects?: ProjectHint[]; now?: string } = {}): RecentDeployment[] => {
    const projects = hints.projects?.length ? hints.projects : [{ id: "atlas", slug: "atlas", name: "Atlas" }];
    return RECENT.slice(0, opts.limit ?? 5).map((row, i) => {
      const p = projects[row.project] ?? projects[0]!;
      return {
        id: exampleId("deployment", workspaceId, i),
        projectId: p.id,
        projectSlug: p.slug,
        projectName: p.name,
        summary: row.summary,
        environmentId: `${p.id}-production`,
        environmentName: "Production",
        environmentClass: "production",
        revisionNumber: row.revision,
        status: "succeeded",
        at: minutesAgo(hints.now, row.minutes),
      };
    });
  }
);

const impact = readStub(
  {
    id: "deployments.impact",
    kind: "read",
    summary:
      "What one deployment changed, headline first: diff the previous and new revision manifests (diffManifests), pick the change worth a headline (replicas, size, added node), and price both revisions with the environment pricer for before/after monthly estimates; plus the hosting provider.",
    screens: ["08"],
    replaceWith: "diffManifests (src/lib/domain/graph.ts) over GET /api/revisions/:id + estimateForEnvironment (src/lib/cost/environment.ts)",
    label: "Example impact — estimates aren't stored with deployments yet",
  },
  (deploymentId: string, hints: { serviceName?: string } = {}): DeploymentImpact => ({
    deploymentId,
    headline: { label: `${hints.serviceName ?? "API"} instances`, before: "1", after: "3" },
    costBeforeUsd: 49,
    costAfterUsd: 65,
    hosting: "Zenith",
    simulated: false,
  })
);

const source = readStub(
  {
    id: "deployments.source",
    kind: "read",
    summary:
      "Where a deployment's code came from and why it ran: repository and branch from the revision's git sources, the pinned commit sha, message and author when known, the trigger (manual, Gimbal, push, rollback, retry) and the attempt number for its revision in this environment. Needs commit pinning on Revision/Deployment (the workflow source snapshot has `commitSha`) and `Deployment.attempt`. Aliases: deployments.attempt.",
    screens: ["36", "38", "50"],
    replaceWith: "Service.source (git repo/ref) in the revision manifest; src/lib/execution/source-snapshot.ts commitSha; Deployment.actor.type",
    label: "Example commit details — commits aren't recorded with deployments yet",
  },
  (deploymentId: string, hints: { repository?: string; branch?: string; trigger?: DeploymentTrigger } = {}): DeploymentSource => ({
    deploymentId,
    repository: hints.repository ?? "team/atlas-api",
    branch: hints.branch ?? "main",
    commitSha: exampleSha(deploymentId),
    commitMessage: "Add file uploads",
    author: "Maya Rao",
    trigger: hints.trigger ?? "manual",
    attempt: 1,
  })
);

const approval = readStub(
  {
    id: "deployments.approval",
    kind: "read",
    summary:
      "Who approved a deployment and when, from the audit event of deploy.approve whose input names the deployment; empty when it needed no approval.",
    screens: ["50", "53"],
    replaceWith: "GET /api/projects/[id]/audit?action=deploy.approve (input.deploymentId)",
    label: "Example approver",
  },
  (deploymentId: string, hints: { now?: string } = {}): DeploymentApproval => ({
    deploymentId,
    approvedBy: { type: "user", name: "Workspace owner" },
    at: minutesAgo(hints.now ?? EXAMPLE_NOW, 18),
  })
);

const investigate = readStub(
  {
    id: "deployments.investigate",
    kind: "read",
    summary:
      "\"Why did it stop?\" for one deployment: a plain summary, the failed step's phase, title and error, the revision still live and whether a rollback is available. `ops.investigate` does this for the most recent failed deployment only — add a deploymentId input.",
    screens: ["16b", "36", "50"],
    replaceWith: "ops.investigate (src/lib/actions/defs/navigator.ts)",
    label: "Example explanation — Gimbal reads the latest failure only today",
  },
  (deploymentId: string, hints: { liveRevisionNumber?: number } = {}): DeploymentInvestigation => ({
    deploymentId,
    summary: "The npm registry took too long to respond while installing packages. Retry the same commit; no code changes are needed.",
    failedStep: { phase: "prepare", title: "Install packages", error: "npm error ETIMEDOUT" },
    liveRevisionNumber: hints.liveRevisionNumber ?? 2,
    rollbackAvailable: true,
  })
);

const retry = writeStub<[input: { deploymentId: string; scope?: "all" | "failed_steps" }]>({
  id: "deployments.retry",
  kind: "write",
  summary:
    "Run the same revision again in the same environment ({ deploymentId, revisionId, attempt }): engine.start with the stopped deployment's revisionId and changeSummary \"Retry rN\", attempt = earlier runs of that revision + 1; workflow environments use startWorkflowDeployment. \"Retry failed steps\" re-runs every step (finished ones are re-checked). Old name: deploy.retry.",
  screens: ["16b", "36", "50", "04e"],
  replaceWith: "engine.start (src/lib/engine/engine.ts) with the same revisionId; deploy.rollback(toRevisionId) is labelled a rollback",
  label: "Retrying the same revision isn't available yet — deploy the draft again or roll back",
});

export const deployments = { recent, impact, source, approval, investigate, retry } as const;
