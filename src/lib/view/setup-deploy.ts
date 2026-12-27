/**
 * The first-deploy screen (04c deploying, 04d completed, 04e stopped) as one model.
 *
 * One route renders all three from `Deployment.status`, plus the states the
 * design does not draw: on hold, waiting for approval, rolling back, and "not found"
 * (an unknown id, or a deployment of another project).
 *
 * Reads only real fields:
 *   - `Deployment.{status, steps, error, previousRevisionId, revisionId, outputs}`
 *     through `deployPhases()` / `deploymentOutcome()`
 *   - the deployed revision's manifest (`GET /api/revisions/:id`) for the card
 *   - the matched environment, executor and output provenance for rehearsal context;
 *     changeset prices are estimates, not deployment or reachability evidence.
 * Pure — no React, no store.
 */
import { isHeldDeployment } from "@/lib/domain/deployment-status";
import { roleShortfall, type WorkspaceRole } from "@/lib/domain/roles";
import type { Changeset, Deployment, DeploymentStatus, Environment, Resource, Service } from "@/lib/domain/types";
import { serviceMonthlyUsd, money } from "./cost";
import { deployPhases, deploymentOutcome } from "./deploy-phases";
import { completedDeploymentResult, isDeploymentRehearsal, recordedPublicRoute, type DeploymentResult } from "./deployment-result";
import type { ManifestGraph } from "./manifest-shape";
import type { ServiceMarkKind } from "./mark-kinds";
import { serviceKind, technologyFromImage } from "./service-kind";

export type SetupDeployState = "deploying" | "awaiting_approval" | "completed" | "stopped" | "rolling_back" | "not_found";

export type SetupDeployTone = "ok" | "warn" | "err" | "idle" | "running";

export interface SetupDeployCard {
  mark: ServiceMarkKind;
  /** the design's role label: "Web service", "Database" */
  title: string;
  /** the node's own name in the manifest ("web") */
  name: string;
  /** where it comes from: "GitHub repository", "Docker image", "Managed PostgreSQL" */
  source: string;
  /** other services/resources in the same revision, not drawn on the card */
  moreCount: number;
  /** est. USD / month of everything in the revision; null when it cannot be priced */
  monthlyUsd: number | null;
  /** "$8 / month" (the "est." label is the screen's) */
  priceText: string | null;
}

export interface SetupDeployView {
  state: SetupDeployState;
  title: string;
  subtitle: string;
  /** the word on the card, its dot tone, and whether the dot pulses */
  status: { word: string; tone: SetupDeployTone; moving: boolean };
  /** The run is a local rehearsal, not a public cloud deployment. */
  simulated: boolean;
  /** Public reachability is distinct from the workflow status. Only shown for terminal success. */
  website?: DeploymentResult["website"];
  /** null while the revision's manifest is loading */
  card: SetupDeployCard | null;
  /** "Revision 1 · Production"; empty when neither is known */
  caption: string;
  /** "Production" — the environment as a display name */
  envName: string;
  /** stopped only: offer "Review draft" + "Retry deployment" */
  canRetry: boolean;
}

export interface SetupDeployInput {
  deployment:
    | Pick<
        Deployment,
        "id" | "projectId" | "environmentId" | "revisionId" | "status" | "steps" | "error" | "previousRevisionId" | "outputs" | "executor" | "guidedReviewHeld"
      >
    | null
    | undefined;
  /** the project the route is under; a deployment of another project is "not found" */
  projectId: string;
  environment?: Pick<Environment, "id" | "name" | "deployedRevisionId">;
  /** number of `deployment.revisionId` */
  revisionNumber?: number;
  /** number of `deployment.previousRevisionId` */
  previousRevisionNumber?: number;
  /** the deployed revision's manifest */
  manifest?: ManifestGraph | null;
  /** the environment's changeset — `cost.perNodeMonthlyUsd` is priced for its provider */
  changeset?: Pick<Changeset, "cost"> | null;
  /** `CloudConnection.provider` of the environment's connection */
  provider?: string;
}

const STATE_OF: Record<DeploymentStatus, Exclude<SetupDeployState, "not_found">> = {
  planning: "deploying",
  applying: "deploying",
  verifying: "deploying",
  awaiting_approval: "awaiting_approval",
  succeeded: "completed",
  failed: "stopped",
  rolled_back: "stopped",
  cancelled: "stopped",
  rolling_back: "rolling_back",
};

/** "staging" → "Staging". Environment names are lower-case slugs; the design writes "Production". */
export function envDisplayName(name: string | undefined): string {
  if (!name) return "";
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** `owner/name`, `github.com/owner/name`, `https://github.com/owner/name(.git)` → GitHub; any other host → plain git. */
export function isGitHubRepo(repo: string): boolean {
  const r = repo.trim().toLowerCase();
  if (/^(https?:\/\/|git@|ssh:\/\/)/.test(r) || /^[^/]+\.[^/]+\//.test(r)) return /(^|[/@.])github\.com[/:]/.test(r);
  return /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(r);
}

const isService = (node: Service | Resource): node is Service => "source" in node;

/** Mark + source line for one node, from its source (services) or ownership + kind (resources). */
export function nodeOrigin(node: Service | Resource): { mark: ServiceMarkKind; source: string } {
  if (isService(node)) {
    const src = node.source;
    if (src.type === "git")
      return isGitHubRepo(src.repo)
        ? { mark: "github", source: "GitHub repository" }
        : { mark: serviceKind(node).mark, source: "Git repository" };
    if (src.type === "image") return { mark: technologyFromImage(src.image)?.mark ?? "docker", source: "Docker image" };
    return { mark: serviceKind(node).mark, source: "Zenith blueprint" };
  }
  const kind = serviceKind(node);
  const what = kind.technology ?? kind.label.toLowerCase();
  if (node.ownership === "external") return { mark: node.kind === "postgres" ? "external-database" : kind.mark, source: `External ${what}` };
  return { mark: kind.mark, source: `Managed ${what}` };
}

/** The card: the revision's first service (else first resource), the rest counted, everything priced. */
export function setupDeployCard(
  manifest: ManifestGraph,
  changeset?: Pick<Changeset, "cost"> | null
): SetupDeployCard | null {
  const nodes: (Service | Resource)[] = [...manifest.services, ...manifest.resources];
  const primary = nodes[0];
  if (!primary) return null;
  const { mark, source } = nodeOrigin(primary);
  const priced = [...nodes.map((n) => n.id), ...manifest.routes.map((r) => r.id)].map((id) =>
    serviceMonthlyUsd(manifest, id, changeset ?? undefined)
  );
  const total = priced.every((n) => Number.isFinite(n)) ? Math.round(priced.reduce((a, b) => a + b, 0) * 100) / 100 : null;
  return {
    mark,
    // Without the manifest the role check cannot run: a web service reads "Web service", as drawn.
    title: serviceKind(primary).label,
    name: primary.name,
    source,
    moreCount: nodes.length - 1,
    monthlyUsd: total,
    priceText: total === null ? null : `${money(total)} / month`,
  };
}

const sentence = (s: string) => {
  const t = s.trim();
  return /[.!?]$/.test(t) ? t : `${t}.`;
};

/** The whole screen model. `deployment` null/undefined after loading = not found. */
export function setupDeployView(input: SetupDeployInput): SetupDeployView {
  const { deployment, projectId, revisionNumber, previousRevisionNumber, manifest, changeset, provider } = input;
  const environment = deployment && input.environment?.id === deployment.environmentId ? input.environment : undefined;
  const envName = envDisplayName(environment?.name);

  if (!deployment || deployment.projectId !== projectId) {
    return {
      state: "not_found",
      title: "Deployment not found",
      subtitle: "This deployment does not exist in this project, or you no longer have access to it.",
      status: { word: "Unknown", tone: "idle", moving: false },
      simulated: false,
      card: null,
      caption: "",
      envName,
      canRetry: false,
    };
  }

  const state = STATE_OF[deployment.status];
  const outcome = deploymentOutcome(deployment, environment);
  const phases = deployPhases(deployment);
  const simulated = isDeploymentRehearsal(deployment, !input.environment || environment ? provider : undefined);
  const card = manifest ? setupDeployCard(manifest, changeset) : null;
  const plural = card && card.moreCount > 0;
  const rev = revisionNumber !== undefined ? `Revision ${revisionNumber}` : "";
  const caption = [rev, envName].filter(Boolean).join(" · ");
  const where = envName || "this environment";
  const base = { state, simulated, card, caption, envName, canRetry: false };

  switch (state) {
    case "deploying": {
      if (isHeldDeployment(deployment))
        return {
          ...base,
          title: "Deployment on hold",
          subtitle: `Your change is reserved for ${where}. Nothing has started yet. It starts by itself when it can, and you can cancel it in the deployment details.`,
          status: { word: "On hold", tone: "idle", moving: false },
        };
      const active = phases.find((p) => p.state === "active");
      const subtitle =
        deployment.status === "verifying" || active?.key === "verify"
          ? "Running the verification steps."
          : active?.key === "deploy"
            ? `Starting ${rev ? rev.toLowerCase() : "the new revision"}.`
            : "Preparing the release.";
      return {
        ...base,
        title: simulated ? "Rehearsing deployment" : plural ? "Deploying services" : "Deploying service",
        subtitle: simulated ? "Testing the deployment steps locally. This does not publish a website." : subtitle,
        status: { word: simulated ? "Rehearsing" : "Deploying", tone: "running", moving: true },
      };
    }
    case "awaiting_approval":
      return {
        ...base,
        title: "Waiting for approval",
        subtitle: `${where} needs an approval before anything is applied. Nothing has changed yet.`,
        status: { word: "Waiting for approval", tone: "warn", moving: false },
      };
    case "completed": {
      const result = completedDeploymentResult(deployment, {
        rehearsal: simulated, revisionNumber, environment, route: recordedPublicRoute(manifest),
      });
      return {
        ...base,
        title: result.title,
        subtitle: [envName, result.summary].filter(Boolean).join(" · "),
        website: result.website,
        status: { word: result.status, tone: "ok", moving: false },
      };
    }
    case "rolling_back":
      return {
        ...base,
        title: "Rolling back",
        subtitle:
          previousRevisionNumber !== undefined
            ? `Returning ${where} to revision ${previousRevisionNumber}.`
            : `Returning ${where} to the revision it ran before.`,
        status: { word: "Rolling back", tone: "running", moving: true },
      };
    case "stopped": {
      const fallback =
        deployment.status === "cancelled"
          ? "The deployment was cancelled before it finished."
          : deployment.status === "rolled_back"
            ? "The deployment was rolled back."
            : "The deployment failed.";
      const parts = [sentence(outcome.error ?? fallback)];
      if (outcome.previousStillLive && previousRevisionNumber !== undefined)
        parts.push(`${where} still points to revision ${previousRevisionNumber}.`);
      // True by construction: a deployment never edits the working copy.
      parts.push("Your draft is saved.");
      return {
        ...base,
        title: simulated ? "Rehearsal stopped" : "Deployment stopped",
        subtitle: parts.join(" "),
        status: { word: "Stopped", tone: "warn", moving: false },
        canRetry: true,
      };
    }
  }
}

/**
 * Why "Retry deployment" is disabled, or undefined when it may run. Reads the
 * `deploy.plan` ActionPlan (`blocked` — the server's own refusal with its fix —
 * and `requiredRole`) and the caller's role; before the plan lands the action's
 * registered role (`fallbackRole`) stands in, so a viewer never sees an enabled
 * button on first paint. A plan that could not be fetched does not disable: the
 * server still refuses on execute.
 */
export function retryBlockedReason(
  plan: { blocked?: string; requiredRole?: WorkspaceRole } | undefined,
  callerRole: WorkspaceRole | null | undefined,
  fallbackRole: WorkspaceRole = "editor"
): string | undefined {
  const shortfall = roleShortfall(plan?.requiredRole ?? fallbackRole, callerRole, "Retrying a deployment");
  return shortfall ?? plan?.blocked;
}
