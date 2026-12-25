/**
 * The Configuration tab's logic (S6, screen 17), pure so it is tested without
 * React. Ported from the old inspector (`inspector/logic.ts`: serviceDraft,
 * serviceUpdateInput, serviceEditIssues; `inspector/resource-editor.tsx`).
 *
 *   draft      what the form holds, as strings
 *   input      only the fields that differ → `system.updateService` /
 *              `system.updateResource` (always carries the node id)
 *   issues     why Done cannot plan what is on screen, one sentence each
 *   sections   which parts of the tab a node shows
 *
 * `system.updateService` keeps the Dockerfile path and build folder when only
 * the branch changes. Another repository resets them, because they describe
 * the old one's files; `sourceResetWarning` says so before Done.
 */
import { repositoryIdentity } from "./setup-repository-rule";
import type { Resource, Service } from "@/lib/domain/types";
import { checkHealthPathDraft } from "./service-flows-health";

/* ------------------------------- service ---------------------------------- */

export type SourceMode = "git" | "image" | "blueprint";

export interface ServiceConfigDraft {
  name: string;
  kind: Service["kind"];
  port: string;
  healthPath: string;
  schedule: string;
  /** image source only */
  image: string;
  /** git source only */
  repo: string;
  ref: string;
}

export function serviceConfigDraft(s: Service): ServiceConfigDraft {
  return {
    name: s.name,
    kind: s.kind,
    port: s.port !== undefined ? String(s.port) : "",
    healthPath: s.healthPath ?? "",
    schedule: s.schedule ?? "",
    image: s.source.type === "image" ? s.source.image : "",
    repo: s.source.type === "git" ? s.source.repo : "",
    ref: s.source.type === "git" ? s.source.ref : "",
  };
}

export function sourceMode(s: Service): SourceMode {
  return s.source.type;
}

/** Kinds that listen on a port (and so have a health path). */
export const listens = (kind: Service["kind"]) => kind === "web" || kind === "worker";

/**
 * Only what differs. Repository and branch always travel together: the action
 * only rebuilds the source when `repo` is present, so a branch-only change
 * still sends the repository.
 */
export function serviceConfigInput(s: Service, d: ServiceConfigDraft): Record<string, unknown> {
  const input: Record<string, unknown> = { serviceId: s.id };
  const name = d.name.trim();
  if (name && name !== s.name) input.name = name;
  if (d.kind !== s.kind) input.kind = d.kind;

  const port = d.port.trim();
  if (port !== "" && Number(port) !== s.port) input.port = Number(port);
  // The action takes an explicit null to clear a port (a worker need not listen).
  if (port === "" && s.port !== undefined && d.kind !== "web") input.port = null;

  const health = checkHealthPathDraft(d.healthPath);
  if (health.ok && health.value !== (s.healthPath || null)) input.healthPath = health.value;
  if (d.schedule.trim() !== (s.schedule ?? "")) input.schedule = d.schedule.trim();

  if (s.source.type === "image") {
    const image = d.image.trim();
    if (image && image !== s.source.image) input.image = image;
  }
  if (s.source.type === "git") {
    const repo = d.repo.trim();
    const ref = d.ref.trim();
    if (repo && ref && (repo !== s.source.repo || ref !== s.source.ref)) {
      input.repo = repo;
      input.ref = ref;
    }
  }
  return input;
}

/** More than the id: there is something to plan. */
export const hasChanges = (input: Record<string, unknown>) => Object.keys(input).length > 1;

export interface ConfigIssue {
  field: "name" | "port" | "healthPath" | "schedule" | "image" | "repo" | "ref";
  reason: string;
}

const NAME_RE = /^[a-z][a-z0-9-]{1,30}$/;
const CRON_FIELDS = 5;

/** Why the draft cannot be planned as typed. Each blocks Done with its own sentence. */
export function serviceConfigIssues(s: Service, d: ServiceConfigDraft): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  const name = d.name.trim();
  if (!name) issues.push({ field: "name", reason: "A service always has a name. Put one back, or remove the service below." });
  else if (name !== s.name && !NAME_RE.test(name))
    issues.push({ field: "name", reason: "Use 2–31 lowercase letters, digits and dashes, starting with a letter." });

  const port = d.port.trim();
  if (port !== "") {
    const n = Number(port);
    if (!Number.isInteger(n) || n < 1 || n > 65535) issues.push({ field: "port", reason: "A port is a whole number from 1 to 65535." });
  } else if (d.kind === "web") {
    issues.push({ field: "port", reason: "A web service needs the port it listens on." });
  }

  if (d.healthPath.trim() !== (s.healthPath ?? "")) {
    const health = checkHealthPathDraft(d.healthPath);
    if (!health.ok) issues.push({ field: "healthPath", reason: health.error });
    else if (health.value && d.kind === "worker" && !port)
      issues.push({ field: "healthPath", reason: "Set a port first, or leave the custom path blank." });
  }

  if (d.kind === "cron") {
    const fields = d.schedule.trim().split(/\s+/).filter(Boolean);
    if (fields.length === 0) issues.push({ field: "schedule", reason: "A scheduled job needs a schedule, like 0 * * * * for hourly." });
    else if (fields.length !== CRON_FIELDS)
      issues.push({ field: "schedule", reason: "Use a five-part cron schedule: minute, hour, day, month, weekday." });
  }

  if (s.source.type === "image" && !d.image.trim())
    issues.push({ field: "image", reason: "A service always runs something. Give the image reference back." });
  if (s.source.type === "git") {
    if (!d.repo.trim()) issues.push({ field: "repo", reason: "Give the repository to build from, like team/atlas-api." });
    if (!d.ref.trim()) issues.push({ field: "ref", reason: "Give the branch to build from, like main." });
  }
  return issues;
}

/** The first issue for one field, for the field's own error line. */
export function issueFor(issues: readonly ConfigIssue[], field: ConfigIssue["field"]): string | undefined {
  return issues.find((i) => i.field === field)?.reason;
}

/**
 * What moving to another repository will reset, in the user's words.
 * Undefined when the repository stays the same or nothing would be lost.
 */
export function sourceResetWarning(s: Service, input: Record<string, unknown>): string | undefined {
  if (s.source.type !== "git" || typeof input.repo !== "string" || repositoryIdentity(input.repo) === repositoryIdentity(s.source.repo)) return undefined;
  const lost: string[] = [];
  if (s.source.dockerfile) lost.push(`the Dockerfile path (${s.source.dockerfile})`);
  if (s.source.contextDir) lost.push(`the build folder (${s.source.contextDir})`);
  if (!lost.length && !s.source.contextDigest) return undefined;
  if (!lost.length) return "Changing the repository clears the inspected build details. Zenith inspects the source again on the next deploy.";
  return `Changing the repository resets ${lost.join(" and ")} to the default.`;
}

export interface ServiceConfigSections {
  source: SourceMode;
  /** Automatic deploys follow a branch: git only */
  autoDeploy: boolean;
  /** Build and run: code Zenith builds (git), not a prebuilt image */
  buildAndRun: boolean;
  port: boolean;
  healthPath: boolean;
  schedule: boolean;
  /** read-only rows under Advanced (git only, when set) */
  dockerfile?: string;
  contextDir?: string;
}

/** Which parts of the tab show, for the service as the draft has it. */
export function serviceConfigSections(s: Service, kind: Service["kind"] = s.kind): ServiceConfigSections {
  const src = s.source;
  return {
    source: src.type,
    autoDeploy: src.type === "git",
    buildAndRun: src.type === "git",
    port: listens(kind),
    healthPath: listens(kind),
    schedule: kind === "cron",
    dockerfile: src.type === "git" ? src.dockerfile : undefined,
    contextDir: src.type === "git" ? src.contextDir : undefined,
  };
}

export const KIND_LABEL: Record<Service["kind"], string> = {
  web: "Web service",
  worker: "Background worker",
  cron: "Scheduled job",
  static: "Static site",
};

export const KIND_HELP: Record<Service["kind"], string> = {
  web: "Serves HTTP on its port.",
  worker: "Runs all the time in the background.",
  cron: "Runs on a schedule, then stops.",
  static: "Prebuilt files, served as they are.",
};

/* ------------------------------- resource --------------------------------- */

export interface ResourceConfigDraft {
  name: string;
  size: Resource["size"];
}

export const resourceConfigDraft = (r: Resource): ResourceConfigDraft => ({ name: r.name, size: r.size });

export function resourceConfigInput(r: Resource, d: ResourceConfigDraft): Record<string, unknown> {
  const input: Record<string, unknown> = { resourceId: r.id };
  const name = d.name.trim();
  if (name && name !== r.name) input.name = name;
  if (d.size !== r.size) input.size = d.size;
  return input;
}

export function resourceConfigIssues(r: Resource, d: ResourceConfigDraft): ConfigIssue[] {
  const name = d.name.trim();
  if (!name) return [{ field: "name", reason: "A resource always has a name. Put one back, or remove it below." }];
  if (name !== r.name && !NAME_RE.test(name))
    return [{ field: "name", reason: "Use 2–31 lowercase letters, digits and dashes, starting with a letter." }];
  return [];
}

export const RESOURCE_KIND_LABEL: Record<Resource["kind"], string> = {
  postgres: "Postgres database",
  redis: "Redis cache",
  object_store: "Object storage",
  queue: "Queue",
  email: "Email",
};

const STATEFUL: readonly Resource["kind"][] = ["postgres", "redis", "object_store", "queue"];

/** Zenith provisions it, so size and removal really apply. */
export const resourceManaged = (r: Resource) => r.ownership === "managed";

/** Ported copy: what Zenith does and doesn't do with a resource it doesn't own. */
export function resourceOwnershipNote(r: Resource): string | undefined {
  if (resourceManaged(r)) return undefined;
  const how = r.ownership === "referenced" ? "already exists in your cloud" : "lives outside Zenith";
  return `This ${RESOURCE_KIND_LABEL[r.kind].toLowerCase()} ${how}: Zenith reads it and connects to it, but never provisions, resizes or deletes it — and it is not part of the cost estimate.`;
}

/** What removing a node does, before the plan says it in full. */
export function removalNote(node: { name: string }, resource?: Resource): string {
  if (resource && resourceManaged(resource) && STATEFUL.includes(resource.kind))
    return `Deploying this removal destroys the data in ${node.name}. Rolling back restores the system definition, not the data.`;
  return `Removing ${node.name} takes it out of the working system, with its connections. Nothing changes in a running environment until you deploy.`;
}

/** Typed confirmation matches the name exactly, ignoring outer spaces. */
export const confirmMatches = (typed: string, name: string) => typed.trim() === name;
