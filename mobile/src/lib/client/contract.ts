/**
 * The one seam between screens and data.
 *
 * Two implementations exist: `DemoClient` (a bundled, clearly-labelled sample
 * workspace with a simulated engine, so the app is fully usable offline) and
 * `RemoteClient` (HTTP against a Zenith server). Screens never call either
 * directly — they use the hooks in `@/lib/queries`.
 */
import type {
  AlertEvent,
  AlertRule,
  Approval,
  AuditEvent,
  AutonomyLevel,
  Blueprint,
  Bootstrap,
  CostEstimate,
  DeployPlan,
  Deployment,
  DeploymentEvent,
  EnvironmentHealth,
  LogLine,
  MetricRange,
  MetricSeries,
  NavigatorRun,
  Project,
  ProjectDetail,
  Revision,
  RevisionDetail,
  SecretRef,
  SecurityFinding,
  ServiceSize,
} from "@/lib/types";

/** An API failure. `fix` names what to do about it — every error names its fix. */
export class ZenithError extends Error {
  status: number;
  fix?: string;
  constructor(message: string, status = 500, fix?: string) {
    super(message);
    this.name = "ZenithError";
    this.status = status;
    this.fix = fix;
  }
}

/** Thrown when a server (or the demo) has no equivalent for a call. Screens show it honestly. */
export class UnsupportedError extends ZenithError {
  constructor(what: string) {
    super(`${what} is not available on this server.`, 501, "Open Zenith on the web for this.");
    this.name = "UnsupportedError";
  }
}

export interface AuditScope {
  projectId?: string;
  environmentId?: string;
  limit?: number;
}

export interface ServicePatch {
  replicas?: number;
  size?: ServiceSize;
}

export interface ZenithClient {
  readonly mode: "demo" | "remote";
  /** human label for where data comes from, e.g. "Demo workspace" or the server host */
  readonly origin: string;

  bootstrap(): Promise<Bootstrap>;
  selectWorkspace(workspaceId: string): Promise<void>;

  /* projects */
  project(projectId: string): Promise<ProjectDetail>;
  blueprints(): Promise<Blueprint[]>;
  createProject(input: { name: string; blueprintId?: string }): Promise<Project>;
  /** edits the working manifest only; nothing is applied until a deploy */
  updateService(projectId: string, serviceId: string, patch: ServicePatch): Promise<Project>;

  /* revisions */
  revisions(projectId: string): Promise<Revision[]>;
  revision(revisionId: string): Promise<RevisionDetail>;

  /* deploys — plan first, then execute */
  planDeploy(projectId: string, environmentId: string): Promise<DeployPlan>;
  executeDeploy(projectId: string, environmentId: string, message?: string): Promise<Deployment>;
  /** plan a rollback of an environment to an earlier revision */
  planRollback(environmentId: string, revisionId: string): Promise<DeployPlan>;
  executeRollback(environmentId: string, revisionId: string): Promise<Deployment>;
  deployments(environmentId: string): Promise<Deployment[]>;
  deployment(deploymentId: string): Promise<Deployment>;
  cancelDeployment(deploymentId: string): Promise<void>;
  /**
   * Live deployment events (steps, logs, outputs, status), replayed from the
   * start. Returns an unsubscribe function. `onDone` fires when the stream ends.
   */
  subscribeDeployment(deploymentId: string, onEvent: (event: DeploymentEvent) => void, onDone?: () => void): () => void;

  /* observe */
  health(environmentId: string): Promise<EnvironmentHealth>;
  metrics(environmentId: string, range: MetricRange, serviceId?: string): Promise<MetricSeries[]>;
  logs(environmentId: string, serviceId: string, opts?: { limit?: number }): Promise<LogLine[]>;
  cost(environmentId: string): Promise<CostEstimate>;

  /* security */
  findings(projectId: string): Promise<SecurityFinding[]>;
  secrets(projectId: string): Promise<SecretRef[]>;

  /* activity */
  audit(scope?: AuditScope): Promise<AuditEvent[]>;
  alerts(projectId: string): Promise<{ rules: AlertRule[]; events: AlertEvent[] }>;
  acknowledgeAlert(projectId: string, eventId: string, note?: string): Promise<void>;
  setAlertRuleEnabled(projectId: string, ruleId: string, enabled: boolean): Promise<void>;

  /* approvals */
  approvals(): Promise<Approval[]>;
  decideApproval(approvalId: string, decision: "approve" | "reject", note?: string): Promise<void>;

  /* navigator */
  navigatorRuns(projectId: string): Promise<NavigatorRun[]>;
  navigatorRun(runId: string): Promise<NavigatorRun>;
  /** ask the Navigator for a plan toward a goal; it never executes past the autonomy level */
  startNavigatorRun(projectId: string, goal: string): Promise<NavigatorRun>;
  approveNavigatorStep(runId: string, stepId: string): Promise<NavigatorRun>;
  cancelNavigatorRun(runId: string): Promise<void>;
  setAutonomy(level: AutonomyLevel): Promise<void>;

  /* connections */
  verifyConnection(connectionId: string): Promise<void>;
}
