/**
 * 35b Infrastructure plan — pure view models.
 *
 * Reads the environment's real `Changeset` (shipped in the project payload),
 * the working / deployed manifests when the screen has them, the environment
 * (`policies`, `deployedRevisionId`) and the caller's workspace role. Nothing
 * here fetches or renders. The "Deployment checks" are an estimate derived
 * from the plan — the same rules the deploy gate uses (`statefulDeletionBlock`,
 * `requiredRole: "editor"`, `approvalRequired`), restated as sentences — and
 * the screen labels them "Estimated from the plan".
 */
import type { WorkspaceRole } from "@/lib/domain/roles";
import type { ChangeItem, Changeset, Environment } from "@/lib/domain/types";
import { groupChangeItems, type ChangeGroup } from "./changes";
import type { ManifestGraph } from "./manifest-shape";
import { roleLabel } from "./roles";
import { serviceKindOf } from "./service-kind";

/* ------------------------------- URL state ------------------------------- */

import { reviewValue } from "./plan-release-redaction";

export type PlanTab = "summary" | "terraform" | "drift";
export const PLAN_TABS: readonly PlanTab[] = ["summary", "terraform", "drift"];

/** `?tab=` → a known tab; anything else is the summary. */
export function parsePlanTab(value: string | null | undefined): PlanTab {
  return (PLAN_TABS as readonly string[]).includes(value ?? "") ? (value as PlanTab) : "summary";
}

/* --------------------------------- ops ---------------------------------- */

/** The pill on a change group. `replace` is an update that changes a node's kind (destroy + create). */
export type PlanOp = "create" | "update" | "delete" | "replace";

export const PLAN_OP_LABEL: Record<PlanOp, string> = {
  create: "Create",
  update: "Update",
  delete: "Delete",
  replace: "Replace",
};

/** StatusBadge tone per op. */
export const PLAN_OP_TONE: Record<PlanOp, "ok" | "info" | "err" | "warn"> = {
  create: "ok",
  update: "info",
  delete: "err",
  replace: "warn",
};

/** An update that changes `kind` cannot be applied in place: the provider replaces the node. */
export function isReplace(item: Pick<ChangeItem, "op" | "fields">): boolean {
  return item.op === "update" && (item.fields ?? []).some((f) => f.field === "kind" && f.before !== f.after);
}

export function planOpOf(item: Pick<ChangeItem, "op" | "fields">): PlanOp {
  return isReplace(item) ? "replace" : item.op;
}

/* ------------------------------ value text ------------------------------- */

const SIZE_WORD: Record<string, string> = { nano: "Nano", small: "Small", standard: "Standard", performance: "Performance" };

/** `healthPath` → "Health path", `env` → "Environment variables". */
export function fieldLabel(field: string): string {
  if (field === "env") return "Environment variables";
  const words = field.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_.-]+/g, " ").toLowerCase().trim();
  return words ? words[0].toUpperCase() + words.slice(1) : field;
}

/** A before/after value as one short line. Unknown → "—". Never prints a secret value (env shows names only). */
export function valueText(value: unknown, field?: string): string {
  value = reviewValue(value, field);
  if (value === undefined || value === null || value === "") return "—";
  if (field === "size" && typeof value === "string") return SIZE_WORD[value] ?? value;
  if (typeof value === "boolean") return value ? "On" : "Off";
  if (typeof value === "number" || typeof value === "string") return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return "None";
    // env vars: [{ key, value | secretRef }] — names only
    const names = value.map((v) => (v && typeof v === "object" && "key" in v ? String((v as { key: unknown }).key) : null));
    if (names.every((n) => n !== null)) return names.join(", ");
    return `${value.length} item${value.length === 1 ? "" : "s"}`;
  }
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (o.type === "image" && typeof o.image === "string") return o.image;
    if (o.type === "git" && typeof o.repo === "string") return `${o.repo}${typeof o.ref === "string" ? `@${o.ref}` : ""}`;
    const keys = Object.keys(o);
    return keys.length ? `${keys.length} setting${keys.length === 1 ? "" : "s"}` : "None";
  }
  return "—";
}

type SizedNode = { size?: string; replicas?: number };

function nodeIn(m: ManifestGraph | undefined, id: string): SizedNode | undefined {
  return (m?.services.find((s) => s.id === id) as SizedNode | undefined) ?? (m?.resources.find((r) => r.id === id) as SizedNode | undefined);
}

/** "Standard · 2 replicas" for a service, "Small" for a resource; undefined when the manifest is not at hand. */
export function specText(m: ManifestGraph | undefined, id: string): string | undefined {
  const node = nodeIn(m, id);
  if (!node) return undefined;
  const size = node.size ? (SIZE_WORD[node.size] ?? node.size) : undefined;
  const isService = !!m?.services.some((s) => s.id === id);
  const replicas = isService && typeof node.replicas === "number" ? `${node.replicas} replica${node.replicas === 1 ? "" : "s"}` : undefined;
  return [size, replicas].filter(Boolean).join(" · ") || undefined;
}

/* --------------------------------- rows ---------------------------------- */

export interface PlanRow {
  key: string;
  /** the Resource column: "Object storage", "Connection", "Domain", "Shared networking" */
  resource: string;
  /** the infrastructure address under it — from the `plan.resourceAddresses` read stub, so example data */
  address?: string;
  /** a second line under the resource: the field ("Replicas"), the peers ("web → postgres"), the host */
  detail?: string;
  before: string;
  after: string;
}

export interface PlanGroup {
  key: string;
  nodeId: string;
  nodeType: ChangeItem["nodeType"];
  op: PlanOp;
  title: string;
  subtitle: string;
  costDeltaUsd: number;
  risk: ChangeItem["risk"];
  rows: PlanRow[];
  /** a service/resource the manifest page (35a) can open with `?node=` */
  manifestNodeId?: string;
}

export interface PlanManifests {
  working?: ManifestGraph;
  deployed?: ManifestGraph;
}

function rowsFor(item: ChangeItem, lead: boolean, manifests: PlanManifests, addresses: Record<string, string>): PlanRow[] {
  const m = item.op === "delete" ? (manifests.deployed ?? manifests.working) : (manifests.working ?? manifests.deployed);
  const key = `${item.nodeType}:${item.nodeId}`;

  if (item.nodeType === "binding") {
    const base = { resource: "Connection", detail: item.nodeName };
    if (item.op === "create") return [{ key, ...base, before: "Not connected", after: "Connected" }];
    if (item.op === "delete") return [{ key, ...base, before: "Connected", after: "Disconnected" }];
    return (item.fields ?? []).map((f, i) => ({
      key: `${key}:${f.field}`,
      resource: i === 0 ? "Connection" : "",
      detail: i === 0 ? `${item.nodeName} · ${fieldLabel(f.field)}` : fieldLabel(f.field),
      before: valueText(f.before, f.field),
      after: valueText(f.after, f.field),
    }));
  }
  if (item.nodeType === "route") {
    const base = { resource: "Domain", detail: item.nodeName };
    if (item.op === "create") return [{ key, ...base, before: "Not published", after: "Published" }];
    if (item.op === "delete") return [{ key, ...base, before: "Published", after: "Removed" }];
    return (item.fields ?? []).map((f, i) => ({
      key: `${key}:${f.field}`,
      resource: i === 0 ? "Domain" : "",
      detail: i === 0 ? `${item.nodeName} · ${fieldLabel(f.field)}` : fieldLabel(f.field),
      before: valueText(f.before, f.field),
      after: valueText(f.after, f.field),
    }));
  }

  const resource =
    item.nodeType === "manifest"
      ? item.nodeName
      : m && (m.services.some((s) => s.id === item.nodeId) || m.resources.some((r) => r.id === item.nodeId))
        ? serviceKindOf(m, item.nodeId).label
        : item.nodeName;
  const address = item.nodeType === "service" || item.nodeType === "resource" ? addresses[item.nodeId] : undefined;
  const head = { resource, ...(address ? { address } : {}) };

  if (item.op === "create")
    return [{ key, ...head, ...(lead ? {} : { detail: item.nodeName }), before: "Not provisioned", after: specText(manifests.working, item.nodeId) ?? "Provisioned" }];
  if (item.op === "delete")
    return [{
      key,
      ...head,
      before: specText(manifests.deployed, item.nodeId) ?? "Provisioned",
      after: item.risk === "high" ? "Removed with its data" : "Removed",
    }];
  const fields = item.fields ?? [];
  if (!fields.length) return [{ key, ...head, before: "Current settings", after: "Updated" }];
  return fields.map((f, i) => ({
    key: `${key}:${f.field}`,
    ...(i === 0 ? head : { resource: "" }),
    detail: fieldLabel(f.field),
    before: valueText(f.before, f.field),
    after: valueText(f.after, f.field),
  }));
}

/**
 * The changeset as the plan lists it: `groupChangeItems`' rows (one per thing a
 * person did), each with an op pill and Resource | Before | After rows. A
 * create's "After" names its folded connections, as the design's
 * "Connected to api".
 */
export function planGroups(
  changeset: Pick<Changeset, "items">,
  manifests: PlanManifests = {},
  addresses: Record<string, string> = {}
): PlanGroup[] {
  return groupChangeItems(changeset, manifests).map((g: ChangeGroup) => {
    const [lead, ...rest] = g.items;
    const rows = [
      ...rowsFor(lead, true, manifests, addresses),
      ...rest.flatMap((item) => rowsFor(item, false, manifests, addresses)),
    ];
    const op: PlanOp = g.items.some(isReplace) ? "replace" : g.op;
    const nodeOnManifest = g.nodeType === "service" || g.nodeType === "resource";
    return {
      key: g.key,
      nodeId: g.nodeId,
      nodeType: g.nodeType,
      op,
      title: op === "replace" ? `Replace ${lead.nodeName}` : g.title,
      subtitle: g.subtitle,
      costDeltaUsd: g.costDeltaUsd,
      risk: g.risk,
      rows,
      ...(nodeOnManifest && g.op !== "delete" ? { manifestNodeId: g.nodeId } : {}),
    };
  });
}

/** "7 changes · 6 create · 1 update" for the summary line. */
export function planTally(groups: readonly Pick<PlanGroup, "op">[]): string {
  if (!groups.length) return "No changes";
  const counts = (Object.keys(PLAN_OP_LABEL) as PlanOp[])
    .map((op) => [op, groups.filter((g) => g.op === op).length] as const)
    .filter(([, n]) => n > 0)
    .map(([op, n]) => `${n} ${PLAN_OP_LABEL[op].toLowerCase()}`);
  return [`${groups.length} change${groups.length === 1 ? "" : "s"}`, ...counts].join(" · ");
}

/** The service/resource nodes of a plan, for the `plan.resourceAddresses` stub (which names nodes it is given). */
export function planNodeRefs(
  changeset: Pick<Changeset, "items">,
  manifests: PlanManifests = {}
): { id: string; name: string; kind?: string }[] {
  const seen = new Set<string>();
  const out: { id: string; name: string; kind?: string }[] = [];
  for (const item of changeset.items) {
    if ((item.nodeType !== "service" && item.nodeType !== "resource") || seen.has(item.nodeId)) continue;
    seen.add(item.nodeId);
    const m = item.op === "delete" ? (manifests.deployed ?? manifests.working) : (manifests.working ?? manifests.deployed);
    const node = m?.services.find((s) => s.id === item.nodeId) ?? m?.resources.find((r) => r.id === item.nodeId);
    out.push({ id: item.nodeId, name: item.nodeName, ...(node ? { kind: node.kind } : {}) });
  }
  return out;
}

/* ---------------------------- deployment checks --------------------------- */

export type PlanCheckId = "downtime" | "destructive" | "permissions";
/** `ok` nothing to worry about · `attention` read this before deploying · `blocked` the deploy would be refused / you cannot deploy */
export type PlanCheckStatus = "ok" | "attention" | "blocked";

export interface PlanCheck {
  id: PlanCheckId;
  title: string;
  status: PlanCheckStatus;
  sentence: string;
}

export interface PlanCheckContext {
  /** the caller's workspace role; null when unknown (then no personal line is added) */
  role: WorkspaceRole | null;
  /** "Zenith Sandbox", "Amazon Web Services" */
  providerName: string;
  manifests?: PlanManifests;
}

const list = (names: string[]) =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
const envTitle = (name: string) => (name ? name[0].toUpperCase() + name.slice(1) : name);

function downtimeCheck(cs: Pick<Changeset, "items">, env: Pick<Environment, "name" | "deployedRevisionId">, manifests: PlanManifests): PlanCheck {
  const base = { id: "downtime" as const, title: "Downtime" };
  const items = cs.items;
  if (!items.length) return { ...base, status: "ok", sentence: "Nothing changes, so nothing restarts." };
  if (!env.deployedRevisionId)
    return {
      ...base,
      status: "ok",
      sentence: `No downtime expected. Nothing runs in ${env.name} yet, so every resource is added fresh.`,
    };

  const nodes = items.filter((i) => i.nodeType === "service" || i.nodeType === "resource");
  const replaced = nodes.filter(isReplace).map((i) => i.nodeName);
  const removed = nodes.filter((i) => i.op === "delete").map((i) => i.nodeName);
  const restarted = new Set(nodes.filter((i) => i.op === "update" && !isReplace(i) && i.nodeType === "service").map((i) => i.nodeName));
  const resourcesChanged = nodes.filter((i) => i.op === "update" && !isReplace(i) && i.nodeType === "resource").map((i) => i.nodeName);

  // A connection added to or removed from a service that already runs changes its environment variables.
  const created = new Set(items.filter((i) => i.op === "create").map((i) => i.nodeId));
  for (const b of items.filter((i) => i.nodeType === "binding")) {
    const m = b.op === "delete" ? manifests.deployed : manifests.working;
    const binding = m?.bindings.find((x) => x.id === b.nodeId);
    const svc = binding ? manifests.working?.services.find((s) => s.id === binding.from) : undefined;
    if (svc && !created.has(svc.id)) restarted.add(svc.name);
  }

  const parts: string[] = [];
  if (removed.length) parts.push(`${list(removed)} ${plural(removed.length, "stops", "stop")} when this deploy removes ${plural(removed.length, "it", "them")}.`);
  if (replaced.length) parts.push(`${list(replaced)} ${plural(replaced.length, "is", "are")} replaced, so ${plural(replaced.length, "it is", "they are")} unavailable until the new one is ready.`);
  if (restarted.size) parts.push(`${list([...restarted])} ${plural(restarted.size, "restarts", "restart")} with the new settings and may be briefly unavailable.`);
  if (resourcesChanged.length) parts.push(`${list(resourcesChanged)} ${plural(resourcesChanged.length, "is", "are")} changed in place; some changes restart ${plural(resourcesChanged.length, "it", "them")}.`);
  if (parts.length) return { ...base, status: "attention", sentence: parts.join(" ") };
  const added = items.filter((i) => i.op === "create").length;
  return {
    ...base,
    status: "ok",
    sentence: `No downtime expected. ${plural(added, "The new resource is", "New resources are")} added separately.`,
  };
}

function destructiveCheck(
  cs: Pick<Changeset, "items">,
  env: Pick<Environment, "name" | "policies">,
  manifests: PlanManifests
): PlanCheck {
  const base = { id: "destructive" as const, title: "Destructive changes" };
  // Same rule as the deploy gate (`statefulDeletionBlock`): a managed resource that holds data.
  // The diff marks it `risk: "high"`; ownership is checked when the deployed manifest is at hand.
  const stateful = cs.items.filter((i) => {
    if (i.op !== "delete" || i.nodeType !== "resource" || i.risk !== "high") return false;
    const r = manifests.deployed?.resources.find((x) => x.id === i.nodeId);
    return !r || r.ownership === "managed";
  });
  const otherDeletes = cs.items.filter(
    (i) => i.op === "delete" && (i.nodeType === "service" || i.nodeType === "resource") && !stateful.includes(i)
  );
  const replaced = cs.items.filter(isReplace);

  const parts: string[] = [];
  let status: PlanCheckStatus = "ok";
  if (stateful.length) {
    const names = list(stateful.map((i) => i.nodeName));
    if (env.policies.allowStatefulDeletion) {
      status = "attention";
      parts.push(`Removes ${names} and the data in ${plural(stateful.length, "it", "them")}. A rollback restores the definition, not the data.`);
    } else {
      status = "blocked";
      parts.push(
        `Removes ${names} and the data in ${plural(stateful.length, "it", "them")}. ${envTitle(env.name)} does not allow removing a resource that holds data, so this deploy would be refused.`
      );
    }
  }
  if (replaced.length) {
    if (status === "ok") status = "attention";
    parts.push(`Replaces ${list(replaced.map((i) => i.nodeName))}: the old one is removed and a new one is created.`);
  }
  if (otherDeletes.length) {
    if (status === "ok") status = "attention";
    parts.push(`Removes ${list(otherDeletes.map((i) => i.nodeName))}.`);
  }
  if (!parts.length) return { ...base, status: "ok", sentence: "No resources are scheduled for deletion or replacement." };
  return { ...base, status, sentence: parts.join(" ") };
}

function permissionsCheck(
  cs: Pick<Changeset, "items">,
  env: Pick<Environment, "name" | "policies">,
  ctx: PlanCheckContext
): PlanCheck {
  const base = { id: "permissions" as const, title: "Permissions" };
  // deploy.apply requires `editor`; deploy.approve requires `admin` (src/lib/actions/defs/deploy.ts).
  const n = cs.items.filter((i) => i.nodeType !== "manifest").length;
  const what = n === 1 ? "this resource" : "these resources";
  const approval = env.policies.approvalRequired ? `, an ${roleLabel("admin")}'s approval before it runs` : "";
  let sentence = `Requires ${roleLabel("editor")} access or higher to deploy to ${env.name}${approval}, and permission to change ${what} in the ${ctx.providerName} account.`;
  let status: PlanCheckStatus = "ok";
  if (ctx.role === "viewer") {
    status = "blocked";
    sentence += ` You have ${roleLabel("viewer")} access: you can review this plan, not deploy it.`;
  }
  return { ...base, status, sentence };
}

/**
 * Downtime / Destructive changes / Permissions, estimated from the plan (no
 * provider call). With no changes there is nothing to check, so this returns [].
 */
export function planChecks(
  changeset: Pick<Changeset, "items">,
  env: Pick<Environment, "name" | "deployedRevisionId" | "policies">,
  ctx: PlanCheckContext
): PlanCheck[] {
  if (!changeset.items.length) return [];
  const manifests = ctx.manifests ?? {};
  return [downtimeCheck(changeset, env, manifests), destructiveCheck(changeset, env, manifests), permissionsCheck(changeset, env, ctx)];
}

/* --------------------------- deployment target ---------------------------- */

/** The provider's own label for a region id; the raw id when the provider does not list it (never a made-up region). */
export function regionLabel(region: string, provider?: { regions: { id: string; label: string }[] }): { label: string; known: boolean } {
  const found = provider?.regions.find((r) => r.id === region);
  return found ? { label: found.label, known: true } : { label: region, known: false };
}

/** Who bills for what this plan creates. Sandbox / LocalStack (or a simulated estimate) bill nothing. */
export function billedBy(opts: { providerId: string; providerName: string; simulated: boolean }): string {
  if (opts.simulated || opts.providerId === "sandbox" || opts.providerId === "localstack") return "Not billed";
  if (opts.providerId === "zenith") return "Zenith";
  return `Your ${opts.providerName} account`;
}

/* -------------------------------- links ---------------------------------- */

/** The question "Explain with Gimbal" pre-fills on the gimbal canvas panel. */
export function gimbalPlanQuestion(envName: string, groups: readonly Pick<PlanGroup, "title">[]): string {
  if (!groups.length) return `Is there anything to deploy to ${envName}?`;
  if (groups.length === 1) return `Explain the plan to ${groups[0].title.toLowerCase()} in ${envName}.`;
  return `Explain the infrastructure plan for ${envName}: ${groups.length} changes.`;
}

/* ------------------------------- Terraform ------------------------------- */

export type ExportSource = { kind: "revision"; revisionId: string; number: number } | { kind: "working"; note: string };

export interface TerraformPlanView {
  /** render the real export */
  showExport: boolean;
  /** render the `plan.terraformPreview` stub (with ExampleDataChip) */
  showPreview: boolean;
  /** one honest line about what the real export describes */
  exportNote?: string;
  /** why the example preview is shown */
  previewNote?: string;
}

/**
 * The export route exports the deployed revision when one exists, else the
 * working copy. Which files to show, and what to say about them.
 */
export function terraformPlanView(input: {
  envName: string;
  pendingChanges: number;
  source: ExportSource | undefined;
  failed: boolean;
}): TerraformPlanView {
  if (input.failed)
    return {
      showExport: false,
      showPreview: true,
      previewNote: "The export for this environment could not be generated, so this is example Terraform for your draft.",
    };
  if (!input.source) return { showExport: false, showPreview: false };
  if (input.source.kind === "working")
    return {
      showExport: true,
      showPreview: false,
      exportNote: `${envTitle(input.envName)} has never been deployed, so these files describe your draft.`,
    };
  const rev = `revision ${input.source.number}`;
  if (input.pendingChanges > 0)
    return {
      showExport: true,
      showPreview: true,
      exportNote: `These files describe ${rev}, which is live in ${input.envName} — not your draft.`,
      previewNote: `Your draft differs from ${rev}. Zenith can't export a draft once an environment is deployed, so this is example Terraform for it.`,
    };
  return {
    showExport: true,
    showPreview: false,
    exportNote: `These files describe ${rev}, which is live in ${input.envName}. Your draft matches it.`,
  };
}

/* --------------------------------- drift --------------------------------- */

/** "2 differences from revision 3" / "No differences from revision 3". */
export function driftSummaryLine(drift: { items: unknown[]; revision: { number: number } }): string {
  const n = drift.items.length;
  return `${n === 0 ? "No" : n} difference${n === 1 ? "" : "s"} from revision ${drift.revision.number}`;
}
