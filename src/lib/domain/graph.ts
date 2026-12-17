/**
 * Manifest graph operations: validation, diffing, and derived facts.
 *
 * Pure functions over `./types` and nothing else — no store, no provider, no
 * environment. Two manifests in, a Changeset out; that is what lets the same
 * diff drive an action plan, the Changes drawer and the API.
 */
import {
  type Binding,
  type AnyManifest,
  type ChangeItem,
  type Changeset,
  type ChangesetCost,
  type Manifest,
  type Resource,
  type Service,
} from "./types";
import { bindingAliasKind, validBindingAlias } from "./binding-alias";
import { monthlyCostUsd, nodeMonthlyCostUsd } from "@/lib/cost/pricing";
import { v1View, v2OnlySections } from "@/lib/resources/upgrade";

export type NodeRef =
  | { type: "service"; node: Service }
  | { type: "resource"; node: Resource };

export function findNode(m: AnyManifest, nodeId: string): NodeRef | undefined {
  const s = m.services.find((s) => s.id === nodeId);
  if (s) return { type: "service", node: s };
  const r = m.resources.find((r) => r.id === nodeId);
  if (r) return { type: "resource", node: r };
  return undefined;
}

export function nodeName(m: AnyManifest, nodeId: string): string {
  return (
    findNode(m, nodeId)?.node.name ??
    m.routes.find((r) => r.id === nodeId)?.host ??
    nodeId
  );
}

/** Env vars a binding injects into its `from` service. Deterministic. */
export function bindingEnv(m: AnyManifest, b: Binding): { key: string; from: string }[] {
  const target = findNode(m, b.to);
  if (!target) return [];
  const P = target.node.name.replace(/-/g, "_").toUpperCase();
  const key = (field: string) => field === "URL" && b.envAlias ? b.envAlias : `${P}_${field}`;
  switch (b.capability) {
    case "sql":
      return ["URL", "HOST", "PORT", "USER", "PASSWORD", "DATABASE"].map((k) => ({
        key: key(k),
        from: target.node.name,
      }));
    case "cache":
      return [{ key: key("URL"), from: target.node.name }];
    case "blob":
      return ["BUCKET", "ENDPOINT", "ACCESS_KEY", "SECRET_KEY"].map((k) => ({
        key: key(k),
        from: target.node.name,
      }));
    case "queue_publish":
    case "queue_consume":
      return [{ key: key("URL"), from: target.node.name }];
    case "smtp":
      return ["HOST", "PORT", "USER", "PASSWORD"].map((k) => ({
        key: key(k),
        from: target.node.name,
      }));
    case "http":
      return [{ key: key("URL"), from: target.node.name }];
  }
}

/** Guard a planned alias or the canonical name restored on clear. Includes
 * both secret/plain keys and names reserved by any sibling binding. */
export function bindingAliasCollision(m: AnyManifest, binding: Binding, alias: string): string | undefined {
  const service = m.services.find(s=>s.id===binding.from);
  if (service?.env.some(e=>e.key===alias)) return "A variable or secret on this service already uses that name.";
  const otherKeys = m.bindings.filter(b=>b.id!==binding.id && b.from===binding.from).flatMap(b=>bindingEnv(m,b).map(e=>e.key));
  const ownNonUrl = bindingEnv(m, {...binding, envAlias:undefined}).some(e=>!e.key.endsWith("_URL") && e.key===alias);
  if (otherKeys.includes(alias) || ownNonUrl) return "This service already receives that name from a connection.";
  return undefined;
}

export interface ValidationIssue {
  level: "error" | "warning";
  /** Dotted field path; safe to render without reflecting the invalid value. */
  path?: string;
  nodeId?: string;
  message: string;
  /** what to do about it — every error names its fix */
  fix?: string;
}

/** Structural validation. Every error message names the fix. */
export function validateManifest(manifest: AnyManifest): ValidationIssue[] {
  const m = v1View(manifest);
  const issues: ValidationIssue[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();

  for (const [i, n] of [...m.services, ...m.resources].entries()) {
    const path = i < m.services.length ? `services.${i}` : `resources.${i - m.services.length}`;
    if (ids.has(n.id)) issues.push({ level: "error", path: `${path}.id`, nodeId: n.id, message: `Duplicate node id "${n.id}".` });
    ids.add(n.id);
    if (names.has(n.name))
      issues.push({
        level: "error",
        path: `${path}.name`,
        nodeId: n.id,
        message: `Two nodes share the name "${n.name}".`,
        fix: "Rename one of them; names must be unique within a project.",
      });
    names.add(n.name);
  }

  for (const [i, b] of m.bindings.entries()) {
    const from =
      findNode(m, b.from) ?? (m.routes.find((r) => r.id === b.from) ? "route" : undefined);
    const to = findNode(m, b.to);
    if (!from)
      issues.push({ level: "error", path: `bindings.${i}.from`, message: `Binding ${b.id} points from a node that no longer exists.`, fix: "Delete the binding." });
    if (!to)
      issues.push({ level: "error", path: `bindings.${i}.to`, message: `Binding ${b.id} points to a node that no longer exists.`, fix: "Delete the binding." });
    if (b.envAlias !== undefined) {
      const problem = !validBindingAlias(b.envAlias) || !bindingAliasKind(m, b)
        ? "That connection cannot publish the requested URL alias."
        : bindingAliasCollision(m, b, b.envAlias);
      if (problem) issues.push({ level: "error", path: `bindings.${i}.envAlias`, nodeId: b.from, message: problem, fix: "Set a supported, unique alias or clear it." });
    }
  }

  for (const r of m.routes) {
    const served = m.bindings.some((b) => b.from === r.id && b.capability === "http");
    if (!served)
      issues.push({
        level: "warning",
        nodeId: r.id,
        message: `Route ${r.host} is not connected to any service.`,
        fix: "Bind the route to a web service, or remove it.",
      });
  }

  for (const [i, s] of m.services.entries()) {
    if (s.kind === "web" && !s.port)
      issues.push({
        level: "error",
        path: `services.${i}.port`,
        nodeId: s.id,
        message: `Web service "${s.name}" has no port.`,
        fix: "Set the port your app listens on (e.g. 3000).",
      });
    if (s.kind === "cron" && !s.schedule)
      issues.push({
        level: "error",
        path: `services.${i}.schedule`,
        nodeId: s.id,
        message: `Scheduled job "${s.name}" has no schedule.`,
        fix: "Set a cron expression, e.g. */15 * * * *.",
      });
  }

  /* Two routes claiming the same host + path. The second never gets traffic. */
  const seenHosts = new Map<string, string>();
  for (const [i, r] of m.routes.entries()) {
    const key = `${r.host.toLowerCase()}${r.pathPrefix}`;
    const first = seenHosts.get(key);
    if (first)
      issues.push({
        level: "error",
        path: `routes.${i}.host`,
        nodeId: r.id,
        message: `Two routes serve ${r.host}${r.pathPrefix === "/" ? "" : r.pathPrefix}.`,
        fix: `Give this route a different host or path prefix, or delete it — ${first} already claims that address.`,
      });
    else seenHosts.set(key, r.id);
  }

  /* A web service nothing routes to is unreachable from outside. */
  const routed = new Set(m.bindings.filter((b) => b.capability === "http").map((b) => b.to));
  for (const s of m.services) {
    if (s.kind !== "web" || routed.has(s.id)) continue;
    issues.push({
      level: "warning",
      nodeId: s.id,
      message: `Web service "${s.name}" has no route.`,
      fix: "Add a route bound to it, or change its kind to worker — nothing outside the system can reach it as it stands.",
    });
  }

  /* A hand-written env var whose key a binding also injects: which wins is undefined. */
  for (const [i, s] of m.services.entries()) {
    const injected = new Map<string, string>();
    for (const b of m.bindings.filter((b) => b.from === s.id))
      for (const e of bindingEnv(m, b)) injected.set(e.key, e.from);
    for (const [j, e] of s.env.entries()) {
      const from = injected.get(e.key);
      if (!from) continue;
      issues.push({
        level: "error",
        path: `services.${i}.env.${j}.key`,
        nodeId: s.id,
        message: `"${s.name}" sets ${e.key} by hand, and its binding to ${from} injects the same key.`,
        fix: `Rename or remove ${s.name}'s own ${e.key} — which value wins at deploy time is not defined.`,
      });
    }
  }

  /* Env vars with nothing behind them. */
  for (const [i, s] of m.services.entries())
    for (const [j, e] of s.env.entries()) {
      // `vault:` references are Zenith's own store, which this function cannot
      // read: validation is pure and runs in the browser, and the store is a
      // server file. Whether a value is actually there is answered where it
      // can be — the Variables panel, the action's plan, and the deploy log.
      // Anything else is somebody else's secret manager, and Zenith resolving
      // it is exactly what does NOT happen.
      if (e.secretRef) {
        if (!e.secretRef.startsWith("vault:"))
          issues.push({
            level: "warning",
            nodeId: s.id,
            message: `"${s.name}" reads ${e.key} from ${e.secretRef}, which is not Zenith's secret store.`,
            fix: `Zenith records the name and nothing else — the provider has to resolve ${e.secretRef} at deploy time. Set the value on the provider side, or store it in Zenith with system.setSecret, which leaves a reference scoped to this service.`,
          });
      } else if (e.value === undefined)
        issues.push({
          level: "error",
          path: `services.${i}.env.${j}.value`,
          nodeId: s.id,
          message: `"${s.name}" declares ${e.key} with neither a value nor a secret reference.`,
          fix: `Give ${e.key} a value, point it at a secret, or remove it.`,
        });
    }

  return issues;
}

/* ---------------------------------- diff ---------------------------------- */

function fieldDiffs(before: object, after: object): { field: string; before: unknown; after: unknown }[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const out: { field: string; before: unknown; after: unknown }[] = [];
  for (const k of keys) {
    const b = JSON.stringify((before as Record<string, unknown>)[k]);
    const a = JSON.stringify((after as Record<string, unknown>)[k]);
    if (b !== a)
      out.push({
        field: k,
        before: (before as Record<string, unknown>)[k],
        after: (after as Record<string, unknown>)[k],
      });
  }
  return out;
}

function riskFor(op: "create" | "update" | "delete", nodeType: string, stateful: boolean): "low" | "medium" | "high" {
  if (op === "delete" && stateful) return "high";
  if (op === "delete") return "medium";
  if (op === "update" && stateful) return "medium";
  return "low";
}

const STATEFUL: string[] = ["postgres", "redis", "object_store", "queue"];

/**
 * Does destroying this resource destroy data? Exported so the deploy gate and
 * the diff agree on one list — an environment's `allowStatefulDeletion` policy
 * is meaningless if the gate and the risk label disagree about what counts.
 */
export const isStatefulKind = (kind: string | undefined): boolean => STATEFUL.includes(kind ?? "");

/**
 * Compute the changeset between the deployed manifest and the working copy.
 * This is what the Plan drawer renders — every item carries an explanation
 * and a cost delta, so nothing changes silently.
 */
/**
 * Prices nodes for one environment. Without one, `diffManifests` uses the flat
 * table (`@/lib/cost/pricing`); deploy planning passes the catalog pricer from
 * `@/lib/cost/estimate` so the plan agrees with placement.
 */
export interface ChangesetPricer {
  nodeUsd(m: AnyManifest, nodeId: string): number;
  sharedUsd(m: AnyManifest): number;
  totalUsd(m: AnyManifest): number;
  provenance?(m: AnyManifest): Omit<ChangesetCost, "currentMonthlyUsd" | "sharedMonthlyUsd" | "perNodeMonthlyUsd">;
  perNode?(m: AnyManifest): Record<string, number>;
}

export function diffManifests(deployedManifest: AnyManifest, workingManifest: AnyManifest, pricer?: ChangesetPricer): Changeset {
  const deployed = v1View(deployedManifest);
  const working = v1View(workingManifest);
  const nodeCost = (side: "deployed" | "working", nodeId: string): number => pricer
    ? pricer.nodeUsd(side === "deployed" ? deployedManifest : workingManifest, nodeId)
    : nodeMonthlyCostUsd(side === "deployed" ? deployed : working, nodeId);
  const items: ChangeItem[] = [];

  type Collection = "services" | "resources" | "routes" | "bindings";
  const collections: { key: Collection; nodeType: ChangeItem["nodeType"] }[] = [
    { key: "services", nodeType: "service" },
    { key: "resources", nodeType: "resource" },
    { key: "routes", nodeType: "route" },
    { key: "bindings", nodeType: "binding" },
  ];

  for (const { key, nodeType } of collections) {
    const before = deployed[key] as { id: string }[];
    const after = working[key] as { id: string }[];
    const beforeById = new Map(before.map((n) => [n.id, n]));
    const afterById = new Map(after.map((n) => [n.id, n]));

    for (const node of after) {
      const prev = beforeById.get(node.id);
      const name = displayName(working, nodeType, node.id);
      if (!prev) {
        const stateful = nodeType === "resource" && STATEFUL.includes((node as { kind?: string }).kind ?? "");
        items.push({
          op: "create",
          nodeType,
          nodeId: node.id,
          nodeName: name,
          explanation: explainCreate(working, nodeType, node.id),
          costDeltaUsd: nodeCost("working", node.id),
          risk: riskFor("create", nodeType, stateful),
        });
      } else if (JSON.stringify(prev) !== JSON.stringify(node)) {
        const stateful = nodeType === "resource" && STATEFUL.includes((node as { kind?: string }).kind ?? "");
        items.push({
          op: "update",
          nodeType,
          nodeId: node.id,
          nodeName: name,
          fields: fieldDiffs(prev, node),
          explanation: explainUpdate(nodeType, name, fieldDiffs(prev, node)),
          costDeltaUsd:
            nodeCost("working", node.id) - nodeCost("deployed", node.id),
          risk: riskFor("update", nodeType, stateful),
        });
      }
    }
    for (const node of before) {
      if (!afterById.has(node.id)) {
        const stateful = nodeType === "resource" && STATEFUL.includes((node as { kind?: string }).kind ?? "");
        items.push({
          op: "delete",
          nodeType,
          nodeId: node.id,
          nodeName: displayName(deployed, nodeType, node.id),
          explanation:
            nodeType === "resource" && stateful
              ? `Removes ${displayName(deployed, nodeType, node.id)} and its data. This is destructive and cannot be undone by rollback alone.`
              : `Removes ${displayName(deployed, nodeType, node.id)} from the system.`,
          costDeltaUsd: -nodeCost("deployed", node.id),
          risk: riskFor("delete", nodeType, stateful),
        });
      }
    }
  }

  // Whole-document settings have no V1 node. Their review describes fields,
  // never argv or native config values, and makes no provider cost claim.
  const fields = fieldDiffs(manifestSettings(deployedManifest), manifestSettings(workingManifest))
    .filter((f) => JSON.stringify(sortedSettings(f.before)) !== JSON.stringify(sortedSettings(f.after)));
  if (fields.length) items.push({
    op: "update", nodeType: "manifest", nodeId: "manifest", nodeName: "Manifest settings",
    fields: fields.map((f) => ({ field: f.field, before: f.before === undefined ? undefined : "configured", after: f.after === undefined ? undefined : "configured" })),
    explanation: `Updates manifest settings: ${fields.map((f) => f.field).join(", ")}.`,
    costDeltaUsd: 0, risk: "medium",
  });
  if (pricer) {
    // Shared networking has no V1 node; show it as its own line so the
    // per-resource rows add up to the total.
    const before = isEmptyManifest(deployed) ? 0 : pricer.sharedUsd(deployedManifest);
    const after = pricer.sharedUsd(workingManifest);
    const delta = round2(after - before);
    if (delta !== 0) items.push({
      op: before === 0 ? "create" : after === 0 ? "delete" : "update", nodeType: "manifest", nodeId: "shared-infrastructure",
      nodeName: "Shared networking",
      explanation: `Shared networking (load balancer, NAT gateway, public IPs, egress) ${before === 0 ? "starts at" : "moves to"} $${after.toFixed(2)}/month (estimate).`,
      costDeltaUsd: delta, risk: "low",
    });
  }
  const totalCostDeltaUsd = pricer
    ? round2(pricer.totalUsd(workingManifest) - (isEmptyManifest(deployed) ? 0 : pricer.totalUsd(deployedManifest)))
    : round2(items.reduce((a, i) => a + i.costDeltaUsd, 0));
  const warnings: string[] = [];
  if (items.some((i) => i.op === "delete" && i.risk === "high"))
    warnings.push("This plan deletes stateful resources. Their data will be destroyed.");
  if (!pricer && fields.some((f) => f.field !== "version"))
    warnings.push("V2 settings are included in this change. The product cost estimate covers V1 services and resources; it does not price placement, native nodes or provider tuning.");
  if (deployedManifest.version === 2 && workingManifest.version === 1) {
    const dropped = v2OnlySections(deployedManifest);
    if (dropped.length) warnings.push(`Saving V1 drops V2-only sections: ${dropped.join(", ")}.`);
  }
  const projectedMonthlyUsd = round2(pricer ? pricer.totalUsd(workingManifest) : monthlyCostUsd(working));
  const cost: ChangesetCost | undefined = pricer?.provenance ? {
    ...pricer.provenance(workingManifest),
    currentMonthlyUsd: isEmptyManifest(deployed) ? 0 : round2(pricer.totalUsd(deployedManifest)),
    sharedMonthlyUsd: round2(pricer.sharedUsd(workingManifest)),
    perNodeMonthlyUsd: pricer.perNode?.(workingManifest) ?? {},
    deployedPerNodeMonthlyUsd: isEmptyManifest(deployed) ? {} : pricer.perNode?.(deployedManifest) ?? {},
    deployedSharedMonthlyUsd: isEmptyManifest(deployed) ? 0 : round2(pricer.sharedUsd(deployedManifest)),
  } : undefined;

  return { items, totalCostDeltaUsd, projectedMonthlyUsd, warnings, ...(cost ? { cost } : {}) };
}

function isEmptyManifest(m: Manifest): boolean {
  return !m.services.length && !m.resources.length && !m.routes.length;
}

function manifestSettings(m: AnyManifest): object {
  return m.version === 1 ? { version: 1 } : {
    version: 2, placement: m.placement, constraints: m.constraints, policies: m.policies,
    nodePlacement: m.nodePlacement, providerConfig: m.providerConfig, native: m.native, release: m.release,
  };
}

function sortedSettings(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedSettings);
  if (value && typeof value === "object") return Object.fromEntries(
    Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, sortedSettings(entry)])
  );
  return value;
}

function displayName(m: Manifest, nodeType: ChangeItem["nodeType"], nid: string): string {
  if (nodeType === "route") return m.routes.find((r) => r.id === nid)?.host ?? nid;
  if (nodeType === "binding") {
    const b = m.bindings.find((b) => b.id === nid);
    if (!b) return nid;
    return `${nodeName(m, b.from)} → ${nodeName(m, b.to)}`;
  }
  return nodeName(m, nid);
}

function explainCreate(m: Manifest, nodeType: ChangeItem["nodeType"], nid: string): string {
  if (nodeType === "service") {
    const s = m.services.find((s) => s.id === nid)!;
    const what =
      s.kind === "web" ? "a web service" : s.kind === "worker" ? "a background worker" : s.kind === "cron" ? "a scheduled job" : "a static site";
    return `Creates ${what} "${s.name}" (${s.size}, ${s.replicas} replica${s.replicas === 1 ? "" : "s"}).`;
  }
  if (nodeType === "resource") {
    const r = m.resources.find((r) => r.id === nid)!;
    const labels: Record<string, string> = {
      postgres: "a PostgreSQL database",
      redis: "a Redis cache",
      object_store: "an object storage bucket",
      queue: "a message queue",
      email: "an email sender",
    };
    return `Provisions ${labels[r.kind]} "${r.name}" (${r.size}).`;
  }
  if (nodeType === "route") {
    const r = m.routes.find((r) => r.id === nid)!;
    return `Publishes ${r.host} with ${r.tls ? "TLS" : "no TLS"}.`;
  }
  const b = m.bindings.find((b) => b.id === nid)!;
  const env = bindingEnv(m, b);
  return env.length
    ? `Connects ${nodeName(m, b.from)} to ${nodeName(m, b.to)} and injects ${env.map((e) => e.key).join(", ")}.`
    : `Connects ${nodeName(m, b.from)} to ${nodeName(m, b.to)}.`;
}

function explainUpdate(
  nodeType: string,
  name: string,
  fields: { field: string; before: unknown; after: unknown }[]
): string {
  const parts = fields.slice(0, 3).map((f) => `${f.field}: ${fmt(f.before)} → ${fmt(f.after)}`);
  const more = fields.length > 3 ? ` (+${fields.length - 3} more)` : "";
  return `Updates ${name} — ${parts.join(", ")}${more}.`;
}

const fmt = (v: unknown) =>
  v === undefined ? "unset" : typeof v === "object" ? "…" : String(v);

export const round2 = (n: number) => Math.round(n * 100) / 100;
