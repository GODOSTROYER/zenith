/**
 * What one audit event looks like on the Audit log (44): the design's title
 * ("Deployment started", "Access updated"), its category and icon, the
 * sub-line naming the object ("Revision 2 / api"), the person, and the result
 * word ("Succeeded", "Updated", "Removed", "Denied").
 *
 * Pure: no React, no fetching. Everything is derived from what the event
 * really recorded — `actionId`, `result`, the redacted `input`, `summary` and
 * `error` — plus optional lookups the caller can answer from the workspace
 * (service and member names). Nothing is invented: an object the event did not
 * record is not shown, and an action this map does not know falls back to the
 * catalog title or a humanised id rather than a made-up phrase.
 *
 * Deliberate wording: an action that *starts* a deployment is "Deployment
 * started", not the design's "Deployment finished" — the audit row records
 * the request, not the rollout's end (that lives on the deployment itself).
 */
import type { AuditEvent } from "@/lib/domain/types";

/** Category keys line up with the action-id prefix, so a category is also a server filter (`?action=<prefix>`). */
export type AuditCategory =
  | "deploys"
  | "access"
  | "services"
  | "environments"
  | "connections"
  | "operations"
  | "security"
  | "project"
  | "alerts"
  | "apps"
  | "workspace"
  | "other";

/** Which glyph a row shows; the component maps keys to icons. */
export type AuditIconKey = "deploy" | "access" | "activity" | "connection" | "security" | "alert" | "project";

export type AuditResultTone = "ok" | "neutral" | "err";

export interface AuditCategoryInfo {
  key: Exclude<AuditCategory, "other">;
  label: string;
  /** the `?action=` prefix that selects this category */
  prefix: string;
}

/** The filterable categories, in the order the Filters popover lists them. */
export const AUDIT_CATEGORIES: readonly AuditCategoryInfo[] = [
  { key: "deploys", label: "Deploys", prefix: "deploy." },
  { key: "access", label: "Access", prefix: "workspace." },
  { key: "services", label: "Services", prefix: "system." },
  { key: "environments", label: "Environments", prefix: "env." },
  { key: "connections", label: "Cloud accounts", prefix: "connection." },
  { key: "operations", label: "Operations", prefix: "ops." },
  { key: "security", label: "Security", prefix: "security." },
  { key: "project", label: "Projects", prefix: "project." },
  { key: "alerts", label: "Alerts", prefix: "alerts." },
  { key: "apps", label: "Hosted apps", prefix: "app." },
];

const CATEGORY_LABEL: Record<AuditCategory, string> = {
  ...(Object.fromEntries(AUDIT_CATEGORIES.map((c) => [c.key, c.label])) as Record<AuditCategoryInfo["key"], string>),
  workspace: "Workspace",
  other: "Other",
};

const PREFIX_CATEGORY: Record<string, AuditCategory> = {
  ...Object.fromEntries(AUDIT_CATEGORIES.map((c) => [c.prefix.slice(0, -1), c.key])),
  placement: "services",
};

const CATEGORY_ICON: Record<AuditCategory, AuditIconKey> = {
  deploys: "deploy",
  access: "access",
  services: "activity",
  environments: "activity",
  connections: "connection",
  operations: "activity",
  security: "security",
  project: "project",
  alerts: "alert",
  apps: "deploy",
  workspace: "access",
  other: "activity",
};

/** How the "ok" result reads for an action: the design's action-specific words. */
type OkWord = "Succeeded" | "Updated" | "Removed" | "Accepted";

interface Known {
  title: string;
  ok?: OkWord;
  /** overrides the prefix category */
  category?: AuditCategory;
}

/** Past-tense titles for every action Zenith audits today. */
const KNOWN: Record<string, Known> = {
  "deploy.plan": { title: "Deployment planned" },
  "deploy.apply": { title: "Deployment started" },
  "deploy.approve": { title: "Deployment approved" },
  "deploy.cancel": { title: "Deployment stopped" },
  "deploy.rollback": { title: "Rollback started" },
  "deploy.promote": { title: "Revision promoted" },

  "workspace.change-role": { title: "Access updated", ok: "Updated", category: "access" },
  "workspace.remove-member": { title: "Member removed", ok: "Removed", category: "access" },
  "workspace.removeMember": { title: "Member removed", ok: "Removed", category: "access" },
  "workspace.leave": { title: "Member left", ok: "Removed", category: "access" },
  "workspace.transfer": { title: "Ownership transferred", ok: "Updated", category: "access" },
  "workspace.invite": { title: "Invitation created", category: "access" },
  "workspace.revoke": { title: "Invitation revoked", ok: "Removed", category: "access" },
  "workspace.resend": { title: "Invitation renewed", ok: "Updated", category: "access" },
  "workspace.accept": { title: "Invitation accepted", ok: "Accepted", category: "access" },
  "workspace.rename": { title: "Workspace renamed", ok: "Updated", category: "workspace" },
  "workspace.setAutonomy": { title: "Gimbal autonomy updated", ok: "Updated", category: "workspace" },

  "system.setSecret": { title: "Secret updated", ok: "Updated" },
  "system.rotateSecret": { title: "Secret rotated", ok: "Updated" },
  "system.removeSecret": { title: "Secret removed", ok: "Removed" },
  "system.setEnvVar": { title: "Variable updated", ok: "Updated" },
  "system.addService": { title: "Service added" },
  "system.updateService": { title: "Service updated", ok: "Updated" },
  "system.removeService": { title: "Service removed", ok: "Removed" },
  "system.addResource": { title: "Resource added" },
  "system.updateResource": { title: "Resource updated", ok: "Updated" },
  "system.removeResource": { title: "Resource removed", ok: "Removed" },
  "system.addRoute": { title: "Route added" },
  "system.updateRoute": { title: "Route updated", ok: "Updated" },
  "system.removeRoute": { title: "Route removed", ok: "Removed" },
  "system.bind": { title: "Connection added" },
  "system.unbind": { title: "Connection removed", ok: "Removed" },
  "placement.apply": { title: "Placement applied", ok: "Updated" },

  "env.create": { title: "Environment created" },
  "env.clone": { title: "Environment cloned" },
  "env.update": { title: "Environment renamed", ok: "Updated" },
  "env.updatePolicies": { title: "Environment rules updated", ok: "Updated" },
  "env.setBudget": { title: "Budget updated", ok: "Updated" },
  "env.setConnection": { title: "Environment moved", ok: "Updated" },
  "env.setTarget": { title: "Hosting updated", ok: "Updated" },
  "env.setManagementMode": { title: "Management mode updated", ok: "Updated" },
  "env.delete": { title: "Environment removed", ok: "Removed" },
  "env.teardown": { title: "Infrastructure torn down", ok: "Removed" },

  "connection.create": { title: "Cloud account connected" },
  "connection.createAws": { title: "AWS account connected" },
  "connection.createKubernetes": { title: "Kubernetes cluster connected" },
  "connection.check": { title: "Cloud account checked" },
  "connection.verify": { title: "Cloud account verified" },
  "connection.verifyAws": { title: "AWS account verified" },
  "connection.verifyKubernetes": { title: "Kubernetes cluster verified" },
  "connection.disconnect": { title: "Cloud account disconnected", ok: "Removed" },
  "connection.revoke": { title: "Cloud account revoked", ok: "Removed" },
  "connection.rotate": { title: "Access rotation staged", ok: "Updated" },
  "connection.promoteRotation": { title: "Access rotated", ok: "Updated" },
  "connection.abortRotation": { title: "Access rotation discarded", ok: "Removed" },

  "ops.restartService": { title: "Service restarted" },
  "ops.scaleService": { title: "Service scaled", ok: "Updated" },
  "ops.investigate": { title: "Failure investigated" },

  "security.resolveFinding": { title: "Finding resolved", ok: "Updated" },
  "security.dismissFinding": { title: "Finding dismissed", ok: "Updated" },
  "security.reopenFinding": { title: "Finding reopened", ok: "Updated" },

  "project.create": { title: "Project created" },
  "project.delete": { title: "Project deleted", ok: "Removed" },
  "project.updateManifest": { title: "Manifest updated", ok: "Updated" },
  "project.applyBlueprint": { title: "Blueprint applied", ok: "Updated" },
  "project.applyAnalysis": { title: "Source analysis applied", ok: "Updated" },
  "project.importCompose": { title: "Compose file imported" },
  "project.importResources": { title: "Resources imported" },

  "alerts.createRule": { title: "Alert rule created" },
  "alerts.updateRule": { title: "Alert rule updated", ok: "Updated" },
  "alerts.deleteRule": { title: "Alert rule removed", ok: "Removed" },
  "alerts.acknowledge": { title: "Alert acknowledged", ok: "Updated" },
  "alerts.createChannel": { title: "Alert channel added" },
  "alerts.updateChannel": { title: "Alert channel updated", ok: "Updated" },
  "alerts.deleteChannel": { title: "Alert channel removed", ok: "Removed" },
  "alerts.testChannel": { title: "Test alert sent" },

  "app.create": { title: "Hosted app created" },
  "app.publish": { title: "Hosted app published" },
  "app.rollback": { title: "Hosted app rolled back" },
  "app.suspend": { title: "Hosted app suspended", ok: "Updated" },
  "app.resume": { title: "Hosted app resumed", ok: "Updated" },
};

export interface AuditDescribeContext {
  /** service id → name, from the project's manifest */
  serviceName?: (projectId: string | undefined, serviceId: string) => string | undefined;
  /** workspace member id → display name */
  memberName?: (memberId: string) => string | undefined;
  /** the action catalog's title, for actions this map does not know */
  actionTitle?: (actionId: string) => string | undefined;
}

export interface AuditDescription {
  title: string;
  category: AuditCategory;
  categoryLabel: string;
  icon: AuditIconKey;
  /** the sub-line: "Revision 2 / api", "api / DATABASE_URL"; never empty */
  subject: string;
  resultLabel: string;
  resultTone: AuditResultTone;
  /** who did it: the person's name, "Gimbal" or "System" */
  person: string;
}

function field(input: unknown, key: string): string | undefined {
  if (!input || typeof input !== "object") return undefined;
  const v = (input as Record<string, unknown>)[key];
  if (typeof v === "string" && v.trim()) return v.trim();
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return undefined;
}

/** "addService" → "Add service"; the last resort for an action nobody mapped. */
export function humaniseActionId(actionId: string): string {
  const verb = actionId.includes(".") ? actionId.slice(actionId.indexOf(".") + 1) : actionId;
  const words = verb
    .replace(/[-_]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .trim();
  return words ? words[0]!.toUpperCase() + words.slice(1) : actionId;
}

export function auditCategory(actionId: string): AuditCategory {
  const known = KNOWN[actionId]?.category;
  if (known) return known;
  const prefix = actionId.split(".")[0] ?? "";
  return PREFIX_CATEGORY[prefix] ?? "other";
}

export function auditCategoryLabel(category: AuditCategory): string {
  return CATEGORY_LABEL[category];
}

/** Who acted, as the design names them: a person's name, "Gimbal" for the navigator, "System". */
export function auditPerson(actor: AuditEvent["actor"]): string {
  if (actor.type === "navigator") return "Gimbal";
  if (actor.type === "system") return "System";
  return actor.name?.trim() || "Someone";
}

function firstSentence(text: string, max = 60): string {
  const line = text.split(/\n/)[0]!.trim();
  const sentence = line.split(/(?<=[.!?])\s/)[0]!.replace(/[.!]+$/, "");
  return sentence.length > max ? `${sentence.slice(0, max - 1).trimEnd()}…` : sentence;
}

/** "Deploying revision 3 to production (…)" → 3. Only a number the summary actually states. */
function revisionNumber(event: AuditEvent): string | undefined {
  const fromInput = field(event.input, "revisionNumber");
  if (fromInput) return fromInput;
  return /\brevision (\d+)\b/i.exec(event.summary ?? "")?.[1];
}

function subjectParts(event: AuditEvent, ctx: AuditDescribeContext): string[] {
  const { input, actionId } = event;
  const parts: string[] = [];
  if (actionId.startsWith("deploy.")) {
    const n = revisionNumber(event);
    if (n) parts.push(`Revision ${n}`);
  }
  if (actionId.startsWith("workspace.")) {
    if (["workspace.invite", "workspace.accept", "workspace.revoke", "workspace.resend"].includes(actionId))
      parts.push("Workspace invitation");
    const memberId = field(input, "memberId");
    const member = memberId ? ctx.memberName?.(memberId) : undefined;
    if (member) parts.push(member);
    return parts;
  }
  const serviceId = field(input, "serviceId") ?? field(input, "nodeId");
  if (serviceId) parts.push(ctx.serviceName?.(event.projectId, serviceId) ?? serviceId);
  const key = field(input, "key");
  if (key) parts.push(key);
  else if (!serviceId) {
    const name = field(input, "name");
    if (name) parts.push(name);
  }
  if (actionId === "ops.scaleService") {
    const replicas = field(input, "replicas");
    if (replicas) parts.push(`${replicas} instance${replicas === "1" ? "" : "s"}`);
  }
  if (actionId === "ops.restartService" && parts.length === 1) parts.push("Restart");
  return parts;
}

/** The design's words for one event. */
export function describeAuditEvent(event: AuditEvent, ctx: AuditDescribeContext = {}): AuditDescription {
  const known = KNOWN[event.actionId];
  const category = auditCategory(event.actionId);
  let title = known?.title ?? ctx.actionTitle?.(event.actionId) ?? humaniseActionId(event.actionId);
  if (event.actionId === "deploy.apply" && event.result === "ok" && /waiting for approval/i.test(event.summary ?? ""))
    title = "Approval requested";
  if (event.actionId === "deploy.apply" && event.result === "error") title = "Deployment failed";
  const removesVariable =
    event.actionId === "system.setEnvVar" && !!event.input && typeof event.input === "object" && (event.input as { value?: unknown }).value === null;
  if (removesVariable) title = "Variable removed";

  const parts = subjectParts(event, ctx);
  if (event.result !== "ok" && event.error && parts.length < 2) parts.push(firstSentence(event.error));
  const subject = parts.length ? parts.join(" / ") : firstSentence(event.summary || humaniseActionId(event.actionId), 80);

  const resultLabel =
    event.result === "denied" ? "Denied" : event.result === "error" ? "Failed" : removesVariable ? "Removed" : (known?.ok ?? "Succeeded");
  const resultTone: AuditResultTone =
    event.result === "ok" ? (resultLabel === "Succeeded" ? "ok" : "neutral") : "err";

  return {
    title,
    category,
    categoryLabel: CATEGORY_LABEL[category],
    icon: CATEGORY_ICON[category],
    subject,
    resultLabel,
    resultTone,
    person: auditPerson(event.actor),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Display-only id, 8 characters of the real event id — never a fabricated
 * sequence. A uuid shows its first 8; Zenith's own time-ordered ids
 * ("mxq4vdmgw0cxhm") start with the timestamp, so neighbours share a prefix
 * and the last 8 (the random part) are what tell them apart.
 */
export function auditShortId(event: Pick<AuditEvent, "id">): string {
  if (UUID.test(event.id)) return event.id.slice(0, 8);
  return event.id.length <= 8 ? event.id : event.id.slice(-8);
}

/** The deployment an event names in its recorded input, if any — the only honest source for "View deployment". */
export function auditDeploymentId(event: AuditEvent): string | undefined {
  return field(event.input, "deploymentId");
}

const pad = (n: number) => String(n).padStart(2, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * "Today 09:41", "Yesterday 18:22", "1 Dec 08:00" — in UTC, because the page
 * says so ("Workspace activity · UTC"). `day` and `time` are separate so the
 * row can space them as drawn.
 */
export function auditTime(ts: string, now: Date = new Date()): { day: string; time: string; label: string } {
  const at = new Date(ts);
  if (Number.isNaN(at.getTime())) return { day: "Unknown time", time: "", label: "Unknown time" };
  const dayKey = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const diffDays = Math.round((dayKey(now) - dayKey(at)) / 86_400_000);
  const time = `${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}`;
  const day =
    diffDays === 0
      ? "Today"
      : diffDays === 1
        ? "Yesterday"
        : `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]}${at.getUTCFullYear() === now.getUTCFullYear() ? "" : ` ${at.getUTCFullYear()}`}`;
  return { day, time, label: `${day} ${time}` };
}

/** "15 Dec 2026 · 09:41 UTC" — the detail page's timestamp. */
export function auditFullTime(ts: string): string {
  const at = new Date(ts);
  if (Number.isNaN(at.getTime())) return "Unknown time";
  return `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()} · ${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())} UTC`;
}

/** Free-text match used by the route's `?q=`: summary, person, actor name, action id, title. */
export function auditMatchesText(event: AuditEvent, needle: string): boolean {
  const q = needle.trim().toLowerCase();
  if (!q) return true;
  const d = describeAuditEvent(event);
  return [event.summary, event.actor?.name, d.person, event.actionId, d.title, event.error ?? ""]
    .join("\n")
    .toLowerCase()
    .includes(q);
}
