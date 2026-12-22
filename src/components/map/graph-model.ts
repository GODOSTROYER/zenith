/**
 * What the map draws, derived from the working manifest, the pending changeset,
 * the health payload and the environment's newest deployment outputs. Pure: no
 * hooks, no React — the component memoises a call to `buildGraph` on the keys
 * below, so the graph is rebuilt when the system changes and not when a node is
 * selected, focused or hovered.
 *
 * Routes fold into services (screen 05): a route bound to exactly one service
 * is not drawn as a node — its host is the service card's address line, its
 * binding edge is dropped, and the route itself stays available to panels in
 * `GraphModel.routesByService`. A route bound to no service or to several
 * stays a node of its own.
 */
import type { ChangeItem, AnyManifest, Environment, Output, Route } from "@/lib/domain/types";
import { v1View } from "@/lib/resources/upgrade";
import { nodeMonthlyCostUsd } from "@/lib/cost/pricing";
import { nodeAddress, serviceKind, serviceStatus, type ServiceStatusView } from "@/lib/view";
import type { ServiceMarkKind } from "@/lib/view/mark-kinds";
import type { DotStatus } from "@/components/ui/status-dot";
import type { BindingEdge } from "./edges";
import type { Stratum } from "./layout";
import type { MapNodeData, NodeMeta } from "./nodes";

/** GET /api/health/:environmentId, as much of it as the map reads. */
export interface HealthPayload {
  simulated: boolean;
  services: Record<
    string,
    { status: "ok" | "degraded"; replicasReady: number; replicasDesired: number; latencyMs: number; reason?: string }
  >;
}

/** Bindings are edges, not nodes — they ghost as edges further down. */
const STRATUM_OF: Record<ChangeItem["nodeType"], Stratum | null> = {
  route: "route",
  service: "service",
  resource: "resource",
  binding: null,
  manifest: null,
};

export interface RawNode {
  id: string;
  stratum: Stratum;
  data: MapNodeData;
}

export interface GraphModel {
  allRaw: RawNode[];
  allEdges: BindingEdge[];
  empty: boolean;
  /**
   * Routes folded into a service card (bound to exactly that one service),
   * keyed by service id, custom domains before Zenith-managed ones. Panels
   * (domains, service) read these; the map does not draw them as nodes.
   */
  routesByService: Record<string, Route[]>;
}

type ChangesetLike = { items: ChangeItem[]; cost?: { perNodeMonthlyUsd?: Record<string, number> } } | undefined;

export interface BuildGraphInput {
  manifest: AnyManifest;
  /** Exact configuration currently deployed to this environment. */
  deployedManifest?: AnyManifest | null;
  changeset: ChangesetLike;
  health: HealthPayload | undefined;
  /** Whether anything is deployed here. Ignored when `environment` is given. */
  deployed: boolean;
  liveTargets: string[];
  /** The selected environment; its `deployedRevisionId` drives Not deployed / Planned. */
  environment?: Pick<Environment, "deployedRevisionId"> | null;
  /** Outputs of the environment's newest deployment: provider hosts and connection addresses. */
  outputs?: readonly Output[] | null;
  /**
   * Display name of the environment's hosting provider when it is not Zenith
   * itself ("AWS"). Managed nodes then show it as their right-hand meta
   * instead of replicas (component sheet, row 2).
   */
  hostingLabel?: string | null;
}

/* --------------------------------- keys ---------------------------------- */

/**
 * Only what the map actually draws. Stringifying the whole manifest on every
 * render also hashed env vars, secret refs and resource config — none of which
 * the map reads — and the poll hands us a fresh object every 5s.
 */
export function manifestKey(m: AnyManifest): string {
  const src = (s: AnyManifest["services"][number]) =>
    s.source.type === "git" ? `g:${s.source.repo}:${s.source.contextDir ?? ""}` : s.source.type === "image" ? `i:${s.source.image}` : `b:${s.source.blueprint}`;
  return [
    ...m.routes.map((r) => `R${r.id}:${r.host}:${r.pathPrefix}:${r.tls}:${r.managedDns}`),
    ...m.services.map(
      (s) => `S${s.id}:${s.name}:${s.kind}:${s.size}:${s.replicas}:${s.schedule ?? ""}:${s.ownership}:${src(s)}`
    ),
    ...m.resources.map((r) => `D${r.id}:${r.name}:${r.kind}:${r.size}:${r.ownership}`),
    ...m.bindings.map((b) => `B${b.id}:${b.from}>${b.to}:${b.capability}:${b.note ?? ""}`),
  ].join("|");
}

export function diffKey(changeset: ChangesetLike): string {
  return JSON.stringify([
    changeset?.items.map((i) => [i.nodeId, i.op, i.nodeType, i.nodeName, i.costDeltaUsd, i.fields ?? null]) ?? [],
    changeset?.cost?.perNodeMonthlyUsd ?? null,
  ]);
}

/**
 * Status and replica counts only. latencyMs is reseeded every 10 seconds by
 * the log simulator, and folding it in here re-laid-out the whole graph on
 * that timer — visible jitter for a number that belongs on Observe.
 */
export function healthKey(health: HealthPayload | undefined): string {
  return `${health?.simulated ?? "unknown"}:` + Object.entries(health?.services ?? {})
    .map(([id, h]) => `${id}:${h.status}:${h.replicasReady}/${h.replicasDesired}:${h.reason ?? ""}`)
    .join("|");
}

/** The outputs the cards read (provider hosts, connection addresses). */
export function outputsKey(outputs: readonly Output[] | null | undefined): string {
  return (outputs ?? [])
    .filter((o) => o.targetId && o.kind !== "text")
    .map((o) => `${o.targetId}:${o.kind}:${o.value}:${o.simulated === true}`)
    .join("|");
}

/** Everything else `buildGraph` reads besides the manifest, changeset and health. */
export function contextKey(input: Pick<BuildGraphInput, "environment" | "deployed" | "hostingLabel" | "outputs">): string {
  const env = input.environment === undefined ? `d:${input.deployed}` : `e:${input.environment?.deployedRevisionId ?? ""}`;
  return `${env}|${input.hostingLabel ?? ""}|${outputsKey(input.outputs)}`;
}

/* ------------------------------ route folding ------------------------------ */

/**
 * Route id → the services it serves (http bindings route → service), for
 * every route in the manifest. Exported for panels that need the same rule.
 */
export function routeTargets(m: AnyManifest): Map<string, string[]> {
  const services = new Set(m.services.map((s) => s.id));
  const out = new Map<string, string[]>(m.routes.map((r) => [r.id, []]));
  for (const b of m.bindings) {
    const list = out.get(b.from);
    if (!list || b.capability !== "http" || !services.has(b.to) || list.includes(b.to)) continue;
    list.push(b.to);
  }
  return out;
}

/** Routes bound to exactly one service, keyed by that service (custom hosts first). */
export function routesByService(m: AnyManifest): Record<string, Route[]> {
  const out: Record<string, Route[]> = {};
  for (const [routeId, targets] of routeTargets(m)) {
    if (targets.length !== 1) continue;
    const route = m.routes.find((r) => r.id === routeId)!;
    (out[targets[0]] ??= []).push(route);
  }
  for (const list of Object.values(out)) list.sort((a, b) => Number(a.managedDns) - Number(b.managedDns));
  return out;
}

/* ------------------------------ change lines ------------------------------ */

const show = (v: unknown) => (typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : "…");

/** The one-line change a staged update makes ("Scaling 3 → 4 replicas"), or a generic line. */
export function changeLine(item: Pick<ChangeItem, "fields">): string {
  const fields = item.fields ?? [];
  if (fields.length === 1) {
    const [{ field, before, after }] = fields;
    if (field === "replicas") return `Scaling ${show(before)} → ${show(after)} replicas`;
    if (field === "size") return `Resizing ${show(before)} → ${show(after)}`;
    if (field === "schedule") return `Schedule ${show(before)} → ${show(after)}`;
    return `${field.replace(/[._]/g, " ")} changed`;
  }
  if (fields.length > 1) return `${fields.length} settings changed`;
  return "Changed since the last deploy";
}

/* -------------------------------- the graph -------------------------------- */

const DOT_OF: Record<ServiceStatusView["tone"], DotStatus> = {
  ok: "ok",
  warn: "warn",
  err: "err",
  info: "info",
  idle: "idle",
};

/** The status view, flattened onto the legacy `health` / `healthLabel` fields as well. */
function statusFields(view: ServiceStatusView): Pick<MapNodeData, "status" | "health" | "healthLabel"> {
  const detail = [view.replicas, view.reason].filter(Boolean).join(" — ");
  return {
    status: view,
    health: DOT_OF[view.tone],
    healthLabel: `${view.simulated ? "Simulated health: " : ""}${view.label}${detail ? ` (${detail})` : ""}`,
  };
}

export function buildGraph({
  manifest: m,
  deployedManifest,
  changeset,
  health,
  deployed,
  liveTargets,
  environment,
  outputs,
  hostingLabel,
}: BuildGraphInput): GraphModel {
  const costView = v1View(m);
  // Catalog figures for this environment's provider/region come with the
  // server-priced changeset; the flat table only covers nodes it has not
  // priced yet (an unsaved edit).
  const priced = changeset?.cost?.perNodeMonthlyUsd;
  const nodeCost = (id: string): number => priced?.[id] ?? nodeMonthlyCostUsd(costView, id);
  const itemOf = new Map<string, ChangeItem>();
  for (const i of changeset?.items ?? []) itemOf.set(i.nodeId, i);
  const diffOp = (id: string) => itemOf.get(id)?.op;
  // Old callers pass only `deployed`; a stand-in revision id says the same thing.
  const env: Pick<Environment, "deployedRevisionId"> | undefined =
    environment !== undefined ? (environment ?? undefined) : { deployedRevisionId: deployed ? "deployed" : undefined };
  const outs = outputs ?? undefined;

  const targetsOf = routeTargets(m);
  const folded = new Set([...targetsOf].filter(([, t]) => t.length === 1).map(([id]) => id));
  const byService = routesByService(m);

  const linkedMeta = (ownership: string | undefined): NodeMeta | undefined =>
    ownership === "referenced" || ownership === "external" ? { kind: "direct" } : undefined;
  const hostMeta: NodeMeta | undefined = hostingLabel ? { kind: "provider", label: hostingLabel } : undefined;
  const changedFor = (id: string) => {
    const item = itemOf.get(id);
    return item?.op === "update" ? changeLine(item) : undefined;
  };

  const raw: RawNode[] = [];

  for (const r of m.routes) {
    if (folded.has(r.id)) continue;
    const path = r.pathPrefix && r.pathPrefix !== "/" ? r.pathPrefix : "";
    raw.push({
      id: r.id,
      stratum: "route",
      data: {
        name: r.host,
        stratum: "route",
        kind: "route",
        mark: "web",
        // The name is the host already; the sub-line says why it is drawn on its own.
        sub: `${path ? `${path} · ` : ""}${(targetsOf.get(r.id)?.length ?? 0) === 0 ? "not routed to a service" : "routes to several services"}`,
        meta: { kind: "text", text: r.tls ? "TLS" : "No TLS" },
        costUsd: nodeCost(r.id),
        tls: r.tls,
        diff: diffOp(r.id),
        changed: changedFor(r.id),
        live: liveTargets.includes(r.id),
      },
    });
  }

  for (const s of m.services) {
    const sub =
      s.kind === "cron"
        ? (s.schedule ?? "no schedule")
        : s.kind === "static"
          ? "prebuilt files"
          : `${s.size} × ${s.replicas}`;
    const kind = serviceKind(s, m);
    const address = nodeAddress(m, s.id, outs);
    const status = serviceStatus({
      node: s,
      nodeType: "service",
      environment: env,
      deployedManifest,
      pendingOp: diffOp(s.id),
      health,
    });
    const meta: NodeMeta | undefined =
      linkedMeta(s.ownership) ??
      hostMeta ??
      (s.kind === "static" ? undefined : s.kind === "cron" ? { kind: "text", text: s.schedule ?? "no schedule" } : { kind: "replicas", count: s.replicas });
    raw.push({
      id: s.id,
      stratum: "service",
      data: {
        name: s.name,
        stratum: "service",
        kind: s.kind,
        mark: kind.mark,
        roleLabel: kind.label,
        address: address?.text,
        addressSimulated: address?.simulated,
        addressState: address?.addressState,
        meta,
        sub,
        routeIds: byService[s.id]?.map((r) => r.id),
        costUsd: nodeCost(s.id),
        ownership: s.ownership,
        diff: diffOp(s.id),
        changed: changedFor(s.id),
        live: liveTargets.includes(s.id) || (byService[s.id] ?? []).some((r) => liveTargets.includes(r.id)),
        ...statusFields(status),
      },
    });
  }

  for (const r of m.resources) {
    const kind = serviceKind(r, m);
    const address = nodeAddress(m, r.id, outs);
    const status = serviceStatus({
      node: r,
      nodeType: "resource",
      environment: env,
      deployedManifest,
      pendingOp: diffOp(r.id),
      health,
    });
    raw.push({
      id: r.id,
      stratum: "resource",
      data: {
        name: r.name,
        stratum: "resource",
        kind: r.kind,
        mark: kind.mark,
        roleLabel: kind.label,
        address: address?.text,
        addressSimulated: address?.simulated,
        addressState: address?.addressState,
        meta: linkedMeta(r.ownership) ?? hostMeta ?? { kind: "replicas", count: 1 },
        sub: r.ownership === "managed" ? r.size : `${r.size} · ${r.ownership}`,
        costUsd: nodeCost(r.id),
        ownership: r.ownership,
        diff: diffOp(r.id),
        changed: changedFor(r.id),
        live: liveTargets.includes(r.id),
        ...statusFields(status),
      },
    });
  }

  // Things this environment still runs that the working copy no longer has.
  for (const item of changeset?.items ?? []) {
    if (item.op !== "delete") continue;
    const stratum = STRATUM_OF[item.nodeType];
    if (!stratum) continue;
    const old =
      deployedManifest?.services.find((s) => s.id === item.nodeId) ??
      deployedManifest?.resources.find((r) => r.id === item.nodeId);
    const mark: ServiceMarkKind = stratum === "route" ? "web" : old ? serviceKind(old, deployedManifest ?? undefined).mark : "unknown";
    raw.push({
      id: item.nodeId,
      stratum,
      data: {
        name: item.nodeName,
        stratum,
        kind: item.nodeType,
        mark,
        sub: "removed on next deploy",
        costUsd: -item.costDeltaUsd,
        diff: "delete",
      },
    });
  }

  const known = new Set(raw.map((n) => n.id));
  const edgeDefs: BindingEdge[] = m.bindings
    .filter((b) => known.has(b.from) && known.has(b.to))
    .map((b) => ({
      id: b.id,
      source: b.from,
      target: b.to,
      type: "binding" as const,
      data: {
        capability: b.capability,
        note: b.note,
        live: liveTargets.includes(b.to),
        diff: diffOp(b.id) === "create" ? ("create" as const) : undefined,
      },
    }));

  // A display name is not an identity and may differ between revisions.
  // Removed bindings retain their exact deployed endpoints.
  const deployedBindings = new Map(deployedManifest?.bindings.map((b) => [b.id, b]));
  for (const item of changeset?.items ?? []) {
    if (item.op !== "delete" || item.nodeType !== "binding") continue;
    const binding = deployedBindings.get(item.nodeId);
    if (!binding || !known.has(binding.from) || !known.has(binding.to)) continue;
    edgeDefs.push({
      id: item.nodeId,
      source: binding.from,
      target: binding.to,
      type: "binding",
      data: { capability: binding.capability, note: item.explanation, diff: "delete" },
    });
  }

  // What each node is wired to, by name — the only way a screen reader can
  // hear the bindings at all.
  const nameOfNode = new Map(raw.map((n) => [n.id, n.data.name]));
  for (const n of raw) {
    const peers = edgeDefs
      .filter((e) => e.source === n.id || e.target === n.id)
      .map((e) => nameOfNode.get(e.source === n.id ? e.target : e.source))
      .filter((x): x is string => Boolean(x));
    n.data.connections = [...new Set(peers)];
  }

  return {
    allRaw: raw,
    allEdges: edgeDefs,
    empty: raw.length === 0,
    routesByService: byService,
  };
}
