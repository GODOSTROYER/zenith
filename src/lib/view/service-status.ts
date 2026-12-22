/**
 * The status word on a node card, the inspector header and the project card
 * (PLAN D6): Online / Degraded / Crashed / Linked / Planned / Not deployed.
 *
 * Reads:
 *   - `Service.ownership` / `Resource.ownership` — referenced or external → Linked
 *   - `Environment.deployedRevisionId` — never deployed → Not deployed
 *   - whether the node is in the deployed revision: the deployed manifest when
 *     the caller has it, else the changeset's `ChangeItem.op` for this node
 *     (`create` = not deployed yet → Planned)
 *   - `GET /api/health/[envId]` → `services[id]` `{ status, replicasReady,
 *     replicasDesired, reason }` and the payload's `simulated` flag. Typed
 *     structurally here: the producer (`lib/logsim`) is L3 and this module is L0.
 *
 * "Slow" is deliberately absent: nothing measures latency (map
 * `project-views.md`, Open question 2). It belongs to a latency stub.
 */
import type { ChangeOp, Deployment, Environment, Resource, Service } from "@/lib/domain/types";
import type { ManifestGraph } from "./manifest-shape";

/** One service's entry in the health payload (mirrors `logsim` `ServiceHealth`). */
export interface ServiceHealthLike {
  status: "ok" | "degraded";
  replicasReady: number;
  replicasDesired: number;
  latencyMs?: number;
  reason?: string;
}

/** `GET /api/health/[envId]`, as much of it as a status needs. */
export interface HealthPayloadLike {
  simulated: boolean;
  services: Record<string, ServiceHealthLike>;
}

export type ServiceState = "online" | "degraded" | "crashed" | "linked" | "planned" | "not_deployed" | "unchecked";
export type StatusTone = "ok" | "warn" | "err" | "idle" | "info";

export interface ServiceStatusView {
  state: ServiceState;
  label: string;
  tone: StatusTone;
  /** true when the word comes from simulated health — the UI must say "Simulated" */
  simulated: boolean;
  /** true only when the scoped health reader reported this node. */
  healthChecked?: boolean;
  /** the producer's own sentence, when it gave one (health `reason`) */
  reason?: string;
  /** "2/3 ready" when replica counts are known */
  replicas?: string;
}

export interface ServiceStatusInput {
  node: Pick<Service, "id" | "ownership"> | Pick<Resource, "id" | "ownership">;
  /** whether the node is a service (has health) or a resource (has none) */
  nodeType: "service" | "resource";
  environment: Pick<Environment, "deployedRevisionId"> | undefined;
  /** manifest currently deployed to this environment, when loaded */
  deployedManifest?: ManifestGraph | null;
  /** this node's op in the environment's changeset, when it has one */
  pendingOp?: ChangeOp;
  health?: HealthPayloadLike;
}

const LABEL: Record<ServiceState, string> = {
  unchecked: "Runtime not checked",
  online: "Online",
  degraded: "Degraded",
  crashed: "Crashed",
  linked: "Linked",
  planned: "Planned",
  not_deployed: "Not deployed",
};

const TONE: Record<ServiceState, StatusTone> = {
  unchecked: "idle",
  online: "ok",
  degraded: "warn",
  crashed: "err",
  linked: "idle",
  planned: "info",
  not_deployed: "idle",
};

const view = (state: ServiceState, extra: Partial<ServiceStatusView> = {}): ServiceStatusView => ({
  state,
  label: LABEL[state],
  tone: TONE[state],
  simulated: false,
  ...extra,
});

/** Is `nodeId` part of the deployed revision? Deployed manifest first, changeset op second. */
export function isNodeDeployed(nodeId: string, deployedManifest: ManifestGraph | null | undefined, pendingOp?: ChangeOp): boolean {
  if (deployedManifest)
    return deployedManifest.services.some((s) => s.id === nodeId) || deployedManifest.resources.some((r) => r.id === nodeId);
  return pendingOp !== "create";
}

export function serviceStatus(input: ServiceStatusInput): ServiceStatusView {
  const { node, environment, health } = input;
  if (node.ownership === "referenced" || node.ownership === "external") return view("linked");
  if (!environment?.deployedRevisionId) return view("not_deployed");
  if (!isNodeDeployed(node.id, input.deployedManifest, input.pendingOp)) return view("planned");

  if (input.nodeType === "resource") {
    // No adapter reports resource health: the honest claim is "provisioned by
    // the last successful deployment", not a measurement.
    return view("online", {
      label: "Provisioned", tone: "idle", healthChecked: false,
      reason: "Provisioned by the last successful deployment. Not health-checked.",
    });
  }

  const h = health?.services[node.id];
  if (!h) {
    // Deployed, but no health answer (payload not loaded yet, or the service
    // is not managed): say what is known — it is deployed — and nothing more.
    return { state: "online", label: "Deployed", tone: "idle", simulated: false, healthChecked: false };
  }
  const replicas = `${h.replicasReady}/${h.replicasDesired} ready`;
  const simulated = health?.simulated ?? false;
  if (h.replicasDesired > 0 && h.replicasReady === 0) return view("crashed", { simulated, healthChecked: true, reason: h.reason, replicas });
  if (h.status === "degraded") return view("degraded", { simulated, healthChecked: true, reason: h.reason, replicas });
  return view("online", { simulated, healthChecked: true, reason: h.reason, replicas });
}

/* ------------------------------- project card ------------------------------ */

export type ProjectState = "online" | "empty" | "deploying" | "needs_approval" | "failed" | "not_deployed";

export interface ProjectStatusView {
  state: ProjectState;
  label: string;
  tone: StatusTone | "running";
}

const PROJECT: Record<ProjectState, Omit<ProjectStatusView, "state">> = {
  online: { label: "Online", tone: "ok" },
  empty: { label: "Empty", tone: "idle" },
  deploying: { label: "Deploying", tone: "running" },
  needs_approval: { label: "Needs approval", tone: "warn" },
  failed: { label: "Failed", tone: "err" },
  not_deployed: { label: "Not deployed", tone: "idle" },
};

/** The environment a project card speaks for: Production first, else the first one. Reads `Environment.class`. */
export function primaryEnvironment<E extends Pick<Environment, "class">>(environments: readonly E[]): E | undefined {
  return environments.find((e) => e.class === "production") ?? environments[0];
}

/**
 * The project card's status (screen 01). Reads the working manifest's node
 * count (`services` + `resources`; nothing → Empty), the primary environment's
 * `deployedRevisionId`, and that environment's newest `Deployment.status` —
 * the same rule as `envStatus()` in `(product)/overview/rows.ts`.
 */
export function projectStatus(input: {
  manifest: ManifestGraph;
  environment: Pick<Environment, "deployedRevisionId"> | undefined;
  latestDeployment?: Pick<Deployment, "status">;
}): ProjectStatusView {
  const state = ((): ProjectState => {
    if (input.manifest.services.length + input.manifest.resources.length === 0) return "empty";
    switch (input.latestDeployment?.status) {
      case "planning":
      case "applying":
      case "verifying":
      case "rolling_back":
        return "deploying";
      case "awaiting_approval":
        return "needs_approval";
      case "failed":
        return "failed";
    }
    return input.environment?.deployedRevisionId ? "online" : "not_deployed";
  })();
  return { state, ...PROJECT[state] };
}
