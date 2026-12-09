import type { StatusTone } from "@/components/ui";
import { titleCase } from "@/lib/format";
import type { ActionCatalogEntry, AlertRule, CloudConnection, Project, PublicAlertChannel, Role } from "@/lib/types";

const IMPORT_SOURCE = { compose: "Docker Compose", dockerfile: "a Dockerfile", git: "a Git repository", terraform: "Terraform" } as const;

export function originLabel(origin: Project["origin"]): string {
  if (origin.type === "blueprint") return `Blueprint · ${titleCase(origin.blueprint)}`;
  if (origin.type === "import") return `Imported from ${IMPORT_SOURCE[origin.source]}`;
  return "Started blank";
}

export const dateLabel = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** "Budget ≥ 80%" — what the rule watches, in the words on its switch. */
export function ruleLabel(rule: Pick<AlertRule, "kind" | "threshold">): string {
  switch (rule.kind) {
    case "health_degraded":
      return "Health degraded";
    case "deploy_failed":
      return "Deploy failed";
    case "budget_exceeded":
      return rule.threshold === undefined ? "Budget exceeded" : `Budget ≥ ${rule.threshold}%`;
    case "replicas_below":
      return rule.threshold === undefined ? "Replicas below target" : `Replicas below ${rule.threshold}`;
  }
}

/** Where a firing rule is delivered. A rule with no channels of its own uses every enabled one. */
export function ruleDelivery(rule: AlertRule, channels: PublicAlertChannel[]): string {
  const enabled = channels.filter((channel) => channel.enabled);
  if (enabled.length === 0) return "Shown in the app only. No delivery channel is on.";
  if (rule.channelIds === undefined) return enabled.length === 1 ? `Sent to ${enabled[0].name}.` : "Sent to every enabled channel.";
  const picked = enabled.filter((channel) => rule.channelIds?.includes(channel.id));
  return picked.length === 0 ? "Shown in the app only. Set to deliver nowhere." : `Sent to ${picked.map((channel) => channel.name).join(", ")}.`;
}

export const channelKindLabel = (kind: PublicAlertChannel["kind"]) => ({ webhook: "Webhook", slack: "Slack", email: "Email" })[kind];

/**
 * The API already redacts targets; this keeps the screen safe if a server
 * sends more than scheme + host. URLs lose path and query, addresses keep
 * one letter and the domain.
 */
export function maskTarget(channel: Pick<PublicAlertChannel, "kind" | "target">): string {
  const target = channel.target.trim();
  if (!target) return "No target on record";
  const at = target.lastIndexOf("@");
  if (channel.kind === "email" && at > 0 && !target.includes("://")) return `${target[0]}•••${target.slice(at)}`;
  const url = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]+)(.*)$/i.exec(target);
  if (url) return url[2] && url[2] !== "/" ? `${url[1]}/…` : url[1];
  return target;
}

export function connectionTone(connection: CloudConnection): StatusTone {
  if (connection.revokedAt || connection.status === "disconnected") return "err";
  if (connection.status === "degraded") return "warn";
  return connection.status === "healthy" ? "ok" : "info";
}

export const connectionStatus = (connection: CloudConnection) => (connection.revokedAt ? "Revoked" : titleCase(connection.status));

const RANK: Record<Role, number> = { viewer: 0, editor: 1, admin: 2 };

/**
 * Why this member cannot change alert rules, or undefined when they can.
 * The required role comes from the server's action catalog when it lists the
 * action; editor is the fallback. The server enforces it either way.
 */
export function alertRuleGate(role: Role | null | undefined, catalog: ActionCatalogEntry[] | undefined): string | undefined {
  if (role === undefined) return "Loading your role in this workspace.";
  if (role === null) return "Sign in to change alert rules.";
  const needed = catalog?.find((entry) => entry.id === "alerts.updateRule")?.requiredRole ?? "editor";
  if (RANK[role] >= RANK[needed]) return undefined;
  return `Changing an alert rule needs the ${needed} role. You are ${role === "editor" ? "an editor" : `a ${role}`} in this workspace; an admin can raise your role on the web.`;
}
