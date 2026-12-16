/**
 * Audit stubs — slice S2 (44 Audit log, 42 "Audit log" link, 01).
 *
 * Audit events are real and the store already filters by `workspaceId`; only a
 * workspace-scoped HTTP read, free-text search, billing events merged in, and a
 * before/after view of one event are missing. Titles, categories and result
 * words ("Updated", "Accepted", "Paid") are a pure selector over `actionId`
 * (`src/lib/view`), not a stub.
 */
import type { AuditEvent } from "@/lib/domain/types";
import { readStub } from "./define";
import { EXAMPLE_NOW, exampleId, minutesAgo } from "./example";

export interface AuditQuery {
  workspaceId: string;
  cursor?: string;
  limit?: number;
  projectId?: string;
  environmentId?: string;
  actorType?: AuditEvent["actor"]["type"];
  /** "deploy." etc. */
  actionPrefix?: string;
  result?: AuditEvent["result"];
  from?: string;
  to?: string;
  /** free text over summary, actor and object */
  q?: string;
}

export interface AuditPage {
  events: AuditEvent[];
  nextCursor?: string;
  total: number;
  totalIsExact: boolean;
}

export interface AuditChangeSide {
  /** "1 instance", "3 instances" */
  summary: string;
  monthlyUsd?: number;
}

export interface AuditEventDetail {
  event: AuditEvent;
  /** present for events that changed something priceable (deploys, scaling) */
  change?: { before: AuditChangeSide; after: AuditChangeSide };
  links: { deploymentId?: string; projectId?: string; environmentId?: string };
}

interface ProjectHint {
  id: string;
  name: string;
  environments?: { id: string; name: string }[];
}

/** The design's rows (44), oldest last. `minutes` is how long before `now`. */
const ROWS: {
  minutes: number;
  actionId: string;
  summary: string;
  actor: string;
  result: AuditEvent["result"];
  project?: 0 | 1;
  env?: "Production" | "Staging" | "Preview";
}[] = [
  { minutes: 16, actionId: "deploy.apply", summary: "Deployment finished · Revision 2 / api", actor: "Arnav B.", result: "ok", project: 0, env: "Production" },
  { minutes: 16, actionId: "workspace.updateRole", summary: "Access updated · Maya Rao", actor: "Arnav B.", result: "ok", project: 0 },
  { minutes: 25, actionId: "system.setSecret", summary: "Secret updated · api / DATABASE_URL", actor: "Leah Chen", result: "ok", project: 0, env: "Production" },
  { minutes: 41, actionId: "system.updateService", summary: "Service updated · api / LOG_LEVEL", actor: "Maya Rao", result: "ok", project: 0, env: "Staging" },
  { minutes: 935, actionId: "deploy.apply", summary: "Deployment stopped · api / Health check timed out", actor: "Leah Chen", result: "error", project: 1, env: "Production" },
  { minutes: 1032, actionId: "ops.restartService", summary: "Service restarted · api / Restart", actor: "Leah Chen", result: "ok", project: 1, env: "Production" },
  { minutes: 1194, actionId: "workspace.acceptInvite", summary: "Invitation accepted · Workspace invitation", actor: "Sam Lee", result: "ok", project: 1 },
  { minutes: 1346, actionId: "env.delete", summary: "Preview removed · Pull request #47", actor: "Leah Chen", result: "ok", project: 0, env: "Preview" },
  { minutes: 20517, actionId: "billing.payment", summary: "Payment received · November 2026", actor: "Arnav B.", result: "ok" },
];

function exampleEvents(workspaceId: string, projects: ProjectHint[], now: string): AuditEvent[] {
  return ROWS.map((row, i) => {
    const project = row.project === undefined ? undefined : projects[row.project] ?? projects[0];
    const env = row.env ? project?.environments?.find((e) => e.name === row.env) : undefined;
    return {
      ts: minutesAgo(now, row.minutes),
      id: exampleId("audit", workspaceId, i),
      workspaceId,
      ...(project ? { projectId: project.id } : {}),
      ...(env ? { environmentId: env.id } : {}),
      actor: { type: "user", id: exampleId("user", row.actor), name: row.actor },
      actionId: row.actionId,
      input: {},
      result: row.result,
      summary: row.summary,
      ...(row.result === "error" ? { error: "The health check timed out." } : {}),
    };
  });
}

const list = readStub(
  {
    id: "audit.list",
    kind: "read",
    summary:
      "Derivable today: GET /api/workspace/audit — a clone of the project audit route scoped by workspaceId (the store filter already supports it), with the same cursor, project, environment, actor, action-prefix, result and date filters, plus free-text `q` over summary/actor/object, and managed-mode billing account events (`payment_received`) merged in. Viewer-readable.",
    screens: ["44", "01", "42"],
    replaceWith: "readAuditPageAsync({ workspaceId }) (src/lib/db/store.ts); clone src/app/api/projects/[id]/audit/route.ts",
    label: "Example activity — not this workspace's log",
  },
  (query: AuditQuery, hints: { projects?: ProjectHint[]; now?: string } = {}): AuditPage => {
    const all = exampleEvents(query.workspaceId, hints.projects ?? [], hints.now ?? EXAMPLE_NOW);
    const q = query.q?.toLowerCase();
    const events = all.filter(
      (e) =>
        (!query.projectId || e.projectId === query.projectId) &&
        (!query.environmentId || e.environmentId === query.environmentId) &&
        (!query.actorType || e.actor.type === query.actorType) &&
        (!query.actionPrefix || e.actionId.startsWith(query.actionPrefix)) &&
        (!query.result || e.result === query.result) &&
        (!query.from || e.ts >= query.from) &&
        (!query.to || e.ts <= query.to) &&
        (!q || `${e.summary} ${e.actor.name}`.toLowerCase().includes(q))
    );
    const limit = query.limit ?? 50;
    return { events: events.slice(0, limit), total: events.length, totalIsExact: true };
  }
);

const get = readStub(
  {
    id: "audit.get",
    kind: "read",
    summary:
      "One audit event with what it changed: for deploy and scaling events, the before/after summary and estimated monthly cost (Deployment.previousRevisionId vs revisionId, priced with the environment pricer), and links to the deployment, project and environment it touched. The deployment id is not on AuditEvent today (deploy actions return it in their result).",
    screens: ["44"],
    replaceWith: "audit store + Deployment.previousRevisionId + estimateForEnvironment (src/lib/cost/environment.ts)",
    label: "Example event — not this workspace's log",
  },
  (workspaceId: string, eventId: string, hints: { projects?: ProjectHint[]; now?: string } = {}): AuditEventDetail => {
    const events = exampleEvents(workspaceId, hints.projects ?? [], hints.now ?? EXAMPLE_NOW);
    const event = { ...(events.find((e) => e.id === eventId) ?? events[0]!), id: eventId };
    const deploy = event.actionId.startsWith("deploy.");
    return {
      event,
      ...(deploy
        ? { change: { before: { summary: "1 instance", monthlyUsd: 49 }, after: { summary: "3 instances", monthlyUsd: 65 } } }
        : {}),
      links: {
        ...(deploy ? { deploymentId: exampleId("deployment", eventId) } : {}),
        ...(event.projectId ? { projectId: event.projectId } : {}),
        ...(event.environmentId ? { environmentId: event.environmentId } : {}),
      },
    };
  }
);

export const audit = { list, get } as const;
