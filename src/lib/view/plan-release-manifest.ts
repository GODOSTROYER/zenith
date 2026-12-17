/**
 * 35a Application manifest — the working manifest as the design shows it.
 *
 * Pure (no React, no `node:`): real payload → rows. Reads only fields the
 * manifest has:
 *   - `Service.{name, kind, source, size, replicas, port, healthPath, schedule, env, ownership}`
 *   - `Resource.{name, kind, size, config, ownership, externalRef}`
 *   - `Route.{host, pathPrefix, tls, managedDns}`
 *   - `Binding.{from, to, capability}` for dependencies and public/private network
 *   - `Changeset.items[]` (`op`, `fields[{before, after}]`) for the planned change
 *
 * Rows without data are left out — the manifest has no framework, scaling mode
 * or network policy field, so none is invented ("Next.js", "On demand"…).
 * Secret-backed variables are shown by NAME only (`vault:<KEY>` → `KEY`); the
 * manifest never holds a secret value, and this file never reads one.
 */
import { dump } from "js-yaml";
import { reviewScalar, reviewValue } from "./plan-release-redaction";
import type { AnyManifest, ChangeItem, ChangeOp, Changeset, Environment, CloudConnection, Resource, Route, Service } from "@/lib/domain/types";
import { groupChangeItems } from "./changes";
import type { ManifestGraph } from "./manifest-shape";
import type { ServiceMarkKind } from "./mark-kinds";
import { serviceKind } from "./service-kind";

/* ------------------------------- URL state ------------------------------- */

export type ManifestView = "visual" | "yaml";

/** `?view=yaml` → YAML; anything else is the visual view (the default). */
export function parseManifestView(value: string | null | undefined): ManifestView {
  return value === "yaml" ? "yaml" : "visual";
}

/* --------------------------------- nodes --------------------------------- */

export type ManifestNodeType = "service" | "resource" | "route";

export interface ManifestNodeRef {
  id: string;
  name: string;
  type: ManifestNodeType;
  /** role label: "Website", "Database", "Public address" */
  kindLabel: string;
  mark: ServiceMarkKind;
}

/** Services, then resources, then routes — the order the picker lists them. */
export function manifestNodes(m: ManifestGraph): ManifestNodeRef[] {
  return [
    ...m.services.map((s) => ({ id: s.id, name: s.name, type: "service" as const, ...kindOf(s, m) })),
    ...m.resources.map((r) => ({ id: r.id, name: r.name, type: "resource" as const, ...kindOf(r, m) })),
    ...m.routes.map((r) => ({ id: r.id, name: r.host, type: "route" as const, kindLabel: "Public address", mark: "web" as const })),
  ];
}

function kindOf(node: Service | Resource, m: ManifestGraph) {
  const k = serviceKind(node, m);
  return { kindLabel: k.label, mark: k.mark };
}

/** The node a pending change item is about: itself, or a binding's target endpoint. */
function changedNodeId(item: ChangeItem, m: ManifestGraph): string | undefined {
  if (item.nodeType === "binding") return m.bindings.find((b) => b.id === item.nodeId)?.to;
  if (item.nodeType === "manifest") return undefined;
  return item.nodeId;
}

/**
 * `?node=` when it names a node of this manifest; otherwise the first node
 * with a pending change; otherwise the first node. `undefined` only when the
 * manifest is empty.
 */
export function selectManifestNode(
  m: ManifestGraph,
  changeset: Pick<Changeset, "items"> | undefined,
  requested?: string | null
): { nodeId: string | undefined; requestedMissing: boolean } {
  const nodes = manifestNodes(m);
  const ids = new Set(nodes.map((n) => n.id));
  if (requested && ids.has(requested)) return { nodeId: requested, requestedMissing: false };
  const changed = new Set((changeset?.items ?? []).map((i) => changedNodeId(i, m)).filter((id): id is string => !!id && ids.has(id)));
  const first = nodes.find((n) => changed.has(n.id)) ?? nodes[0];
  return { nodeId: first?.id, requestedMissing: Boolean(requested) };
}

/* ------------------------------ describeNode ----------------------------- */

export interface ManifestRow {
  label: string;
  value: string;
  /** code-like value (names, ids, image references) → monospace */
  mono: boolean;
}

export interface NodeDescription extends ManifestNodeRef {
  /** "Source / Runtime / Dependencies" */
  primary: ManifestRow[];
  /** "Scaling / Network / Secret references" */
  secondary: ManifestRow[];
  /** everything else the node carries — the "Advanced settings" disclosure */
  advanced: ManifestRow[];
  /** secret names this node reads (never values) */
  secretNames: string[];
}

const row = (label: string, value: string, mono = false): ManifestRow => ({ label, value, mono });

/** `vault:STORAGE_URL` → `STORAGE_URL`; any other reference is shown as written (it is a name, not a value). */
export function secretRefName(ref: string): string {
  return ref.startsWith("vault:") ? ref.slice("vault:".length) : ref;
}

const nameOf = (m: ManifestGraph, id: string) =>
  m.services.find((s) => s.id === id)?.name ?? m.resources.find((r) => r.id === id)?.name ?? m.routes.find((r) => r.id === id)?.host ?? id;

const OWNERSHIP: Record<Service["ownership"], string> = {
  managed: "Managed by Zenith",
  referenced: "Existing — Zenith reads it, never changes it",
  external: "External — documented only",
};

function sourceText(source: Service["source"]): string {
  switch (source.type) {
    case "git":
      return `${reviewScalar(source.repo)}@${source.ref ?? "main"}${source.contextDir ? ` · ${source.contextDir}` : ""}`;
    case "image":
      return reviewScalar(source.image);
    case "blueprint":
      return `Blueprint ${source.blueprint}`;
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Size tiers are words people read ("standard" → "Standard"). */
const tier = (size: string) => size.charAt(0).toUpperCase() + size.slice(1);

function publicHosts(m: ManifestGraph, serviceId: string): string[] {
  const routeIds = new Set(m.bindings.filter((b) => b.to === serviceId && b.capability === "http").map((b) => b.from));
  return m.routes.filter((r) => routeIds.has(r.id)).map((r) => `${r.host}${r.pathPrefix && r.pathPrefix !== "/" ? r.pathPrefix : ""}`);
}

function describeService(m: ManifestGraph, s: Service): Omit<NodeDescription, keyof ManifestNodeRef> {
  const k = serviceKind(s, m);
  const routeIds = new Set(m.routes.map((r) => r.id));
  const deps = m.bindings.filter((b) => b.from === s.id && !routeIds.has(b.to)).map((b) => nameOf(m, b.to));
  const hosts = publicHosts(m, s.id);
  const secretNames = s.env.filter((e) => e.secretRef).map((e) => secretRefName(e.secretRef!));

  const primary = [
    row("Source", sourceText(s.source), true),
    row("Runtime", k.technology ? `${k.label} · ${k.technology}` : k.label),
    ...(deps.length ? [row("Dependencies", [...new Set(deps)].join(", "), true)] : []),
  ];
  const secondary = [
    row("Scaling", `${plural(s.replicas, "instance")} · ${tier(s.size)} size`),
    ...(s.kind === "cron" && s.schedule ? [row("Schedule", s.schedule, true)] : []),
    row("Network", hosts.length ? `Public · ${hosts.join(", ")}` : "Private"),
    ...(secretNames.length ? [row(secretNames.length === 1 ? "Secret reference" : "Secret references", secretNames.join(", "), true)] : []),
  ];
  const advanced = [
    ...(s.port !== undefined ? [row("Port", String(s.port), true)] : []),
    ...(s.healthPath ? [row("Health check path", s.healthPath, true)] : []),
    ...(s.source.type === "git" && s.source.dockerfile ? [row("Dockerfile", s.source.dockerfile, true)] : []),
    ...s.env.filter((e) => !e.secretRef && e.value !== undefined).map((e) => row(e.key, reviewScalar(e.value!, e.key), true)),
    row("Ownership", OWNERSHIP[s.ownership]),
  ];
  return { primary, secondary, advanced, secretNames };
}

function describeResource(m: ManifestGraph, r: Resource): Omit<NodeDescription, keyof ManifestNodeRef> {
  const k = serviceKind(r, m);
  const usedBy = m.bindings.filter((b) => b.to === r.id).map((b) => nameOf(m, b.from));
  const primary = [
    row("Source", r.ownership === "referenced" && r.externalRef ? reviewScalar(r.externalRef) : OWNERSHIP[r.ownership], r.ownership === "referenced" && !!r.externalRef),
    row("Runtime", k.technology ? `${k.label} · ${k.technology}` : k.label),
    ...(usedBy.length ? [row("Used by", [...new Set(usedBy)].join(", "), true)] : []),
  ];
  const secondary = [row("Size", tier(r.size)), row("Network", "Private")];
  const advanced = [
    ...Object.entries(r.config).map(([key, value]) => row(key, fieldValueText(value, key), true)),
    ...(r.ownership === "referenced" && r.externalRef ? [row("Ownership", OWNERSHIP[r.ownership])] : []),
  ];
  return { primary, secondary, advanced, secretNames: [] };
}

function describeRoute(m: ManifestGraph, r: Route): Omit<NodeDescription, keyof ManifestNodeRef> {
  const serves = m.bindings.filter((b) => b.from === r.id).map((b) => nameOf(m, b.to));
  return {
    primary: [row("Host", r.host, true), ...(serves.length ? [row("Serves", serves.join(", "), true)] : [])],
    secondary: [row("Network", "Public"), row("HTTPS", r.tls === false ? "Off" : "On")],
    advanced: [row("Path prefix", r.pathPrefix ?? "/", true), row("DNS", r.managedDns === false ? "Your DNS" : "Managed by Zenith")],
    secretNames: [],
  };
}

/** Everything the manifest says about one node, or `null` for an id it does not have. */
export function describeNode(m: ManifestGraph, nodeId: string): NodeDescription | null {
  const ref = manifestNodes(m).find((n) => n.id === nodeId);
  if (!ref) return null;
  const s = m.services.find((x) => x.id === nodeId);
  if (s) return { ...ref, ...describeService(m, s) };
  const r = m.resources.find((x) => x.id === nodeId);
  if (r) return { ...ref, ...describeResource(m, r) };
  const route = m.routes.find((x) => x.id === nodeId)!;
  return { ...ref, ...describeRoute(m, route) };
}

/* ----------------------------- planned change ---------------------------- */

export interface PlannedChange {
  op: ChangeOp;
  /** "Create", "Update", "Remove" */
  opLabel: string;
  /** "Add storage", "Update api" — the subline's change title */
  title: string;
  /** Before / After rows, or one row per changed field ("replicas: 1 → 3") */
  rows: ManifestRow[];
}

const OP_LABEL: Record<ChangeOp, string> = { create: "Create", update: "Update", delete: "Remove" };

/** A changeset field value as one short line. Objects as compact JSON; capped at 80 characters. */
export function fieldValueText(value: unknown, field = ""): string {
  value = reviewValue(value, field);
  if (value === undefined || value === null || value === "") return "—";
  const text = typeof value === "string" ? value : typeof value === "object" ? JSON.stringify(value) : String(value);
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
}

/**
 * What this environment's pending changeset does to `nodeId`, or `null` when
 * nothing is pending for it. Bindings created with the node fold into it
 * ("Connected to api"), as in the review panel.
 */
export function plannedChange(
  changeset: Pick<Changeset, "items"> | undefined,
  working: ManifestGraph,
  nodeId: string,
  deployed?: ManifestGraph
): PlannedChange | null {
  if (!changeset?.items.length) return null;
  const group = groupChangeItems(changeset, { working, deployed }).find((g) => g.nodeId === nodeId);
  if (!group) return null;
  const lead = group.items[0];
  const connected = group.items
    .filter((i) => i.nodeType === "binding")
    .map((i) => {
      const b = (i.op === "delete" ? (deployed ?? working) : working).bindings.find((x) => x.id === i.nodeId);
      if (!b) return undefined;
      const other = b.from === nodeId ? b.to : b.from;
      return nameOf(i.op === "delete" ? (deployed ?? working) : working, other);
    })
    .filter((n): n is string => !!n);
  const connectedText = connected.length ? `Connected to ${[...new Set(connected)].join(", ")}` : undefined;

  let rows: ManifestRow[];
  if (group.op === "create") rows = [row("Before", "Not provisioned"), row("After", connectedText ?? "Provisioned")];
  else if (group.op === "delete") rows = [row("Before", "Provisioned"), row("After", "Removed")];
  else
    rows = (lead.fields ?? []).length
      ? lead.fields!.map((f) => row(f.field, `${fieldValueText(f.before, f.field)} → ${fieldValueText(f.after, f.field)}`, true))
      : [row("Change", lead.explanation)];

  return { op: group.op, opLabel: OP_LABEL[group.op], title: group.title, rows };
}

/* -------------------------------- hosting -------------------------------- */

export interface HostingFacts {
  provider: string;
  region: string;
  account: string;
}

/**
 * Provider / Region / Account for the Hosting card, from the environment and
 * its connection. Region uses the provider's own label (`zenith-managed`,
 * `local-1`) — never a made-up cloud region.
 */
export function hostingFacts(
  env: Pick<Environment, "region"> | undefined,
  connection: Pick<CloudConnection, "provider" | "label"> | undefined,
  providers: readonly { id: string; displayName: string; regions: { id: string; label: string }[] }[] = []
): HostingFacts | null {
  if (!env) return null;
  const provider = connection ? providers.find((p) => p.id === connection.provider) : undefined;
  return {
    provider: provider?.displayName ?? connection?.provider ?? "Not connected",
    region: provider?.regions.find((r) => r.id === env.region)?.label ?? env.region,
    account: connection?.label ?? "No cloud account",
  };
}

/** "production" → "Production". Environment names are lower-case slugs in the store. */
export function envDisplayName(name: string): string {
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : name;
}

/* ---------------------------------- YAML --------------------------------- */

/**
 * The manifest as YAML, read-only. With `nodeId`, only that node and the
 * bindings that touch it. Key order follows the stored manifest; credential values in old imported inline settings are masked for display;
 * reference names remain visible. The original source is never modified.
 */
export function manifestToYaml(manifest: AnyManifest | ManifestGraph, opts: { nodeId?: string } = {}): string {
  let doc: unknown = manifest;
  if (opts.nodeId) {
    const m = manifest as ManifestGraph;
    const id = opts.nodeId;
    const services = m.services.filter((s) => s.id === id);
    const resources = m.resources.filter((r) => r.id === id);
    const routes = m.routes.filter((r) => r.id === id);
    const bindings = m.bindings.filter((b) => b.from === id || b.to === id);
    doc = {
      ...(services.length ? { services } : {}),
      ...(resources.length ? { resources } : {}),
      ...(routes.length ? { routes } : {}),
      ...(bindings.length ? { bindings } : {}),
    };
  }
  // JSON round-trip drops `undefined` (js-yaml refuses it) and any non-data value.
  const plain = JSON.parse(JSON.stringify(doc ?? {})) as unknown;
  return dump(reviewValue(plain), { noRefs: true, lineWidth: -1, sortKeys: false });
}
