/**
 * What the map draws, derived from the working manifest, the revision the
 * selected environment runs, its health and its latest deployment. Pure: no
 * hooks, no React — the screen calls `buildMapModel` and hands the result to
 * the layout and the renderers, so the drawing can only say what the model says.
 */
import type { NodeKind } from "@/components/domain";
import type { BindingCapability, Environment, EnvironmentHealth, HealthState, Manifest, Ownership, Revision } from "@/lib/types";

import type { Tier } from "./layout";

/**
 * The manifest an environment runs, to compare the working manifest against.
 * `null`: nothing is deployed there, so everything is new.
 * `undefined`: the deployed revision is not known here, so nothing is claimed.
 */
export type Baseline = Manifest | null | undefined;

/** The baseline for an environment, from the revisions the project payload carries. */
export function baselineOf(environment: Pick<Environment, "deployedRevisionId"> | undefined, revisions: Revision[]): Baseline {
  if (!environment) return undefined;
  // Nothing deployed: everything is new. Deployed but not among the revisions we hold: unknown, and unknown claims nothing.
  if (!environment.deployedRevisionId) return null;
  return revisions.find((revision) => revision.id === environment.deployedRevisionId)?.manifest;
}

/** How a node of the working manifest differs from what the environment runs. */
export interface NodeChange {
  kind: "new" | "changed";
  /** "replicas 2 → 3", "size small → standard" */
  fields: string[];
}

export interface MapNode {
  id: string;
  tier: Tier;
  kind: NodeKind;
  name: string;
  /** the quiet line under the name */
  meta: string;
  /** right-aligned figure on the meta line: "×2", "TLS" */
  figure?: string;
  ownership: Ownership;
  /** services only; absent while health has not been read */
  health?: HealthState;
  change?: NodeChange;
  /** names of everything bound to or from this node */
  connections: string[];
  /** what a screen reader says: "service api, healthy" */
  label: string;
}

export interface MapEdge {
  id: string;
  from: string;
  to: string;
  capability: BindingCapability;
  /** the capability word shown on the line */
  label: string;
  /** a deployment is working on this binding's target right now */
  live: boolean;
}

export interface MapModel {
  nodes: MapNode[];
  edges: MapEdge[];
  byId: Record<string, MapNode>;
  empty: boolean;
  /** nodes that differ from the baseline */
  proposed: number;
  /** names of nodes the environment still runs that the working manifest no longer has */
  removed: string[];
}

/** The manifest's own word for a kind, for the tight meta line of a tile (prose uses `nodeKindLabel`). */
const KIND_WORD: Record<NodeKind, string> = {
  web: "web",
  worker: "worker",
  cron: "cron",
  static: "static",
  postgres: "postgres",
  redis: "redis",
  object_store: "object store",
  queue: "queue",
  email: "email",
  route: "route",
};

/** The short word drawn on a binding. Publishing and consuming are both "queue"; the inspector spells out which. */
export const CAPABILITY_LABEL: Record<BindingCapability, string> = {
  sql: "sql",
  cache: "cache",
  blob: "blob",
  queue_publish: "queue",
  queue_consume: "queue",
  smtp: "smtp",
  http: "http",
};

export const OWNERSHIP_LABEL: Record<Ownership, string> = { managed: "Managed", referenced: "Referenced", external: "External" };

const HEALTH_WORDS: Record<HealthState, string> = {
  healthy: "healthy",
  degraded: "degraded",
  down: "down",
  unknown: "health unknown",
  not_deployed: "not deployed",
};

const differs = (label: string, before: string | number | boolean, after: string | number | boolean) => (before === after ? [] : [`${label} ${before} → ${after}`]);

/** How one node of `working` differs from `baseline`: new, changed, or not at all. */
export function nodeChange(working: Manifest, baseline: Baseline, nodeId: string): NodeChange | undefined {
  if (baseline === undefined) return undefined;
  const fresh: NodeChange = { kind: "new", fields: [] };
  const changed = (fields: string[]): NodeChange | undefined => (fields.length > 0 ? { kind: "changed", fields } : undefined);

  const service = working.services.find((s) => s.id === nodeId);
  if (service) {
    const before = baseline?.services.find((s) => s.id === nodeId);
    if (!before) return fresh;
    return changed([...differs("size", before.size, service.size), ...differs("replicas", before.replicas, service.replicas)]);
  }
  const resource = working.resources.find((r) => r.id === nodeId);
  if (resource) {
    const before = baseline?.resources.find((r) => r.id === nodeId);
    if (!before) return fresh;
    return changed(differs("size", before.size, resource.size));
  }
  const route = working.routes.find((r) => r.id === nodeId);
  if (route) {
    const before = baseline?.routes.find((r) => r.id === nodeId);
    if (!before) return fresh;
    return changed([...differs("host", before.host, route.host), ...differs("path", before.pathPrefix, route.pathPrefix), ...differs("TLS", before.tls ? "on" : "off", route.tls ? "on" : "off")]);
  }
  return undefined;
}

/**
 * A service's health as the map and the inspector state it. Undefined while
 * health has not been read. A service the environment has never been given is
 * "not deployed", not "unknown": we know exactly why nothing reports for it.
 */
export function serviceHealthState(serviceId: string, health: EnvironmentHealth | undefined, deployed: boolean, isNew: boolean): HealthState | undefined {
  if (!health) return undefined;
  if (!deployed) return "not_deployed";
  const reported = health.services.find((entry) => entry.serviceId === serviceId)?.state;
  return reported ?? (isNew ? "not_deployed" : "unknown");
}

export interface BuildMapInput {
  manifest: Manifest;
  baseline: Baseline;
  /** undefined while health has not been read, or when there is no environment */
  health: EnvironmentHealth | undefined;
  /** the selected environment has a deployed revision */
  deployed: boolean;
  /** node ids a running deployment step is working on */
  runningTargets: string[];
}

export function buildMapModel({ manifest, baseline, health, deployed, runningTargets }: BuildMapInput): MapModel {
  const nodes: MapNode[] = [];
  const say = (parts: (string | undefined | false)[]) => parts.filter(Boolean).join(", ");
  const changeWord = (change: NodeChange | undefined) => change && (change.kind === "new" ? "proposed, not deployed yet" : `proposed change, ${change.fields.join(", ")}`);
  const ownershipWord = (ownership: Ownership) => ownership !== "managed" && `${ownership}, not operated by Zenith`;

  for (const route of manifest.routes) {
    const change = nodeChange(manifest, baseline, route.id);
    nodes.push({
      id: route.id,
      tier: "route",
      kind: "route",
      name: route.host,
      meta: route.pathPrefix,
      figure: route.tls ? "TLS" : "no TLS",
      ownership: "managed",
      change,
      connections: [],
      label: say([`route ${route.host}`, `path ${route.pathPrefix}`, route.tls ? "TLS on" : "no TLS", changeWord(change)]),
    });
  }

  for (const service of manifest.services) {
    const change = nodeChange(manifest, baseline, service.id);
    const state = serviceHealthState(service.id, health, deployed, change?.kind === "new");
    nodes.push({
      id: service.id,
      tier: "service",
      kind: service.kind,
      name: service.name,
      meta: `${KIND_WORD[service.kind]} · ${service.size}`,
      figure: `×${service.replicas}`,
      ownership: service.ownership,
      health: state,
      change,
      connections: [],
      label: say([`service ${service.name}`, state && HEALTH_WORDS[state], `${KIND_WORD[service.kind]}, ${service.size}, ${service.replicas} ${service.replicas === 1 ? "replica" : "replicas"}`, ownershipWord(service.ownership), changeWord(change)]),
    });
  }

  for (const resource of manifest.resources) {
    const change = nodeChange(manifest, baseline, resource.id);
    nodes.push({
      id: resource.id,
      tier: "resource",
      kind: resource.kind,
      name: resource.name,
      meta: `${KIND_WORD[resource.kind]} · ${resource.size}`,
      ownership: resource.ownership,
      change,
      connections: [],
      label: say([`resource ${resource.name}`, `${KIND_WORD[resource.kind]}, ${resource.size}`, ownershipWord(resource.ownership), changeWord(change)]),
    });
  }

  const byId: Record<string, MapNode> = {};
  for (const node of nodes) byId[node.id] = node;

  // A binding whose end is missing from the manifest cannot be drawn truthfully, so it is not drawn.
  const edges: MapEdge[] = manifest.bindings
    .filter((binding) => binding.from !== binding.to && byId[binding.from] && byId[binding.to])
    .map((binding) => ({
      id: binding.id,
      from: binding.from,
      to: binding.to,
      capability: binding.capability,
      label: CAPABILITY_LABEL[binding.capability],
      live: runningTargets.includes(binding.to),
    }));

  // What each node is wired to, by name: the only way a screen reader hears the bindings.
  for (const edge of edges) {
    const from = byId[edge.from];
    const to = byId[edge.to];
    if (!from.connections.includes(to.name)) from.connections.push(to.name);
    if (!to.connections.includes(from.name)) to.connections.push(from.name);
  }

  const removed = baseline
    ? [...baseline.routes.map((r) => ({ id: r.id, name: r.host })), ...baseline.services, ...baseline.resources].filter((node) => !byId[node.id]).map((node) => node.name)
    : [];

  return { nodes, edges, byId, empty: nodes.length === 0, proposed: nodes.filter((node) => node.change).length, removed };
}
