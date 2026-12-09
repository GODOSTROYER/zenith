/**
 * Domain vocabulary for the mobile app.
 *
 * These mirror the web product's `src/lib/domain/types.ts` (the canonical
 * definitions, with zod schemas) as plain TypeScript, plus the view models the
 * phone needs (health, metrics, cost, approvals). Field names match the web
 * types exactly wherever a web type exists, so a server payload is assignable
 * without mapping.
 */

export type ServiceKind = "web" | "worker" | "cron" | "static";
export type ResourceKind = "postgres" | "redis" | "object_store" | "queue" | "email";
/** managed: Zenith operates it · referenced: read-only in your cloud · external: documented only */
export type Ownership = "managed" | "referenced" | "external";
export type ServiceSize = "nano" | "small" | "standard" | "performance";
export type BindingCapability = "sql" | "cache" | "blob" | "queue_publish" | "queue_consume" | "smtp" | "http";

export interface EnvVar {
  key: string;
  value?: string;
  secretRef?: string;
}

export type ServiceSource =
  | { type: "image"; image: string }
  | { type: "git"; repo: string; ref: string; dockerfile?: string; contextDir?: string }
  | { type: "blueprint"; blueprint: string };

export interface Service {
  id: string;
  name: string;
  kind: ServiceKind;
  source: ServiceSource;
  size: ServiceSize;
  replicas: number;
  port?: number;
  healthPath?: string;
  schedule?: string;
  env: EnvVar[];
  ownership: Ownership;
}

export interface Resource {
  id: string;
  name: string;
  kind: ResourceKind;
  config: Record<string, string | number | boolean>;
  size: ServiceSize;
  ownership: Ownership;
  externalRef?: string;
}

export interface Route {
  id: string;
  host: string;
  pathPrefix: string;
  tls: boolean;
  managedDns: boolean;
}

/** An explained edge of the system graph: `from` uses `to` through `capability`. */
export interface Binding {
  id: string;
  from: string;
  to: string;
  capability: BindingCapability;
  note?: string;
}

export interface ManifestPolicies {
  approvalRequired: boolean;
  budgetUsdMonthly?: number;
  allowStatefulDeletion: boolean;
}

/** The canonical application manifest: a typed graph. */
export interface Manifest {
  version: 1;
  services: Service[];
  resources: Resource[];
  routes: Route[];
  bindings: Binding[];
}

export type EnvironmentClass = "sandbox" | "staging" | "production";
export type ProviderId = "sandbox" | "localstack" | "aws" | "kubernetes" | "gcp" | "azure" | "zenith";
/** Honest provider labels. Never present anything but `available` as deployable. */
export type ProviderAvailability = "available" | "preview" | "planned" | "coming_later";
export type Role = "admin" | "editor" | "viewer";

export interface Workspace {
  id: string;
  ownerId?: string;
  name: string;
  slug: string;
  createdAt: string;
}

export interface Member {
  id: string;
  workspaceId: string;
  name: string;
  email: string;
  role: Role;
}

export interface Invite {
  id: string;
  workspaceId: string;
  email: string;
  role: Role;
  createdBy: string;
  createdAt: string;
  acceptedAt?: string;
  expiresAt?: string;
  revokedAt?: string;
}

export interface CloudConnection {
  id: string;
  workspaceId: string;
  provider: ProviderId;
  label: string;
  region: string;
  status: "connecting" | "healthy" | "degraded" | "disconnected";
  grantedPermissions: string[];
  declaredPermissions?: string[];
  createdAt: string;
  lastCheckedAt?: string;
  revokedAt?: string;
}

export interface ProviderInfo {
  id: ProviderId;
  displayName: string;
  availability: ProviderAvailability;
  tagline: string;
  regions: string[];
}

export interface Project {
  id: string;
  workspaceId: string;
  name: string;
  slug: string;
  /** the editable manifest; may be ahead of what an environment has deployed */
  workingManifest: Manifest;
  createdAt: string;
  origin:
    | { type: "blank" }
    | { type: "blueprint"; blueprint: string }
    | { type: "import"; source: "compose" | "dockerfile" | "git" | "terraform" };
}

export interface Environment {
  id: string;
  projectId: string;
  name: string;
  class: EnvironmentClass;
  connectionId: string;
  region: string;
  deployedRevisionId?: string;
  policies: ManifestPolicies;
  baseDomain: string;
  activeDeploymentId?: string;
  createdAt: string;
}

export interface Actor {
  type: "user" | "navigator" | "system";
  id: string;
  name: string;
}

export interface Revision {
  id: string;
  projectId: string;
  number: number;
  manifest: Manifest;
  message: string;
  author: Actor;
  createdAt: string;
  /** environment ids this revision is currently deployed to */
  deployedTo?: string[];
}

export type DeploymentStatus =
  | "planning"
  | "awaiting_approval"
  | "applying"
  | "verifying"
  | "succeeded"
  | "failed"
  | "rolling_back"
  | "rolled_back"
  | "cancelled";

export type StepStatus = "pending" | "running" | "done" | "failed" | "skipped";
export type DeploymentPhase = "prepare" | "provision" | "release" | "verify";

export interface DeploymentStep {
  id: string;
  seq: number;
  phase: DeploymentPhase;
  title: string;
  targetId: string;
  status: StepStatus;
  startedAt?: string;
  endedAt?: string;
  detail?: string;
  error?: string;
}

export interface Output {
  key: string;
  label: string;
  value: string;
  kind: "url" | "hostname" | "connection" | "text";
  targetId?: string;
  /** sandbox output — must be labelled simulated wherever it is shown */
  simulated?: boolean;
}

export interface Deployment {
  id: string;
  projectId: string;
  environmentId: string;
  revisionId: string;
  status: DeploymentStatus;
  steps: DeploymentStep[];
  outputs: Output[];
  changeSummary: string;
  estCostDeltaUsd: number;
  actor: Actor;
  createdAt: string;
  startedAt?: string;
  endedAt?: string;
  error?: string;
  previousRevisionId?: string;
}

export type DeploymentEvent = { ts: string; deploymentId: string; seq: number } & (
  | { type: "status"; status: DeploymentStatus }
  | { type: "step"; stepId: string; status: StepStatus; error?: string }
  | { type: "log"; stepId: string; line: string; stream: "info" | "provider" }
  | { type: "output"; output: Output }
);

export interface AuditEvent {
  ts: string;
  id: string;
  workspaceId: string;
  projectId?: string;
  environmentId?: string;
  actor: Actor;
  actionId: string;
  input: unknown;
  result: "ok" | "error" | "denied";
  summary: string;
  error?: string;
}

export type ChangeOp = "create" | "update" | "delete";
export type Risk = "low" | "medium" | "high";

export interface ChangeItem {
  op: ChangeOp;
  nodeType: "service" | "resource" | "route" | "binding" | "manifest";
  nodeId: string;
  nodeName: string;
  fields?: { field: string; before: unknown; after: unknown }[];
  /** plain-language reason this change happens */
  explanation: string;
  costDeltaUsd: number;
  risk: Risk;
}

export interface Changeset {
  items: ChangeItem[];
  totalCostDeltaUsd: number;
  projectedMonthlyUsd: number;
  warnings: string[];
}

export interface SecurityFinding {
  id: string;
  projectId: string;
  environmentId?: string;
  severity: Risk;
  title: string;
  detail: string;
  targetId?: string;
  fix?: { actionId: string; input: unknown; label: string };
  status: "open" | "fixed_pending_deploy" | "resolved" | "dismissed";
  createdAt: string;
  resolvedAt?: string;
}

export type AlertKind = "health_degraded" | "deploy_failed" | "budget_exceeded" | "replicas_below";

export interface AlertRule {
  id: string;
  projectId: string;
  environmentId: string;
  kind: AlertKind;
  threshold?: number;
  enabled: boolean;
  channelIds?: string[];
  createdBy: Actor;
  createdAt: string;
}

export interface AlertEvent {
  id: string;
  ruleId: string;
  projectId: string;
  environmentId: string;
  firedAt: string;
  resolvedAt?: string;
  resolvedReason?: string;
  summary: string;
  severity: Risk;
  detail: string;
  simulated: boolean;
  acknowledgedAt?: string;
  acknowledgedBy?: Actor;
  acknowledgedNote?: string;
}

/** Redacted channel as the API exposes it: no secrets, target masked to scheme + host. */
export interface PublicAlertChannel {
  id: string;
  kind: "webhook" | "slack" | "email";
  name: string;
  target: string;
  hasSecret: boolean;
  enabled: boolean;
}

/** 1 observe · 2 plan · 3 approve · 4 bounded · 5 autonomous */
export type AutonomyLevel = "observe" | "plan" | "approve" | "bounded" | "autonomous";
export const AUTONOMY_LEVELS: AutonomyLevel[] = ["observe", "plan", "approve", "bounded", "autonomous"];

export interface NavigatorVerification {
  scope: "run";
  source: "provider";
  status: "passed" | "failed";
  simulated: boolean;
  checkedAt: string;
  evidenceRef: string;
  checks?: { deploymentId: string; revisionId: string; provider: ProviderId; detail: string; passed: boolean }[];
}

export interface NavigatorStep {
  id: string;
  seq: number;
  title: string;
  rationale: string;
  actionId: string;
  input: unknown;
  risk: Risk;
  needsApproval: boolean;
  requiredRole?: Role;
  status: "proposed" | "running" | "done" | "failed" | "skipped";
  resultSummary?: string;
  deploymentId?: string;
  error?: string;
}

export interface NavigatorRun {
  id: string;
  projectId: string;
  goal: string;
  status: "planning" | "awaiting_approval" | "executing" | "done" | "failed" | "cancelled";
  steps: NavigatorStep[];
  createdAt: string;
  endedAt?: string;
  summary?: string;
  verification?: NavigatorVerification;
  verificationPending?: boolean;
  verificationNote?: string;
}

/**
 * Gimbal's five workflow states. They come from typed application state, never
 * from assistant prose. `verified` requires non-simulated provider evidence.
 */
export type GimbalState = "planning" | "awaiting_approval" | "applying" | "verified" | "blocked";
/** Neutral lifecycle presentations that must never borrow Verified's success styling. */
export type GimbalNeutral = "ready" | "plan_complete" | "completed" | "simulation_complete" | "cancelled";

/* ------------------------------ view models ------------------------------ */

export interface SessionUser {
  id: string;
  name: string;
  email: string;
}

export interface WorkspaceRow {
  id: string;
  name: string;
  slug: string;
  role: Role;
}

export interface ActionCatalogEntry {
  id: string;
  title: string;
  category: string;
  risk: Risk;
  requiredRole: Role;
}

/** The single payload the shell hydrates from (web: GET /api/bootstrap). */
export interface Bootstrap {
  workspace: Workspace;
  workspaces: WorkspaceRow[];
  projects: Project[];
  environments: Environment[];
  /** latest deployment per environment */
  deployments: Deployment[];
  connections: CloudConnection[];
  providers: ProviderInfo[];
  catalog: ActionCatalogEntry[];
  settings: { autonomy: AutonomyLevel; alertChannels: PublicAlertChannel[] };
  user: SessionUser | null;
  role: Role | null;
  auth: { configured: boolean };
  members: Member[];
}

export type HealthState = "healthy" | "degraded" | "down" | "unknown" | "not_deployed";

export interface ServiceHealth {
  serviceId: string;
  name: string;
  state: HealthState;
  readyReplicas: number;
  desiredReplicas: number;
  /** last check latency, ms */
  latencyMs?: number;
  note?: string;
}

export interface EnvironmentHealth {
  environmentId: string;
  state: HealthState;
  checkedAt: string;
  services: ServiceHealth[];
  /** true when the numbers come from the sandbox simulation */
  simulated: boolean;
}

export type MetricKind = "requests" | "latency_p95" | "error_rate" | "cpu" | "memory";
export type MetricRange = "1h" | "24h" | "7d";

export interface MetricSeries {
  kind: MetricKind;
  label: string;
  unit: "rpm" | "ms" | "%" | "MB";
  serviceId?: string;
  points: { t: string; v: number }[];
  current: number;
  /** change against the previous window, percent */
  deltaPct: number;
  simulated: boolean;
}

export interface LogLine {
  ts: string;
  level: "debug" | "info" | "warn" | "error";
  serviceId: string;
  message: string;
  simulated: boolean;
}

export interface CostLine {
  nodeId: string;
  nodeName: string;
  nodeType: "service" | "resource" | "route";
  kind: ServiceKind | ResourceKind | "route";
  detail: string;
  monthlyUsd: number;
}

/** Costs are always estimates and are labelled so wherever they are shown. */
export interface CostEstimate {
  environmentId: string;
  monthlyUsd: number;
  budgetUsdMonthly?: number;
  lines: CostLine[];
  /** last six months of the estimate, oldest first */
  history: { month: string; usd: number }[];
}

/** A plan: what would change, what it costs, what it risks — before anything applies. */
export interface DeployPlan {
  projectId: string;
  environmentId: string;
  /** revision the environment runs now, if any */
  fromRevisionId?: string;
  changeset: Changeset;
  risk: Risk;
  approvalRequired: boolean;
  /** why this caller cannot execute, if they cannot */
  blockedReason?: string;
  /** ordered steps the deployment would run */
  steps: { phase: DeploymentPhase; title: string; targetId: string }[];
  simulated: boolean;
}

export type ApprovalKind = "deployment" | "navigator_step";

/** One thing waiting on a human decision. */
export interface Approval {
  id: string;
  kind: ApprovalKind;
  projectId: string;
  environmentId?: string;
  title: string;
  summary: string;
  risk: Risk;
  costDeltaUsd?: number;
  requestedBy: Actor;
  requestedAt: string;
  deploymentId?: string;
  runId?: string;
  stepId?: string;
}

export interface Blueprint {
  id: string;
  name: string;
  summary: string;
  services: number;
  resources: number;
  estMonthlyUsd: number;
  tags: string[];
}

export interface SecretRef {
  name: string;
  projectId: string;
  usedBy: string[];
  updatedAt: string;
}

export interface RevisionDetail {
  revision: Revision;
  /** diff against the previous revision */
  changeset: Changeset;
  previous?: Revision;
}

export interface ProjectDetail {
  project: Project;
  environments: Environment[];
  revisions: Revision[];
  /** changes in the working manifest not yet deployed, per environment id */
  pendingChanges: Record<string, number>;
}

export interface ServerProbe {
  ok: boolean;
  /** whether the server has sign-in enabled */
  authConfigured: boolean;
  signedIn: boolean;
  message?: string;
}
