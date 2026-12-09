/**
 * The demo workspace's in-memory store: one mutable state object, seeded once,
 * plus the small helpers every other demo module reads and writes it through.
 * Nothing here is persisted — a reload starts from the seed again.
 */
import type {
  Actor,
  AlertEvent,
  AlertRule,
  AuditEvent,
  AutonomyLevel,
  CloudConnection,
  Deployment,
  DeploymentEvent,
  Environment,
  Manifest,
  Member,
  NavigatorRun,
  Project,
  PublicAlertChannel,
  Revision,
  Role,
  SecretRef,
  SecurityFinding,
  SessionUser,
  Workspace,
} from "@/lib/types";

import { ZenithError } from "../contract";
import { buildSeed } from "./seed";

export interface DemoState {
  seededAt: number;
  user: SessionUser;
  workspaces: { workspace: Workspace; role: Role }[];
  activeWorkspaceId: string;
  members: Member[];
  connections: CloudConnection[];
  projects: Project[];
  environments: Environment[];
  revisions: Revision[];
  deployments: Deployment[];
  /** recorded event streams; seeded deployments get theirs synthesised on first read */
  events: Record<string, DeploymentEvent[]>;
  audit: AuditEvent[];
  alertRules: AlertRule[];
  alertEvents: AlertEvent[];
  alertChannels: PublicAlertChannel[];
  findings: SecurityFinding[];
  secrets: SecretRef[];
  runs: NavigatorRun[];
  /** who asked for each Navigator run */
  runRequesters: Record<string, Actor>;
  autonomy: AutonomyLevel;
  /** health that is not simply "what is deployed is healthy": environment id → service id */
  degraded: Record<string, Record<string, { since: string; note: string; errorPct: number }>>;
  counter: number;
}

export const NAVIGATOR: Actor = { type: "navigator", id: "navigator", name: "Navigator" };
export const SYSTEM: Actor = { type: "system", id: "zenith", name: "Zenith" };

let state: DemoState | undefined;

/** The live state, seeded on first use. */
export function db(): DemoState {
  return (state ??= buildSeed(Date.now()));
}

/** Everything that leaves the store is a copy; callers can never mutate it. */
export function clone<T>(value: T): T {
  return value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T);
}

export const nowIso = (): string => new Date().toISOString();

export function nextId(prefix: string): string {
  const s = db();
  s.counter += 1;
  return `${prefix}_${s.counter.toString(36).padStart(4, "0")}`;
}

let latencyTick = 0;

/** A small, varying, realistic wait so loading states are exercised (120–350 ms). */
export function latency(): Promise<void> {
  latencyTick += 1;
  const ms = 120 + ((latencyTick * 73) % 231);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/* --------------------------------- session -------------------------------- */

export function activeWorkspace(): { workspace: Workspace; role: Role } {
  const s = db();
  return s.workspaces.find((w) => w.workspace.id === s.activeWorkspaceId) ?? s.workspaces[0]!;
}

export const currentRole = (): Role => activeWorkspace().role;

export function currentActor(): Actor {
  const { user } = db();
  return { type: "user", id: user.id, name: user.name };
}

const RANK: Record<Role, number> = { viewer: 0, editor: 1, admin: 2 };
export const roleReaches = (role: Role, needed: Role): boolean => RANK[role] >= RANK[needed];

/** Why this person's role forbids something, said before the tap instead of after it. */
export function roleBlock(needed: Role, what: string): string | undefined {
  const { workspace, role } = activeWorkspace();
  if (roleReaches(role, needed)) return undefined;
  return `${what} needs the ${needed} role, and you are ${role === "editor" ? "an editor" : `a ${role}`} in ${workspace.name}.`;
}

/** Refuses with a 403 that names its fix, and records the refusal. */
export function requireRole(needed: Role, what: string, actionId: string, scope: { projectId?: string; environmentId?: string } = {}): void {
  const blocked = roleBlock(needed, what);
  if (!blocked) return;
  audit({ actionId, summary: blocked, result: "denied", error: blocked, ...scope });
  throw new ZenithError(blocked, 403, `Ask a workspace admin for the ${needed} role, or switch to a workspace where you have it.`);
}

/* ---------------------------------- audit --------------------------------- */

export function audit(event: {
  actionId: string;
  summary: string;
  result?: AuditEvent["result"];
  actor?: Actor;
  projectId?: string;
  environmentId?: string;
  input?: unknown;
  error?: string;
}): void {
  const s = db();
  s.audit.push({
    ts: nowIso(),
    id: nextId("aud"),
    workspaceId: s.workspaces[0]!.workspace.id,
    projectId: event.projectId,
    environmentId: event.environmentId,
    actor: event.actor ?? currentActor(),
    actionId: event.actionId,
    input: event.input ?? {},
    result: event.result ?? "ok",
    summary: event.summary,
    error: event.error,
  });
}

/* --------------------------------- lookups -------------------------------- */

export function projectOf(projectId: string): Project {
  const found = db().projects.find((p) => p.id === projectId);
  if (!found) throw new ZenithError(`Project "${projectId}" was not found.`, 404, "Go back to Projects and open one from the list — this one may have been removed.");
  return found;
}

export function environmentOf(environmentId: string): Environment {
  const found = db().environments.find((e) => e.id === environmentId);
  if (!found) throw new ZenithError(`Environment "${environmentId}" was not found.`, 404, "Open the project and pick one of its environments.");
  return found;
}

export function revisionOf(revisionId: string): Revision {
  const found = db().revisions.find((r) => r.id === revisionId);
  if (!found) throw new ZenithError(`Revision "${revisionId}" was not found.`, 404, "Open the project's revision history — it lists every revision that exists.");
  return found;
}

export function deploymentOf(deploymentId: string): Deployment {
  const found = db().deployments.find((d) => d.id === deploymentId);
  if (!found) throw new ZenithError(`Deployment "${deploymentId}" was not found.`, 404, "Open the environment's deploy history and pick one from the list.");
  return found;
}

export function connectionOf(connectionId: string): CloudConnection {
  const found = db().connections.find((c) => c.id === connectionId);
  if (!found) throw new ZenithError(`Connection "${connectionId}" was not found.`, 404, "Open Connections and pick one from the list.");
  return found;
}

export function runOf(runId: string): NavigatorRun {
  const found = db().runs.find((r) => r.id === runId);
  if (!found) throw new ZenithError(`Navigator run "${runId}" was not found.`, 404, "Start a new run from the Navigator tab.");
  return found;
}

/** The manifest an environment runs now, if it runs anything. */
export function deployedManifest(env: Environment): Manifest | undefined {
  if (!env.deployedRevisionId) return undefined;
  return db().revisions.find((r) => r.id === env.deployedRevisionId)?.manifest;
}

export const revisionsOf = (projectId: string): Revision[] =>
  db()
    .revisions.filter((r) => r.projectId === projectId)
    .sort((a, b) => b.number - a.number);

export const TERMINAL: Deployment["status"][] = ["succeeded", "failed", "rolled_back", "cancelled"];
export const isTerminal = (status: Deployment["status"]): boolean => TERMINAL.includes(status);

/** Newest first. */
export const deploymentsOf = (environmentId: string): Deployment[] =>
  db()
    .deployments.filter((d) => d.environmentId === environmentId)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
