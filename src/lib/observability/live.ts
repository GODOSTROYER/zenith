/**
 * Real logs, health and metrics of one deployed AWS environment, for the UI.
 *
 * The caller has already bound the environment to the signed-in workspace.
 * From there everything is derived on the server: the graph from the deployed
 * revision, native identifiers from Zenith's own observations, the connection
 * from the environment record. Nothing a request carries names a cloud
 * resource, so a request can narrow a read but not redirect it.
 *
 * Each read is one policy decision (`authorizeRead`), one session from the
 * credential broker with the OBSERVE role, and a bounded set of read calls.
 * Log sessions are narrowed further, to this environment's own log groups.
 *
 * An answer is data or a typed reason. Provider error text is never returned.
 *
 * Evidence level: `contract` (mocked SDK clients). No live cloud was read.
 */
import { CloudWatchLogsClient } from "@aws-sdk/client-cloudwatch-logs";
import type { CapabilityGrantClaims, Principal, Sql } from "@/lib/controlplane/types";
import type { AnyManifest, Environment } from "@/lib/domain/types";
import { CredentialDeniedError, type AwsConnectionConfig, type AwsSession, type CredentialBroker } from "@/lib/credentials/types";
import { environmentName, logGroupPrefixes } from "@/lib/credentials/aws";
import { cloudName } from "@/lib/providers/aws/drivers/shared";
import { logGroupNameFor } from "@/lib/providers/aws/drivers/data/cloudwatch-log-group";
import { expandManifest } from "@/lib/resources/expand";
import type { Observation, ResourceGraph, ResourceNode, RuntimeState } from "@/lib/resources/types";
import { DASHBOARD_METRICS, type DashboardMetric, type UnavailableObservation } from "@/lib/view/dashboard-observability";
import { signalUnavailable, type SignalCode, type SignalKind, type SignalUnavailable } from "@/lib/view/project-views-signals";
import { withLinkedDeadline } from "./abort";
import { awsErrorCode, readLogLine, readLogPage, type LogGroupTarget, type RuntimeLogLine, type RuntimeLogPage } from "./aws-log-pages";
import { readServiceMetrics, type MetricSample, type ServiceMetricRead } from "./aws-service-metrics";
import { awsContext, logGroupsOf } from "./sources/aws-resolve";
import { resourceHealth } from "./health";

export interface LiveRequest {
  workspaceId: string;
  principal: Principal;
  environment: Pick<Environment, "id" | "projectId" | "name" | "class" | "region" | "baseDomain" | "connectionId">;
  revisionId: string;
  manifest: AnyManifest;
}
export type LiveResult<T> = { ok: true; value: T; readAt: string } | { ok: false; reason: SignalUnavailable; readAt: string };

type ReadCapability = "logs.read" | "metrics.read" | "infrastructure.observe";
export interface LiveDeps {
  sql: Sql;
  credentials: CredentialBroker;
  /** the platform broker's read decision; `undefined` when policy says no */
  authorize(capability: ReadCapability, scope: { workspaceId: string; projectId: string; environmentId: string }, principal: Principal): Promise<CapabilityGrantClaims | undefined>;
  now?: () => number;
}

const PROVIDER = "AWS";
const READ_DEADLINE_MS = 20_000;
const WORKLOADS: ReadonlySet<string> = new Set(["container_service", "scheduled_job"]);
export class Refusal extends Error {
  constructor(readonly signal: SignalCode) { super(signal); }
}

/* -------------------------------- composition ------------------------------- */

interface Cached { until: number; value: Promise<LiveResult<unknown>> }
interface LiveState { deps?: Promise<LiveDeps>; override?: LiveDeps; cache: Map<string, Cached>; reads: Map<string, number[]> }
type G = typeof globalThis & { __zenithLiveSignals?: LiveState };
const state = (): LiveState => ((globalThis as G).__zenithLiveSignals ??= { cache: new Map(), reads: new Map() });

async function defaultDeps(): Promise<LiveDeps> {
  const [{ platformDb, platformDbConfigFromEnv }, { platformCredentialBroker }, { platformBroker }, { isBrokerError }] = await Promise.all([
    import("@/lib/controlplane/db"), import("@/lib/platform/credentials"), import("@/lib/capabilities/platform"), import("@/lib/capabilities/errors"),
  ]);
  if (platformDbConfigFromEnv().source === "default") throw new Refusal("platform_unavailable");
  const sql = await platformDb();
  return {
    sql,
    credentials: platformCredentialBroker(sql),
    async authorize(capability, scope, principal) {
      try {
        const read = await (await platformBroker()).authorizeRead({ capability, scope, input: {} }, principal, { audience: "worker", ctx: { via: "ui" } });
        return read.decision.outcome === "allow" ? read.claims : undefined;
      } catch (error) {
        if (isBrokerError(error) && ["policy_denied", "forbidden", "not_found"].includes(error.code)) return undefined;
        throw error;
      }
    },
  };
}
export function liveDeps(): Promise<LiveDeps> {
  const s = state();
  if (s.override) return Promise.resolve(s.override);
  return s.deps ??= defaultDeps().catch((error) => {
    delete s.deps;
    throw error instanceof Refusal ? error : new Refusal("platform_unavailable");
  });
}
/** Tests inject mocked ports here; `undefined` restores the default and clears the cache. */
export function setLiveDepsForTests(deps: LiveDeps | undefined): void {
  const s = state();
  s.override = deps; delete s.deps; s.cache.clear(); s.reads.clear();
}

/* ------------------------------- cache and rate ----------------------------- */

const CACHE_MAX = 500;
/** Uncached provider reads one environment may cause per minute in this process. */
export const READS_PER_MINUTE = 30;

/** Many viewers and tabs poll the same thing; they share one read, kept per person because policy is per person. */
async function shared<T>(kind: SignalKind, req: LiveRequest, query: unknown, ttlMs: number, read: (deps: LiveDeps) => Promise<T>): Promise<LiveResult<T>> {
  const s = state(), now = Date.now();
  const key = JSON.stringify([kind, req.workspaceId, req.principal.kind, req.principal.id, req.environment.id, req.environment.connectionId, req.revisionId, query]);
  const hit = s.cache.get(key);
  if (hit && hit.until > now) return hit.value as Promise<LiveResult<T>>;
  const refuse = (code: SignalCode): LiveResult<T> => ({ ok: false, reason: signalUnavailable(kind, code, PROVIDER), readAt: new Date().toISOString() });
  const recent = (s.reads.get(req.environment.id) ?? []).filter((t) => t > now - 60_000);
  if (recent.length >= READS_PER_MINUTE) return refuse("throttled");
  if (s.reads.size > CACHE_MAX) s.reads.clear();
  s.reads.set(req.environment.id, [...recent, now]);
  const value = (async (): Promise<LiveResult<T>> => {
    try { return { ok: true, value: await read(await liveDeps()), readAt: new Date().toISOString() }; }
    catch (error) { return refuse(codeOf(error)); }
  })();
  for (const [k, c] of s.cache) if (c.until <= now || s.cache.size >= CACHE_MAX) s.cache.delete(k);
  s.cache.set(key, { until: now + ttlMs, value });
  return value;
}

export function codeOf(error: unknown): SignalCode {
  if (error instanceof Refusal) return error.signal;
  if (error instanceof CredentialDeniedError) {
    switch (error.reason) {
      case "connection_revoked": case "connection_not_verified": case "connection_not_found": case "workspace_mismatch": return "connection_revoked";
      case "sts_failed": case "role_arn_invalid": case "role_account_mismatch": return "access_refused";
      case "grant_revoked": case "grant_invalid": case "purpose_capability_mismatch": return "not_permitted";
      default: return "failed";
    }
  }
  return awsErrorCode(error);
}

/* ---------------------------------- session --------------------------------- */

interface Opened { session: AwsSession; graph: ResourceGraph; observations: readonly Observation[]; signal: AbortSignal }
interface Prepared { graph: ResourceGraph; observations: readonly Observation[]; config: AwsConnectionConfig }

type Scope = Pick<LiveRequest, "workspaceId" | "principal"> & { environment: Pick<LiveRequest["environment"], "id" | "projectId" | "connectionId"> };

/** The policy decision for exactly this environment. Throws `not_permitted` when policy says no. */
export async function decideRead(deps: LiveDeps, req: Scope, capability: ReadCapability): Promise<CapabilityGrantClaims> {
  const { environment: env, workspaceId } = req;
  const claims = await deps.authorize(capability, { workspaceId, projectId: env.projectId, environmentId: env.id }, req.principal);
  if (!claims || claims.ws !== workspaceId || claims.proj !== env.projectId || claims.env !== env.id || claims.cap !== capability) throw new Refusal("not_permitted");
  return claims;
}

/**
 * One policy decision, one verified connection of this workspace, one observe-role session. `prepare` sees the
 * connection before the session opens and may return the policy that narrows it.
 */
export async function observeSession<T>(deps: LiveDeps, req: Scope, capability: ReadCapability, region: string, prepare: (config: AwsConnectionConfig) => Promise<Record<string, unknown> | undefined>, fn: (session: AwsSession, signal: AbortSignal) => Promise<T>): Promise<T> {
  const { createConnectionsPort } = await import("@/lib/execution/platform");
  const { environment: env, workspaceId } = req;
  const claims = await decideRead(deps, req, capability);
  // Never falls through to another connection: a revoked one resolves to nothing.
  const connection = await createConnectionsPort(deps.sql).resolve({ workspaceId, connectionId: env.connectionId });
  if (!connection || connection.workspaceId !== workspaceId || connection.status !== "verified") throw new Refusal("connection_revoked");
  const { config } = connection;
  if (config.provider !== "aws") throw new Refusal("provider_unsupported");
  const sessionPolicy = await prepare(config);
  return withLinkedDeadline(undefined, READ_DEADLINE_MS, (signal) =>
    deps.credentials.withSession({ connectionId: connection.id, grant: claims, purpose: "observe", ...(sessionPolicy ? { sessionPolicy } : {}) }, async (session) => {
      if (session.provider !== "aws" || session.accountId !== config.accountId) throw new Refusal("connection_revoked");
      // One region, and no way to hand the credentials to a child process.
      const regional: AwsSession = { provider: "aws", accountId: session.accountId, region, expiresAt: session.expiresAt, transport: session.transport,
        client: (ctor, over) => session.client(ctor, { region, ...over }), childProcessEnv: () => ({}) };
      return fn(regional, signal);
    }));
}

async function withObserveSession<T>(deps: LiveDeps, req: LiveRequest, capability: ReadCapability, narrow: ((p: Prepared) => Record<string, unknown>) | undefined, fn: (o: Opened) => Promise<T>): Promise<T> {
  const { repos } = await import("@/lib/controlplane/db");
  const { environment: env, workspaceId } = req;
  let known!: Pick<Prepared, "graph" | "observations">;
  return observeSession(deps, req, capability, env.region, async (config) => {
    const graph = expandManifest(req.manifest, { id: env.id, name: env.name, class: env.class, provider: "aws", region: env.region, baseDomain: env.baseDomain });
    known = { graph, observations: await repos.observations.latestObservationsByEnvironment(deps.sql, workspaceId, env.id) };
    return narrow?.({ ...known, config });
  }, (session, signal) => fn({ session, ...known, signal }));
}

/** The deployed node a product service became. */
export function workloadsOf(graph: ResourceGraph): Map<string, ResourceNode> {
  const out = new Map<string, ResourceNode>();
  for (const node of graph.nodes)
    if (WORKLOADS.has(node.kind) && node.provider === "aws" && node.ownership === "managed") for (const id of node.origin) if (!out.has(id)) out.set(id, node);
  return out;
}

/* ------------------------------------ logs ---------------------------------- */

/** Log groups Zenith creates for this environment, by name. Anything else in a record is not read. */
export function ownsLogGroup(environmentId: string, group: string): boolean {
  const compiled = `/zenith/${cloudName(environmentName(environmentId), "x", 200).replace(/x(?:-[0-9a-f]{6})?$/, "")}`;
  return [compiled, ...logGroupPrefixes(environmentId)].some((prefix) => group.startsWith(prefix) && group.length > prefix.length);
}

export function logTargets(req: Pick<LiveRequest, "environment">, p: Pick<Prepared, "graph" | "observations">, services: readonly string[]): LogGroupTarget[] {
  const ctx = awsContext(p.graph, p.observations), nodes = workloadsOf(p.graph), out: LogGroupTarget[] = [];
  for (const serviceId of services) {
    const node = nodes.get(serviceId);
    if (!node) continue;
    // What a driver read back first; otherwise the name Zenith's own compiler gave the service's log group.
    const read = logGroupsOf(ctx, node);
    const neighbour = p.graph.nodes.find((n) => n.kind === "log_group" && n.ownership === "managed" && node.dependsOn.includes(n.address));
    const names = read.ok ? read.value : neighbour ? [logGroupNameFor({ namePrefix: environmentName(req.environment.id) }, neighbour.address)] : [];
    const group = names.find((name) => ownsLogGroup(req.environment.id, name));
    if (group) out.push({ serviceId, group });
  }
  return out;
}

/** Read two log actions on exactly these groups. The connection's observe role stays the ceiling. */
export function logSessionPolicy(config: Pick<AwsConnectionConfig, "accountId">, region: string, groups: readonly string[]): Record<string, unknown> {
  return { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: ["logs:FilterLogEvents", "logs:GetLogEvents"],
    Resource: [...new Set(groups)].map((g) => `arn:aws:logs:${region}:${config.accountId}:log-group:${g}:*`) }] };
}

export const LIVE_LOG_PAGE = 100;
const MAX_LOG_SERVICES = 10;
export interface LiveLogsQuery {
  services: readonly string[];
  /** ISO; the server decides the oldest instant it will read */
  from: number;
  warnOnly?: boolean;
  cursor?: string;
  entry?: string;
}
export type LiveLogs = RuntimeLogPage & { entry: RuntimeLogLine | null };

export function liveLogs(req: LiveRequest, query: LiveLogsQuery): Promise<LiveResult<LiveLogs>> {
  return shared("logs", req, query, 10_000, async (deps) => {
    const services = query.services.slice(0, MAX_LOG_SERVICES);
    let targets: LogGroupTarget[] = [], untold: RuntimeLogPage["failed"] = [];
    return withObserveSession(deps, req, "logs.read", (p) => {
      targets = logTargets(req, p, services);
      if (!targets.length) throw new Refusal("not_recorded");
      // Deployed as a workload, but with no log group this environment owns, or past the per-read limit: say so by name.
      const nodes = workloadsOf(p.graph);
      untold = query.services.filter((id) => nodes.has(id) && !targets.some((t) => t.serviceId === id)).map((serviceId) => ({ serviceId, code: services.includes(serviceId) ? "not_recorded" : "too_many" }));
      return logSessionPolicy(p.config, req.environment.region, targets.map((t) => t.group));
    }, async ({ session, signal }) => {
      const client = session.client(CloudWatchLogsClient), now = deps.now?.() ?? Date.now();
      const range = { from: query.from, to: now };
      const entry = query.entry ? await readLogLine(client, targets, query.entry, range, signal) : null;
      const page = query.entry ? { lines: [], nextCursor: null, failed: [] }
        : await readLogPage(client, { targets, ...range, limit: LIVE_LOG_PAGE, warnOnly: query.warnOnly, cursor: query.cursor }, signal);
      const unread = page.failed[0];
      if (unread && page.failed.length === targets.length) throw new Refusal(unread.code);
      return { ...page, failed: [...page.failed, ...untold], entry };
    });
  });
}

/* ----------------------------------- health --------------------------------- */

export interface LiveServiceHealth {
  status: "ok" | "degraded";
  replicasReady: number;
  replicasDesired: number;
  reason: string;
  observedAt: string;
}
export interface LiveHealth {
  services: Record<string, LiveServiceHealth>;
  /** deployed services with no answer, each with its own reason */
  unknown: Record<string, SignalUnavailable>;
}

const WORDS: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^no_running_tasks$/, () => "No task is running."],
  [/^scaled_to_zero$/, () => "It is scaled to zero."],
  [/^deployment_failed$/, () => "The last ECS rollout failed."],
  [/^deployment_in_progress$/, () => "An ECS rollout is in progress."],
  [/^image_pull_failed$/, () => "ECS could not pull the image."],
  [/^target_unhealthy:(\d+)$/, (m) => `${m[1]} load balancer target${m[1] === "1" ? "" : "s"} failing the health check.`],
  [/^task_stopped:OutOfMemory$/, () => "A task ran out of memory in the last 30 minutes."],
  [/^task_stopped:/, () => "A task stopped unexpectedly in the last 30 minutes."],
  [/^stopped_tasks_read_failed:/, () => "Recently stopped tasks could not be read."],
];
function healthReason(s: RuntimeState): string {
  const said = s.signals.flatMap((signal) => { for (const [re, word] of WORDS) { const m = re.exec(signal); if (m) return [word(m)]; } return []; });
  const running = s.counts.running ?? 0, desired = s.counts.desired ?? 0;
  const checked = s.counts.targets_healthy !== undefined ? ` ${s.counts.targets_healthy} pass${s.counts.targets_healthy === 1 ? "es" : ""} the load balancer check.` : " No load balancer check exists for it.";
  return [`${running} of ${desired} task${desired === 1 ? "" : "s"} running in ECS.${checked}`, ...new Set(said)].join(" ");
}
function unknownCode(signals: readonly string[]): SignalCode {
  const text = signals.join(" ");
  if (/identifier_unresolved/.test(text)) return "not_recorded";
  if (/not_found/.test(text)) return "source_missing";
  const failed = /read_failed:([A-Za-z0-9_.]+)/.exec(text);
  if (!failed) return "failed";
  const error = new Error(); error.name = failed[1];
  return awsErrorCode(error);
}

export function liveHealth(req: LiveRequest, services: readonly string[]): Promise<LiveResult<LiveHealth>> {
  return shared("health", req, services, 20_000, (deps) => withObserveSession(deps, req, "infrastructure.observe", undefined, async ({ session, graph, observations, signal }) => {
    const nodes = workloadsOf(graph), out: LiveHealth = { services: {}, unknown: {} };
    const wanted = services.flatMap((id) => { const node = nodes.get(id); return node ? [{ id, node }] : []; });
    const checkable = wanted.filter((w) => w.node.kind === "container_service");
    for (const w of wanted) if (w.node.kind !== "container_service") out.unknown[w.id] = signalUnavailable("health", "provider_unsupported", "scheduled tasks on AWS");
    if (!checkable.length) return out;
    const states = await resourceHealth({ workspaceId: req.workspaceId, projectId: req.environment.projectId, environmentId: req.environment.id, addresses: checkable.map((w) => w.node.address) },
      graph, { aws: session, observations, signal, ...(deps.now ? { now: () => new Date(deps.now!()) } : {}) });
    const codes: SignalCode[] = [];
    for (const { id, node } of checkable) {
      const s = states.find((x) => x.address === node.address);
      if (!s || s.health === "unknown" || s.simulated) {
        const code = unknownCode(s?.signals ?? []);
        codes.push(code);
        out.unknown[id] = signalUnavailable("health", code, PROVIDER);
      } else out.services[id] = { status: s.health === "healthy" ? "ok" : "degraded", replicasReady: s.counts.targets_healthy !== undefined ? Math.min(s.counts.targets_healthy, s.counts.running ?? 0) : s.counts.running ?? 0,
        replicasDesired: s.counts.desired ?? 0, reason: healthReason(s), observedAt: s.observedAt };
    }
    if (!Object.keys(out.services).length && codes.length === wanted.length && codes.every((c) => c === codes[0])) throw new Refusal(codes[0]);
    return out;
  }));
}

/* ----------------------------------- metrics -------------------------------- */

export interface LiveMetrics { samples: MetricSample[]; states: Map<string, UnavailableObservation>; note: SignalUnavailable | null }
export const metricStateKey = (serviceId: string, metric: DashboardMetric) => JSON.stringify([serviceId, metric]);

export function observationStateOf(code: SignalCode): UnavailableObservation {
  switch (code) {
    case "no_data_yet": return "missing";
    case "access_refused": case "connection_revoked": case "not_permitted": return "forbidden";
    case "failed": case "throttled": return "failed";
    default: return "unconfigured";
  }
}

export function liveMetrics(req: LiveRequest, services: readonly string[], rangeMs: number): Promise<LiveResult<LiveMetrics>> {
  return shared("metrics", req, [services, rangeMs], 60_000, (deps) => withObserveSession(deps, req, "metrics.read", undefined, async ({ session, graph, observations, signal }) => {
    const nodes = workloadsOf(graph);
    const read: ServiceMetricRead = await readServiceMetrics(session, graph, observations, services.flatMap((id) => { const node = nodes.get(id); return node ? [{ serviceId: id, node }] : []; }), rangeMs, deps.now?.() ?? Date.now(), signal);
    const states = new Map<string, UnavailableObservation>();
    for (const id of services) for (const metric of DASHBOARD_METRICS) {
      const code = read.codes.get(id)?.[metric] ?? (nodes.has(id) ? undefined : "not_recorded");
      if (code) states.set(metricStateKey(id, metric), observationStateOf(code));
    }
    return { samples: read.samples, states, note: null };
  }));
}
