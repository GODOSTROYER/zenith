/**
 * Workspace home data and labels shared with the browser. The server prepares
 * these snapshots using regional pricing; project cards only display them.
 */
import type { DeploymentStatus, EnvironmentClass } from "@/lib/domain/types";
import type { ManifestGraph } from "./manifest-shape";
import type { ProviderMarkKind } from "./mark-kinds";

/** The card's status word (PLAN D6 vocabulary + deployment states). */
export type ProjectStatus = "online" | "empty" | "deploying" | "failed" | "needs_approval" | "not_deployed";

export const PROJECT_STATUS_WORD: Record<ProjectStatus, string> = {
  online: "Online",
  empty: "Empty",
  deploying: "Deploying",
  failed: "Deploy failed",
  needs_approval: "Needs approval",
  not_deployed: "Not deployed",
};

/** StatusBadge tone per status. */
export const PROJECT_STATUS_TONE: Record<ProjectStatus, "ok" | "warn" | "err" | "info" | "idle" | "running"> = {
  online: "ok",
  empty: "idle",
  deploying: "running",
  failed: "err",
  needs_approval: "warn",
  not_deployed: "idle",
};

export interface HostingView {
  /** backend provider id of the connection that executes deploys ("sandbox", "aws", "zenith"…) */
  provider: string;
  /** `ProviderMark` kind, null when the provider has no mark */
  mark: ProviderMarkKind | null;
  /** the honest provider word: "Zenith", "AWS", "Sandbox", "LocalStack" */
  label: string;
  /** Sandbox / LocalStack — nothing is billed; "Simulated" must show */
  simulated: boolean;
  /** availability where the provider is not GA ("Preview" for AWS today) */
  availability?: "Preview";
}

export interface CostLine {
  nodeId: string;
  /** node display name ("web", "Postgres") */
  label: string;
  usd: number;
}

export interface EnvironmentCost {
  id: string;
  name: string;
  klass: EnvironmentClass;
  region: string;
  hosting: HostingView;
  deployed: boolean;
  /** est. $/mo of what this environment runs now (0 when never deployed) */
  deployedUsd: number;
  /** est. $/mo once the working copy is deployed here */
  workingUsd: number;
  /** per-node lines of what is deployed now (empty when never deployed) */
  lines: CostLine[];
  /** shared networking (load balancer, NAT, egress) of what is deployed now */
  sharedUsd: number;
  /** undeployed changes between the working copy and what this runs */
  pendingChanges: number;
  /** pricing provenance (`cost.label`) */
  basisLabel?: string;
  /** priced from the flat-rate fallback table */
  flatFallback: boolean;
}

export interface HomeProject {
  id: string;
  name: string;
  slug: string;
  status: ProjectStatus;
  /** hosting of the primary (production, else first) environment; null when the project has none */
  hosting: HostingView | null;
  /** services + resources Zenith manages in the deployed manifest (working manifest when never deployed) */
  nodeCount: number;
  /** est. $/mo of everything deployed, summed across environments */
  monthlyUsd: number;
  /** part of `monthlyUsd` that runs simulated (never billed) */
  simulatedUsd: number;
  /** "deployed" when any environment runs something; else the figure is 0 and drafts are excluded */
  basis: "deployed" | "none";
  /** est. $/mo of the working copy on the primary environment (draft, not yet deployed) */
  workingUsd: number;
  /** the graph the card thumbnail draws (deployed manifest of the primary env, else working copy) */
  graph: ManifestGraph;
  /** referenced (external) resources billed outside Zenith, by display name */
  billedSeparately: string[];
  /** per environment, primary first */
  environments: EnvironmentCost[];
  /** newest finished deployment across the project's environments */
  lastDeployedAt?: string;
}

export interface RecentDeployment {
  id: string;
  projectId: string;
  projectSlug: string;
  projectName: string;
  summary: string;
  environmentId: string;
  envName: string;
  envClass: EnvironmentClass;
  revisionNumber: number | null;
  status: DeploymentStatus;
  /** finished time, else start, else creation */
  at: string;
}

export interface WorkspaceHome {
  projects: HomeProject[];
  totalUsd: number;
  simulatedUsd: number;
  /** flat-rate fallback provenance labels, deduplicated */
  fallbackLabels: string[];
  recent: RecentDeployment[];
}
