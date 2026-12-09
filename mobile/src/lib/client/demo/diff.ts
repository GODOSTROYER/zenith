/**
 * Manifest diffing and step planning for the demo engine.
 *
 * A port of the web product's `diffManifests` (src/lib/domain/graph.ts) and the
 * sandbox provider's `planSteps` (src/lib/providers/sandbox/provider.ts): two
 * manifests in, a changeset out, with an explanation, a cost delta and a risk
 * on every item so nothing changes silently.
 */
import type { Binding, ChangeItem, Changeset, DeploymentPhase, Environment, Manifest, Risk, Service } from "@/lib/types";

import { monthlyCostUsd, nodeMonthlyCostUsd, round2 } from "./pricing";
import { jitter } from "./prng";

export const EMPTY_MANIFEST: Manifest = { version: 1, services: [], resources: [], routes: [], bindings: [] };

const STATEFUL = ["postgres", "redis", "object_store", "queue"];
export const isStatefulKind = (kind: string | undefined): boolean => STATEFUL.includes(kind ?? "");

const RISK_ORDER: Record<Risk, number> = { low: 0, medium: 1, high: 2 };
export const maxRisk = (a: Risk, b: Risk): Risk => (RISK_ORDER[a] >= RISK_ORDER[b] ? a : b);

export function nodeName(m: Manifest, nodeId: string): string {
  return (
    m.services.find((s) => s.id === nodeId)?.name ??
    m.resources.find((r) => r.id === nodeId)?.name ??
    m.routes.find((r) => r.id === nodeId)?.host ??
    nodeId
  );
}

/** Env vars a binding injects into its `from` service. Deterministic. */
export function bindingEnv(m: Manifest, b: Binding): string[] {
  const target = m.services.find((s) => s.id === b.to) ?? m.resources.find((r) => r.id === b.to);
  if (!target) return [];
  const P = target.name.replace(/-/g, "_").toUpperCase();
  switch (b.capability) {
    case "sql":
      return ["URL", "HOST", "PORT", "USER", "PASSWORD", "DATABASE"].map((k) => `${P}_${k}`);
    case "blob":
      return ["BUCKET", "ENDPOINT", "ACCESS_KEY", "SECRET_KEY"].map((k) => `${P}_${k}`);
    case "smtp":
      return ["HOST", "PORT", "USER", "PASSWORD"].map((k) => `${P}_${k}`);
    default:
      return [`${P}_URL`];
  }
}

type Field = { field: string; before: unknown; after: unknown };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Field-level differences. Nested values a phone cannot render as one cell
 * (env vars, config, source) are flattened to dotted paths; secret references
 * show the reference name, never a value.
 */
function fieldDiffs(before: object, after: object): Field[] {
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  const out: Field[] = [];
  for (const key of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (same(b[key], a[key])) continue;
    if (key === "env") {
      const view = (list: unknown) =>
        new Map(((list as Service["env"] | undefined) ?? []).map((e) => [e.key, e.secretRef ? `secret ${e.secretRef}` : e.value]));
      const prev = view(b[key]);
      const next = view(a[key]);
      for (const k of new Set([...prev.keys(), ...next.keys()]))
        if (prev.get(k) !== next.get(k)) out.push({ field: `env.${k}`, before: prev.get(k), after: next.get(k) });
    } else if (key === "config") {
      const prev = (b[key] ?? {}) as Record<string, unknown>;
      const next = (a[key] ?? {}) as Record<string, unknown>;
      for (const k of new Set([...Object.keys(prev), ...Object.keys(next)]))
        if (!same(prev[k], next[k])) out.push({ field: `config.${k}`, before: prev[k], after: next[k] });
    } else if (key === "source") {
      const view = (src: unknown) => {
        const s = src as Service["source"] | undefined;
        if (!s) return undefined;
        return s.type === "image" ? s.image : s.type === "git" ? `${s.repo}@${s.ref}` : `blueprint ${s.blueprint}`;
      };
      out.push({ field: "source", before: view(b[key]), after: view(a[key]) });
    } else out.push({ field: key, before: b[key], after: a[key] });
  }
  return out;
}

function riskFor(op: ChangeItem["op"], stateful: boolean): Risk {
  if (op === "delete" && stateful) return "high";
  if (op === "delete") return "medium";
  if (op === "update" && stateful) return "medium";
  return "low";
}

function displayName(m: Manifest, nodeType: ChangeItem["nodeType"], id: string): string {
  if (nodeType === "route") return m.routes.find((r) => r.id === id)?.host ?? id;
  if (nodeType === "binding") {
    const b = m.bindings.find((x) => x.id === id);
    return b ? `${nodeName(m, b.from)} → ${nodeName(m, b.to)}` : id;
  }
  return nodeName(m, id);
}

const RESOURCE_LABEL: Record<string, string> = {
  postgres: "a PostgreSQL database",
  redis: "a Redis cache",
  object_store: "an object storage bucket",
  queue: "a message queue",
  email: "an email sender",
};

function explainCreate(m: Manifest, nodeType: ChangeItem["nodeType"], id: string): string {
  if (nodeType === "service") {
    const s = m.services.find((x) => x.id === id)!;
    const what = s.kind === "web" ? "a web service" : s.kind === "worker" ? "a background worker" : s.kind === "cron" ? "a scheduled job" : "a static site";
    return `Creates ${what} "${s.name}" (${s.size}, ${s.replicas} replica${s.replicas === 1 ? "" : "s"}).`;
  }
  if (nodeType === "resource") {
    const r = m.resources.find((x) => x.id === id)!;
    return `Provisions ${RESOURCE_LABEL[r.kind] ?? "a resource"} "${r.name}" (${r.size}).`;
  }
  if (nodeType === "route") {
    const r = m.routes.find((x) => x.id === id)!;
    return `Publishes ${r.host} with ${r.tls ? "TLS" : "no TLS"}.`;
  }
  const b = m.bindings.find((x) => x.id === id)!;
  const env = bindingEnv(m, b);
  return env.length
    ? `Connects ${nodeName(m, b.from)} to ${nodeName(m, b.to)} and injects ${env.join(", ")}.`
    : `Connects ${nodeName(m, b.from)} to ${nodeName(m, b.to)}.`;
}

const fmt = (v: unknown) => (v === undefined || v === null ? "unset" : typeof v === "object" ? "…" : String(v));

function explainUpdate(name: string, fields: Field[]): string {
  const parts = fields.slice(0, 3).map((f) => `${f.field}: ${fmt(f.before)} → ${fmt(f.after)}`);
  const more = fields.length > 3 ? ` (+${fields.length - 3} more)` : "";
  return `Updates ${name} — ${parts.join(", ")}${more}.`;
}

/**
 * The changeset between what is deployed and what is wanted. `production`
 * raises the floor on updates: changing a running production node is never
 * low risk.
 */
export function diffManifests(deployed: Manifest, working: Manifest, opts: { production?: boolean } = {}): Changeset {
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

    for (const node of after) {
      const prev = beforeById.get(node.id);
      const stateful = nodeType === "resource" && isStatefulKind(node.kind);
      const name = displayName(working, nodeType, node.id);
      if (!prev) {
        items.push({
          op: "create",
          nodeType,
          nodeId: node.id,
          nodeName: name,
          explanation: explainCreate(working, nodeType, node.id),
          costDeltaUsd: round2(nodeMonthlyCostUsd(working, node.id)),
          risk: riskFor("create", stateful),
        });
      } else if (!same(prev, node)) {
        const fields = fieldDiffs(prev, node);
        const base = riskFor("update", stateful);
        items.push({
          op: "update",
          nodeType,
          nodeId: node.id,
          nodeName: name,
          fields,
          explanation: explainUpdate(name, fields),
          costDeltaUsd: round2(nodeMonthlyCostUsd(working, node.id) - nodeMonthlyCostUsd(deployed, node.id)),
          risk: opts.production ? maxRisk(base, "medium") : base,
        });
      }
    }
    for (const node of before) {
      if (afterIds.has(node.id)) continue;
      const stateful = nodeType === "resource" && isStatefulKind(node.kind);
      const name = displayName(deployed, nodeType, node.id);
      items.push({
        op: "delete",
        nodeType,
        nodeId: node.id,
        nodeName: name,
        explanation: stateful
          ? `Removes ${name} and its data. This is destructive and cannot be undone by rollback alone.`
          : `Removes ${name} from the system.`,
        costDeltaUsd: round2(-nodeMonthlyCostUsd(deployed, node.id)),
        risk: riskFor("delete", stateful),
      });
    }
  }

  const warnings: string[] = [];
  if (items.some((i) => i.op === "delete" && i.risk === "high")) warnings.push("This plan deletes stateful resources. Their data will be destroyed.");

  return {
    items,
    totalCostDeltaUsd: round2(items.reduce((sum, i) => sum + i.costDeltaUsd, 0)),
    projectedMonthlyUsd: monthlyCostUsd(working),
    warnings,
  };
}

/** "2 added, 1 changed" — how a changeset is summarised on a deployment. */
export function tally(cs: Changeset): string {
  const n = (op: ChangeItem["op"]) => cs.items.filter((i) => i.op === op).length;
  const parts = [n("create") && `${n("create")} added`, n("update") && `${n("update")} changed`, n("delete") && `${n("delete")} removed`].filter(Boolean);
  return parts.length ? parts.join(", ") : "no changes";
}

export const changesetRisk = (cs: Changeset): Risk => cs.items.reduce<Risk>((risk, i) => maxRisk(risk, i.risk), "low");

/* --------------------------------- steps ---------------------------------- */

export interface PlannedStep {
  phase: DeploymentPhase;
  title: string;
  targetId: string;
  /** how long the sandbox takes over it, before the run is paced */
  estMs: number;
  /** the provider call behind the step */
  detail: string;
}

/** A web service something routes to is the only kind with an address to probe. */
export const exposed = (s: Service): boolean => s.kind === "web" || s.kind === "static";

/** Ordered steps for bringing an environment to `next`: prepare → provision → release → verify. */
export function planSteps(env: Environment, next: Manifest, previous?: Manifest): PlannedStep[] {
  const steps: PlannedStep[] = [];
  const had = (nodeId: string) => !!previous && [...previous.services, ...previous.resources, ...previous.routes].some((n) => n.id === nodeId);

  steps.push({ phase: "prepare", title: "Resolve the system graph", targetId: "", estMs: jitter(`resolve:${env.id}`, 700, 1200), detail: "sandbox.graph.resolve --validate --lock-revision" });

  for (const s of next.services) {
    if (s.ownership !== "managed") continue;
    steps.push({
      phase: "prepare",
      title: s.source.type === "image" ? `Pull image for ${s.name}` : `Build ${s.name}`,
      targetId: s.id,
      estMs: jitter(`build:${s.id}`, 1300, 2100),
      detail:
        s.source.type === "image"
          ? `sandbox.image.pull ref=${s.source.image}`
          : `sandbox.build.run repo=${s.source.type === "git" ? s.source.repo : s.source.blueprint} target=${s.name}`,
    });
  }

  for (const r of next.resources) {
    if (r.ownership !== "managed") {
      steps.push({ phase: "provision", title: `Verify access to referenced ${r.name}`, targetId: r.id, estMs: jitter(`ref:${r.id}`, 500, 900), detail: `sandbox.resource.probe kind=${r.kind} ref=${r.externalRef ?? "unset"}` });
      continue;
    }
    steps.push({
      phase: "provision",
      title: `${had(r.id) ? "Reconcile" : "Provision"} ${r.kind} "${r.name}"`,
      targetId: r.id,
      estMs: jitter(`res:${r.id}`, 1100, 1900),
      detail: `sandbox.resource.apply kind=${r.kind} size=${r.size} name=${r.name}`,
    });
  }

  for (const route of next.routes)
    steps.push({
      phase: "provision",
      title: route.tls ? `Issue certificate for ${route.host}` : `Configure edge for ${route.host} (no TLS)`,
      targetId: route.id,
      estMs: jitter(`route:${route.id}`, 900, 1500),
      detail: `sandbox.edge.route host=${route.host} path=${route.pathPrefix} tls=${route.tls}`,
    });

  for (const s of next.services) {
    if (s.ownership !== "managed") continue;
    steps.push({
      phase: "release",
      title: `Release ${s.name} (${s.replicas} × ${s.size})`,
      targetId: s.id,
      estMs: jitter(`rel:${s.id}`, 1100, 1800),
      detail: `sandbox.release.rollout service=${s.name} strategy=surge replicas=${s.replicas}`,
    });
  }

  for (const s of next.services) {
    if (s.ownership !== "managed" || !exposed(s)) continue;
    steps.push({ phase: "verify", title: `Health check ${s.name}`, targetId: s.id, estMs: jitter(`hc:${s.id}`, 800, 1200), detail: `sandbox.health.probe service=${s.name} path=${s.healthPath ?? "/"}` });
  }
  steps.push({ phase: "verify", title: "Verify system health", targetId: "", estMs: jitter(`sys:${env.id}`, 700, 1000), detail: "sandbox.health.summary --all" });

  return steps;
}
