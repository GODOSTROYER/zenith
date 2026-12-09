/**
 * Pure manifest arithmetic the server does not expose over HTTP.
 *
 * The Zenith server has no endpoint for "diff these two revisions" or "what
 * does this manifest cost": the web app runs these same pure functions in the
 * browser (`src/lib/domain/graph.ts`, `src/lib/cost/pricing.ts`,
 * `src/lib/resources/upgrade.ts`). This file is a line-for-line port of them,
 * so a diff or an estimate reads the same on the phone as it does on the web.
 * Nothing here invents data — two real manifests in, a changeset out; one real
 * manifest in, the static price-table estimate out.
 *
 * Keep it in step with the web originals; it must never grow its own rules.
 */
import type { Binding, ChangeItem, Changeset, CostLine, Manifest, Resource, Risk, Service, ServiceSize } from "@/lib/types";

/* -------------------------------- manifests -------------------------------- */

/**
 * A V2 manifest as the server stores it (`src/lib/resources/manifest-v2.ts`):
 * the four V1 collections plus placement, policies, native nodes and so on.
 * The phone only ever reads the V1 part.
 */
export interface ManifestV2Wire extends Omit<Manifest, "version"> {
  version: 2;
  placement?: unknown;
  constraints?: unknown;
  policies?: unknown;
  nodePlacement?: Record<string, unknown>;
  providerConfig?: Record<string, unknown>;
  native?: unknown[];
  functions?: unknown[];
  release?: unknown;
}

/** What crosses the wire wherever the web says `AnyManifest`. */
export type WireManifest = Manifest | ManifestV2Wire;

export const emptyManifest = (): Manifest => ({ version: 1, services: [], resources: [], routes: [], bindings: [] });

/**
 * The V1-shaped view of any manifest (web: `v1View` / `downgradeToV1`). A V1
 * manifest is returned as-is; a V2 one loses its V2-only sections, which the
 * mobile `Manifest` type has no fields for. Missing collections (an older or
 * abbreviated document) read as empty rather than crashing a screen.
 */
export function v1View(m: WireManifest | undefined | null): Manifest {
  if (!m) return emptyManifest();
  if (m.version === 1 && m.services && m.resources && m.routes && m.bindings) return m;
  return { version: 1, services: m.services ?? [], resources: m.resources ?? [], routes: m.routes ?? [], bindings: m.bindings ?? [] };
}

/** V2-only sections present on `m`: what `v1View` discards. */
function v2OnlySections(m: ManifestV2Wire): string[] {
  const out: string[] = [];
  if (m.placement) out.push("placement");
  if (m.constraints) out.push("constraints");
  if (m.policies) out.push("policies");
  if (m.nodePlacement && Object.keys(m.nodePlacement).length) out.push("nodePlacement");
  if (m.providerConfig && Object.keys(m.providerConfig).length) out.push("providerConfig");
  if (m.native?.length) out.push("native");
  if (m.functions?.length) out.push("functions");
  if (m.release) out.push("release");
  return out;
}

/* ---------------------------------- cost ----------------------------------- */

/** USD / month for one replica of a service, by size. */
const SERVICE_MONTHLY: Record<ServiceSize, number> = { nano: 3.5, small: 7, standard: 14, performance: 42 };

/** USD / month for resources, by kind and size. */
const RESOURCE_MONTHLY: Record<string, Record<ServiceSize, number>> = {
  postgres: { nano: 6, small: 12, standard: 26, performance: 78 },
  redis: { nano: 4, small: 8, standard: 18, performance: 50 },
  object_store: { nano: 1, small: 2.5, standard: 6, performance: 15 },
  queue: { nano: 1, small: 2, standard: 5, performance: 12 },
  email: { nano: 1, small: 3, standard: 8, performance: 20 },
};

/** Routes with managed TLS. */
const ROUTE_MONTHLY = 0.5;

export const round2 = (n: number): number => Math.round(n * 100) / 100;

export function nodeMonthlyCostUsd(m: Manifest, nodeId: string): number {
  const s = m.services.find((x) => x.id === nodeId);
  if (s) {
    if (s.kind === "cron") return SERVICE_MONTHLY[s.size] * 0.15; // runs briefly
    if (s.kind === "static") return 1.5;
    // Zero replicas runs nothing and bills nothing; the estimate must say so.
    return SERVICE_MONTHLY[s.size] * Math.max(0, s.replicas);
  }
  const r = m.resources.find((x) => x.id === nodeId);
  if (r) {
    if (r.ownership !== "managed") return 0; // referenced/external: not our bill
    return RESOURCE_MONTHLY[r.kind]?.[r.size] ?? 0;
  }
  if (m.routes.some((x) => x.id === nodeId)) return ROUTE_MONTHLY;
  return 0;
}

export function monthlyCostUsd(m: Manifest): number {
  let total = 0;
  for (const s of m.services) total += nodeMonthlyCostUsd(m, s.id);
  for (const r of m.resources) total += nodeMonthlyCostUsd(m, r.id);
  for (const rt of m.routes) total += nodeMonthlyCostUsd(m, rt.id);
  return round2(total);
}

/** One estimate line per node, in manifest order. `detail` restates the fields the price came from. */
export function costLines(m: Manifest): CostLine[] {
  const lines: CostLine[] = [];
  for (const s of m.services) {
    const detail =
      s.kind === "cron"
        ? `${s.size} · runs on ${s.schedule ?? "a schedule"}`
        : s.kind === "static"
          ? "static files"
          : `${s.size} × ${s.replicas} replica${s.replicas === 1 ? "" : "s"}`;
    lines.push({ nodeId: s.id, nodeName: s.name, nodeType: "service", kind: s.kind, detail, monthlyUsd: round2(nodeMonthlyCostUsd(m, s.id)) });
  }
  for (const r of m.resources)
    lines.push({
      nodeId: r.id,
      nodeName: r.name,
      nodeType: "resource",
      kind: r.kind,
      detail: r.ownership === "managed" ? r.size : `${r.ownership} — not on this estimate`,
      monthlyUsd: round2(nodeMonthlyCostUsd(m, r.id)),
    });
  for (const rt of m.routes)
    lines.push({ nodeId: rt.id, nodeName: rt.host, nodeType: "route", kind: "route", detail: rt.tls ? "managed TLS" : "no TLS", monthlyUsd: ROUTE_MONTHLY });
  return lines;
}

/* ---------------------------------- diff ----------------------------------- */

type NodeRef = { type: "service"; node: Service } | { type: "resource"; node: Resource };

function findNode(m: Manifest, nodeId: string): NodeRef | undefined {
  const s = m.services.find((x) => x.id === nodeId);
  if (s) return { type: "service", node: s };
  const r = m.resources.find((x) => x.id === nodeId);
  if (r) return { type: "resource", node: r };
  return undefined;
}

function nodeName(m: Manifest, nodeId: string): string {
  return findNode(m, nodeId)?.node.name ?? m.routes.find((r) => r.id === nodeId)?.host ?? nodeId;
}

/** Env vars a binding injects into its `from` service. Deterministic. */
function bindingEnv(m: Manifest, b: Binding): { key: string; from: string }[] {
  const target = findNode(m, b.to);
  if (!target) return [];
  const name = target.node.name;
  const P = name.replace(/-/g, "_").toUpperCase();
  const keys = (suffixes: string[]) => suffixes.map((k) => ({ key: `${P}_${k}`, from: name }));
  switch (b.capability) {
    case "sql":
      return keys(["URL", "HOST", "PORT", "USER", "PASSWORD", "DATABASE"]);
    case "blob":
      return keys(["BUCKET", "ENDPOINT", "ACCESS_KEY", "SECRET_KEY"]);
    case "smtp":
      return keys(["HOST", "PORT", "USER", "PASSWORD"]);
    case "cache":
    case "queue_publish":
    case "queue_consume":
    case "http":
      return keys(["URL"]);
    default:
      return [];
  }
}

type FieldDiff = { field: string; before: unknown; after: unknown };

function fieldDiffs(before: object, after: object): FieldDiff[] {
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  const out: FieldDiff[] = [];
  for (const k of new Set([...Object.keys(b), ...Object.keys(a)]))
    if (JSON.stringify(b[k]) !== JSON.stringify(a[k])) out.push({ field: k, before: b[k], after: a[k] });
  return out;
}

const STATEFUL = ["postgres", "redis", "object_store", "queue"];

function riskFor(op: ChangeItem["op"], stateful: boolean): Risk {
  if (op === "delete" && stateful) return "high";
  if (op === "delete") return "medium";
  if (op === "update" && stateful) return "medium";
  return "low";
}

function displayName(m: Manifest, nodeType: ChangeItem["nodeType"], nid: string): string {
  if (nodeType === "route") return m.routes.find((r) => r.id === nid)?.host ?? nid;
  if (nodeType === "binding") {
    const b = m.bindings.find((x) => x.id === nid);
    return b ? `${nodeName(m, b.from)} → ${nodeName(m, b.to)}` : nid;
  }
  return nodeName(m, nid);
}

const RESOURCE_LABEL: Record<string, string> = {
  postgres: "a PostgreSQL database",
  redis: "a Redis cache",
  object_store: "an object storage bucket",
  queue: "a message queue",
  email: "an email sender",
};

function explainCreate(m: Manifest, nodeType: ChangeItem["nodeType"], nid: string): string {
  if (nodeType === "service") {
    const s = m.services.find((x) => x.id === nid)!;
    const what = s.kind === "web" ? "a web service" : s.kind === "worker" ? "a background worker" : s.kind === "cron" ? "a scheduled job" : "a static site";
    return `Creates ${what} "${s.name}" (${s.size}, ${s.replicas} replica${s.replicas === 1 ? "" : "s"}).`;
  }
  if (nodeType === "resource") {
    const r = m.resources.find((x) => x.id === nid)!;
    return `Provisions ${RESOURCE_LABEL[r.kind]} "${r.name}" (${r.size}).`;
  }
  if (nodeType === "route") {
    const r = m.routes.find((x) => x.id === nid)!;
    return `Publishes ${r.host} with ${r.tls ? "TLS" : "no TLS"}.`;
  }
  const b = m.bindings.find((x) => x.id === nid)!;
  const env = bindingEnv(m, b);
  return env.length
    ? `Connects ${nodeName(m, b.from)} to ${nodeName(m, b.to)} and injects ${env.map((e) => e.key).join(", ")}.`
    : `Connects ${nodeName(m, b.from)} to ${nodeName(m, b.to)}.`;
}

const fmt = (v: unknown) => (v === undefined ? "unset" : typeof v === "object" ? "…" : String(v));

function explainUpdate(name: string, fields: FieldDiff[]): string {
  const parts = fields.slice(0, 3).map((f) => `${f.field}: ${fmt(f.before)} → ${fmt(f.after)}`);
  const more = fields.length > 3 ? ` (+${fields.length - 3} more)` : "";
  return `Updates ${name} — ${parts.join(", ")}${more}.`;
}

function manifestSettings(m: WireManifest): object {
  return m.version === 1
    ? { version: 1 }
    : { version: 2, placement: m.placement, constraints: m.constraints, policies: m.policies, nodePlacement: m.nodePlacement, providerConfig: m.providerConfig, native: m.native, release: m.release };
}

function sortedSettings(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedSettings);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, entry]) => [key, sortedSettings(entry)]),
    );
  return value;
}

/**
 * The changeset between two manifests (web: `diffManifests`). `from` is what
 * runs (or the earlier revision), `to` is what would replace it. Every item
 * carries an explanation and an estimated cost delta.
 */
export function diffManifests(from: WireManifest, to: WireManifest): Changeset {
  const deployed = v1View(from);
  const working = v1View(to);
  const items: ChangeItem[] = [];

  const collections: { key: "services" | "resources" | "routes" | "bindings"; nodeType: ChangeItem["nodeType"] }[] = [
    { key: "services", nodeType: "service" },
    { key: "resources", nodeType: "resource" },
    { key: "routes", nodeType: "route" },
    { key: "bindings", nodeType: "binding" },
  ];

  for (const { key, nodeType } of collections) {
    const before = deployed[key] as { id: string; kind?: string }[];
    const after = working[key] as { id: string; kind?: string }[];
    const beforeById = new Map(before.map((n) => [n.id, n]));
    const afterIds = new Set(after.map((n) => n.id));
    const isStateful = (node: { kind?: string }) => nodeType === "resource" && STATEFUL.includes(node.kind ?? "");

    for (const node of after) {
      const prev = beforeById.get(node.id);
      const name = displayName(working, nodeType, node.id);
      if (!prev) {
        items.push({
          op: "create",
          nodeType,
          nodeId: node.id,
          nodeName: name,
          explanation: explainCreate(working, nodeType, node.id),
          costDeltaUsd: nodeMonthlyCostUsd(working, node.id),
          risk: riskFor("create", isStateful(node)),
        });
      } else if (JSON.stringify(prev) !== JSON.stringify(node)) {
        const fields = fieldDiffs(prev, node);
        items.push({
          op: "update",
          nodeType,
          nodeId: node.id,
          nodeName: name,
          fields,
          explanation: explainUpdate(name, fields),
          costDeltaUsd: nodeMonthlyCostUsd(working, node.id) - nodeMonthlyCostUsd(deployed, node.id),
          risk: riskFor("update", isStateful(node)),
        });
      }
    }
    for (const node of before) {
      if (afterIds.has(node.id)) continue;
      const name = displayName(deployed, nodeType, node.id);
      const stateful = isStateful(node);
      items.push({
        op: "delete",
        nodeType,
        nodeId: node.id,
        nodeName: name,
        explanation: stateful ? `Removes ${name} and its data. This is destructive and cannot be undone by rollback alone.` : `Removes ${name} from the system.`,
        costDeltaUsd: -nodeMonthlyCostUsd(deployed, node.id),
        risk: riskFor("delete", stateful),
      });
    }
  }

  // Whole-document settings have no V1 node. Their review names fields, never
  // values, and makes no provider cost claim.
  const fields = fieldDiffs(manifestSettings(from), manifestSettings(to)).filter(
    (f) => JSON.stringify(sortedSettings(f.before)) !== JSON.stringify(sortedSettings(f.after)),
  );
  if (fields.length)
    items.push({
      op: "update",
      nodeType: "manifest",
      nodeId: "manifest",
      nodeName: "Manifest settings",
      fields: fields.map((f) => ({ field: f.field, before: f.before === undefined ? undefined : "configured", after: f.after === undefined ? undefined : "configured" })),
      explanation: `Updates manifest settings: ${fields.map((f) => f.field).join(", ")}.`,
      costDeltaUsd: 0,
      risk: "medium",
    });

  const warnings: string[] = [];
  if (items.some((i) => i.op === "delete" && i.risk === "high")) warnings.push("This plan deletes stateful resources. Their data will be destroyed.");
  if (fields.some((f) => f.field !== "version"))
    warnings.push(
      "V2 settings are included in this change. The product cost estimate covers V1 services and resources; it does not price placement, native nodes or provider tuning.",
    );
  if (from.version === 2 && to.version === 1) {
    const dropped = v2OnlySections(from);
    if (dropped.length) warnings.push(`Saving V1 drops V2-only sections: ${dropped.join(", ")}.`);
  }

  return {
    items,
    totalCostDeltaUsd: round2(items.reduce((a, i) => a + i.costDeltaUsd, 0)),
    projectedMonthlyUsd: round2(monthlyCostUsd(working)),
    warnings,
  };
}
