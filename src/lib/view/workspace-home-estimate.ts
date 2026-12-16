/**
 * Workspace home (S1): one pure derivation from the store's rows to what the
 * Projects home (01/02), Usage (06) and Usage & billing (42) show — project
 * cards, the workspace estimate, per-environment cost lines and the recent
 * deployments list.
 *
 * Lifted from the old `overview/page.tsx` so every screen prices the same way:
 * each environment's changeset is `diffManifests(deployed, working, pricer)`
 * priced for that environment's provider/region (`changesetPricerFor` +
 * `costTargetFor`, both pure). Pages call this inside `runInStoreScope` with
 * `db()` — the snapshot is plain data, nothing here touches the store.
 *
 * Every dollar is an estimate (PLAN D2): callers keep the "est." wording and
 * show "Simulated" wherever `simulated` is true.
 */
import { changesetPricerFor, costTargetFor, estimateManifestCost, providerName } from "@/lib/cost/estimate";
import { diffManifests } from "@/lib/domain/graph";
import {
  emptyManifest,
  type AnyManifest,
  type Changeset,
  type CloudConnection,
  type Deployment,
  type DeploymentStatus,
  type Environment,
  type EnvironmentClass,
  type Project,
  type Revision,
} from "@/lib/domain/types";
import type { ManifestGraph } from "./manifest-shape";
import { nodeDisplayName } from "./manifest-shape";
import { providerMarkFor, type ProviderMarkKind } from "./mark-kinds";

/** The store rows this derivation reads — `db()` satisfies it. */
export interface WorkspaceSnapshot {
  projects: readonly Project[];
  environments: readonly Environment[];
  connections: readonly CloudConnection[];
  revisions: readonly Revision[];
  deployments: readonly Deployment[];
}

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

const round2 = (n: number) => Math.round(n * 100) / 100;

const graphOf = (m: AnyManifest): ManifestGraph => ({
  services: m.services ?? [],
  resources: m.resources ?? [],
  routes: m.routes ?? [],
  bindings: m.bindings ?? [],
});

/** Services + resources Zenith manages — what the design counts as "5 services". */
export function managedNodeCount(m: ManifestGraph): number {
  return m.services.length + m.resources.filter((r) => r.ownership === "managed").length;
}

/** Display names of referenced / external resources — billed outside Zenith. */
export function externalResources(m: ManifestGraph): string[] {
  return m.resources.filter((r) => r.ownership !== "managed").map((r) => nodeDisplayName(m, r.id));
}

export function hostingView(connection: Pick<CloudConnection, "provider"> | undefined): HostingView {
  const provider = connection?.provider ?? "sandbox";
  const simulated = provider === "sandbox" || provider === "localstack";
  const label = provider === "zenith" ? "Zenith" : providerName(provider);
  return {
    provider,
    mark: providerMarkFor(provider),
    label,
    simulated,
    ...(provider === "aws" ? { availability: "Preview" as const } : {}),
  };
}

/** Production first, then staging, then the rest; creation order within a class. */
export function orderEnvironments<E extends Pick<Environment, "class" | "createdAt">>(envs: readonly E[]): E[] {
  const rank: Record<string, number> = { production: 0, staging: 1 };
  return [...envs].sort((a, b) => (rank[a.class] ?? 2) - (rank[b.class] ?? 2) || a.createdAt.localeCompare(b.createdAt));
}

/** The project's status, from its primary environment's newest deployment. */
export function projectStatus(
  working: ManifestGraph,
  primary: Pick<Environment, "deployedRevisionId"> | undefined,
  latest: Pick<Deployment, "status"> | undefined
): ProjectStatus {
  switch (latest?.status) {
    case "planning":
    case "applying":
    case "verifying":
    case "rolling_back":
      return "deploying";
    case "failed":
      return "failed";
    case "awaiting_approval":
      return "needs_approval";
  }
  if (primary?.deployedRevisionId) return "online";
  return managedNodeCount(working) === 0 && working.resources.length === 0 ? "empty" : "not_deployed";
}

const atOf = (d: Deployment) => d.endedAt ?? d.startedAt ?? d.createdAt;

export function deriveWorkspaceHome(
  snap: WorkspaceSnapshot,
  workspaceId: string,
  opts: { recentLimit?: number } = {}
): WorkspaceHome {
  const projects = snap.projects.filter((p) => p.workspaceId === workspaceId);
  const revisions = new Map(snap.revisions.map((r) => [r.id, r]));
  const connections = new Map(snap.connections.map((c) => [c.id, c]));

  const latestDeploy = new Map<string, Deployment>();
  const lastSuccess = new Map<string, Deployment>();
  for (const dep of snap.deployments) {
    const cur = latestDeploy.get(dep.environmentId);
    if (!cur || cur.createdAt < dep.createdAt) latestDeploy.set(dep.environmentId, dep);
    if (dep.status !== "succeeded") continue;
    const won = lastSuccess.get(dep.environmentId);
    if (!won || atOf(won) < atOf(dep)) lastSuccess.set(dep.environmentId, dep);
  }

  const fallbacks = new Set<string>();

  const rows: HomeProject[] = projects.map((p) => {
    const working = graphOf(p.workingManifest);
    const envs = orderEnvironments(snap.environments.filter((e) => e.projectId === p.id));
    let lastDeployedAt: string | undefined;

    const environments: EnvironmentCost[] = envs.map((e) => {
      const connection = connections.get(e.connectionId);
      const pricer = changesetPricerFor(costTargetFor(e, connection?.provider, connection?.region), {
        envName: e.name,
        envClass: e.class,
      });
      const deployedManifest = e.deployedRevisionId ? revisions.get(e.deployedRevisionId)?.manifest : undefined;
      const changeset: Changeset = diffManifests(deployedManifest ?? emptyManifest(), p.workingManifest, pricer);
      const cost = changeset.cost;
      if (cost?.basis === "flat_fallback") fallbacks.add(cost.label);
      const deployed = Boolean(deployedManifest);
      const deployedGraph = deployedManifest ? graphOf(deployedManifest) : undefined;
      const lines: CostLine[] =
        deployedGraph && cost?.deployedPerNodeMonthlyUsd
          ? Object.entries(cost.deployedPerNodeMonthlyUsd)
              .filter(([id]) => deployedGraph.services.some((s) => s.id === id) || deployedGraph.resources.some((r) => r.id === id))
              .map(([id, usd]) => ({ nodeId: id, label: nodeDisplayName(deployedGraph, id), usd: round2(usd) }))
          : [];
      const done = lastSuccess.get(e.id);
      const at = done ? atOf(done) : undefined;
      if (at && (!lastDeployedAt || lastDeployedAt < at)) lastDeployedAt = at;
      return {
        id: e.id,
        name: e.name,
        klass: e.class,
        region: cost?.region ?? e.region,
        hosting: hostingView(connection),
        deployed,
        deployedUsd: deployed ? round2(cost?.currentMonthlyUsd ?? 0) : 0,
        workingUsd: round2(changeset.projectedMonthlyUsd),
        lines,
        sharedUsd: deployed ? round2(cost?.deployedSharedMonthlyUsd ?? 0) : 0,
        pendingChanges: changeset.items.length,
        ...(cost?.label ? { basisLabel: cost.label } : {}),
        flatFallback: cost?.basis === "flat_fallback",
      };
    });

    const primaryEnv = envs[0];
    const primary = environments[0];
    const primaryDeployed = primaryEnv?.deployedRevisionId ? revisions.get(primaryEnv.deployedRevisionId)?.manifest : undefined;
    const graph = primaryDeployed ? graphOf(primaryDeployed) : working;
    const monthlyUsd = round2(environments.reduce((n, e) => n + e.deployedUsd, 0));
    const simulatedUsd = round2(environments.filter((e) => e.hosting.simulated).reduce((n, e) => n + e.deployedUsd, 0));

    return {
      id: p.id,
      name: p.name,
      slug: p.slug,
      status: projectStatus(working, primaryEnv, primaryEnv ? latestDeploy.get(primaryEnv.id) : undefined),
      hosting: primary?.hosting ?? null,
      nodeCount: managedNodeCount(graph),
      monthlyUsd,
      simulatedUsd,
      basis: environments.some((e) => e.deployed) ? "deployed" : "none",
      workingUsd:
        primary?.workingUsd ??
        round2(estimateManifestCost(p.workingManifest, { provider: "aws", region: "us-east-1", simulated: false }).totalUsd),
      graph,
      billedSeparately: externalResources(graph),
      environments,
      ...(lastDeployedAt ? { lastDeployedAt } : {}),
    };
  });

  return {
    projects: rows,
    totalUsd: round2(rows.reduce((n, r) => n + r.monthlyUsd, 0)),
    simulatedUsd: round2(rows.reduce((n, r) => n + r.simulatedUsd, 0)),
    fallbackLabels: [...fallbacks],
    recent: recentDeployments(snap, projects, opts.recentLimit ?? 5),
  };
}

/** The workspace's newest deployments, newest first. */
export function recentDeployments(
  snap: Pick<WorkspaceSnapshot, "environments" | "revisions" | "deployments">,
  projects: readonly Pick<Project, "id" | "slug" | "name">[],
  limit = 5
): RecentDeployment[] {
  const byId = new Map(projects.map((p) => [p.id, p]));
  const envs = new Map(snap.environments.map((e) => [e.id, e]));
  const revisions = new Map(snap.revisions.map((r) => [r.id, r]));
  return snap.deployments
    .filter((d) => byId.has(d.projectId) && envs.has(d.environmentId))
    .map((d): RecentDeployment => {
      const p = byId.get(d.projectId)!;
      const e = envs.get(d.environmentId)!;
      return {
        id: d.id,
        projectId: p.id,
        projectSlug: p.slug,
        projectName: p.name,
        summary: d.changeSummary,
        environmentId: e.id,
        envName: e.name,
        envClass: e.class,
        revisionNumber: revisions.get(d.revisionId)?.number ?? null,
        status: d.status,
        at: atOf(d),
      };
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limit);
}
