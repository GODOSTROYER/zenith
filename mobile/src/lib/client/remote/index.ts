/**
 * RemoteClient — `ZenithClient` over HTTP against a real Zenith server (the
 * Next.js app this repository's root holds).
 *
 * Every method below names the endpoint it uses. Reads are the server's REST
 * routes; writes go through the one mutation endpoint, `POST
 * /api/actions/:actionId` with `{ input, mode: "plan" | "execute", scope,
 * idempotencyKey }`. Where the server has no HTTP equivalent the method throws
 * `UnsupportedError` and the screen says so — nothing is made up here.
 *
 * Auth. A local-mode server (Supabase not configured) has an open API with one
 * demo admin, and is fully supported. With sign-in enabled the product API is
 * gated on the browser's Supabase session cookie; the only bearer credentials
 * the server issues (`za_…`, through `/api/agent/link`) are scoped to the agent
 * and `/api/platform/v1` surfaces, not to these routes. So there is no
 * supported sign-in for a phone yet: `probeServer` says so, and a 401 surfaces
 * as a `ZenithError` with that fix. Requests still send `credentials:
 * "include"`, so a web build served from the server's own origin rides the
 * browser session.
 *
 * Files: `transport` (fetch, timeouts, error envelope, ETags) · `sse` (stream
 * parsing) · `streams` (deployment events, log tail) · `adapters` (wire →
 * view models) · `domain` (the pure diff and price table the web runs in the browser).
 */
import { fetch as expoFetch } from "expo/fetch";

import { UnsupportedError, ZenithError, type AuditScope, type ServicePatch, type ZenithClient } from "../contract";
import {
  dataString,
  hydrateRevision,
  parseApprovalId,
  providerOf,
  refusal,
  toApprovals,
  toBootstrap,
  toCostEstimate,
  toDeployPlan,
  toHealth,
  toManifest,
  toPlanSteps,
  toProject,
  toRevision,
  toSecretRefs,
  type RevisionMeta,
  type WireActionPlan,
  type WireActionResult,
  type WireBootstrap,
  type WireDeployment,
  type WireHealth,
  type WireProjectPayload,
  type WireRevision,
  type WireSecrets,
  type WireStepPlan,
} from "./adapters";
import { diffManifests, emptyManifest, monthlyCostUsd } from "./domain";
import { tailLogs, watchDeployment } from "./streams";
import { hostOf, normalizeServerUrl, SIGN_IN_FIX, Transport } from "./transport";
import type {
  AlertEvent,
  AlertRule,
  AuditEvent,
  CostEstimate,
  Deployment,
  Environment,
  Manifest,
  NavigatorRun,
  Revision,
  ServerProbe,
} from "@/lib/types";

export { normalizeServerUrl } from "./transport";

/** Revisions hydrated with their manifest for a project payload: the newest few, plus whatever is deployed. */
const PROJECT_REVISIONS = 12;
/** One page of revision history (the server's default page). */
const REVISION_PAGE = 50;
const REVISION_CACHE_MAX = 400;

const enc = encodeURIComponent;

/** Scope an action runs in; the server resolves project and environment from it when the input leaves them out. */
interface ActionScope {
  projectId?: string;
  environmentId?: string;
}

/** `fn` over `items`, at most `limit` at a time, results in input order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      out[index] = await fn(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

const newIdempotencyKey = () => `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

export function createRemoteClient(options: { baseUrl: string }): ZenithClient {
  const http = new Transport(options.baseUrl);

  /* ------------------------------ shared reads ------------------------------ */

  /** GET /api/bootstrap — conditional (ETag), and shared by every method that needs the workspace's shape. */
  const readBootstrap = () => http.get<WireBootstrap>("/api/bootstrap");

  /** GET /api/projects/:id[?env=] — project, environments, revision metadata, findings, changesets. Conditional (ETag). */
  const readProject = (projectId: string, environmentId?: string) =>
    http.get<WireProjectPayload>(`/api/projects/${enc(projectId)}${environmentId ? `?env=${enc(environmentId)}` : ""}`);

  /** GET /api/deployments/:id */
  const readDeployment = async (deploymentId: string) => (await http.get<{ deployment: WireDeployment }>(`/api/deployments/${enc(deploymentId)}`)).deployment;

  /**
   * GET /api/revisions/:id — the only payload with a revision's manifest.
   * A manifest never changes once the revision exists, so it is fetched once
   * per session; list rows supply the fields that do move (`deployedTo`).
   */
  const revisionCache = new Map<string, Promise<WireRevision>>();
  const readRevision = (revisionId: string): Promise<WireRevision> => {
    const cached = revisionCache.get(revisionId);
    if (cached) return cached;
    const read = http.get<{ revision: WireRevision }>(`/api/revisions/${enc(revisionId)}`).then((r) => r.revision);
    revisionCache.set(revisionId, read);
    read.catch(() => {
      if (revisionCache.get(revisionId) === read) revisionCache.delete(revisionId);
    });
    if (revisionCache.size > REVISION_CACHE_MAX) revisionCache.delete(revisionCache.keys().next().value as string);
    return read;
  };

  const deployedManifest = async (environment: Environment): Promise<Manifest | undefined> =>
    environment.deployedRevisionId ? toManifest((await readRevision(environment.deployedRevisionId)).manifest) : undefined;

  /** Revision list rows → full `Revision`s. List payloads are metadata only, so each manifest is its own (cached) read. */
  const hydrate = (metas: RevisionMeta[]): Promise<Revision[]> => mapLimit(metas, 6, async (meta) => hydrateRevision(meta, await readRevision(meta.id)));

  /** An environment and the bootstrap it came from (for its connection's provider). */
  const environmentOf = async (environmentId: string): Promise<{ boot: WireBootstrap; environment: Environment }> => {
    const boot = await readBootstrap();
    const environment = boot.environments.find((e) => e.id === environmentId);
    if (!environment) throw new ZenithError(`Environment "${environmentId}" was not found.`, 404, "Pick an environment from the project, or pull to refresh.");
    return { boot, environment };
  };

  /* -------------------------------- actions --------------------------------- */

  /** POST /api/actions/:actionId { mode: "plan" } — read-only; says what execute would do, and `blocked` when it would refuse. */
  const plan = async (actionId: string, input: unknown, scope?: ActionScope): Promise<WireActionPlan> => {
    const { plan: planned } = await http.post<{ plan?: WireActionPlan }>(`/api/actions/${enc(actionId)}`, { input, mode: "plan", scope });
    if (!planned) throw new ZenithError(`${http.host} did not return a plan for ${actionId}.`, 502, "Retry; if it keeps happening the server may be an incompatible version.");
    return planned;
  };

  /** POST /api/actions/:actionId { mode: "execute" } — a refusal (`ok: false`) is thrown with the server's reason as the fix. */
  const execute = async (actionId: string, input: unknown, scope?: ActionScope): Promise<WireActionResult> => {
    const { result } = await http.post<{ result?: WireActionResult }>(`/api/actions/${enc(actionId)}`, {
      input,
      mode: "execute",
      scope,
      idempotencyKey: newIdempotencyKey(),
    });
    if (!result) throw new ZenithError(`${http.host} did not report an outcome for ${actionId}.`, 502, "Refresh to see whether it took effect before retrying.");
    if (!result.ok) throw refusal(result);
    return result;
  };

  /** The deployment an executed deploy/rollback/approve started. */
  const deploymentFrom = async (result: WireActionResult): Promise<Deployment> => {
    const deploymentId = dataString(result, "deploymentId");
    if (!deploymentId) throw new ZenithError(result.summary || "The server did not say which deployment it started.", 502, "Open the environment's deploys to find it.");
    return readDeployment(deploymentId);
  };

  /**
   * The estimate across the last six months: the price table applied to the
   * revision that was live at each month's end (current month: what runs now),
   * read from GET /api/environments/:id/deployments?status=succeeded and
   * GET /api/revisions/:id. Months before the first recorded deployment are
   * left out rather than drawn as zero. Priced with today's table — never a bill.
   */
  const costHistory = async (environment: Environment, deployed: Manifest | undefined): Promise<CostEstimate["history"]> => {
    if (!deployed) return [];
    const { deployments } = await http.get<{ deployments: Deployment[] }>(`/api/environments/${enc(environment.id)}/deployments?limit=200&status=succeeded`);
    const live = deployments
      .map((d) => ({ at: Date.parse(d.endedAt ?? d.createdAt), revisionId: d.revisionId }))
      .filter((d) => Number.isFinite(d.at))
      .sort((a, b) => b.at - a.at);
    const now = new Date();
    const history: CostEstimate["history"] = [];
    for (let back = 5; back >= 1; back--) {
      const monthEnd = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back + 1, 1) - 1;
      const then = live.find((d) => d.at <= monthEnd);
      if (!then) continue;
      // A revision that can no longer be read has no estimate; skip the month.
      const revision = await readRevision(then.revisionId).catch(() => undefined);
      if (!revision) continue;
      const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
      history.push({ month, usd: monthlyCostUsd(toManifest(revision.manifest)) });
    }
    history.push({ month: now.toISOString().slice(0, 7), usd: monthlyCostUsd(deployed) });
    return history;
  };

  return {
    mode: "remote",
    origin: http.host,

    /** GET /api/bootstrap (ETag / 304). Manifests are normalised to their V1 shape. */
    async bootstrap() {
      return toBootstrap(await readBootstrap());
    },

    /**
     * POST /api/workspace/select { workspaceId }. The server remembers the
     * choice in an httpOnly cookie, so it holds wherever cookies do (the native
     * cookie store, or a same-origin web build).
     */
    async selectWorkspace(workspaceId) {
      await http.post("/api/workspace/select", { workspaceId });
      http.clear();
      revisionCache.clear();
    },

    /* -------------------------------- projects ------------------------------- */

    /**
     * GET /api/projects/:id, plus GET /api/revisions/:id for the manifests of
     * the newest revisions and of whatever each environment runs (the payload
     * lists revision metadata only). `pendingChanges` counts the server's own
     * deployed → working changeset per environment.
     */
    async project(projectId) {
      const payload = await readProject(projectId);
      const deployedIds = new Set(payload.environments.map((e) => e.deployedRevisionId));
      const newestFirst = [...payload.revisions].sort((a, b) => b.number - a.number);
      const wanted = newestFirst.filter((meta, index) => index < PROJECT_REVISIONS || deployedIds.has(meta.id));
      return {
        project: toProject(payload.project),
        environments: payload.environments,
        revisions: await hydrate(wanted),
        pendingChanges: Object.fromEntries(payload.environments.map((e) => [e.id, payload.changesets[e.id]?.items.length ?? 0])),
      };
    },

    /**
     * Unsupported: the blueprint catalog is compiled into the web client
     * (`src/lib/blueprints`); no route lists it.
     */
    async blueprints() {
      throw new UnsupportedError("The blueprint catalog");
    },

    /**
     * POST /api/actions/project.create { name } — or, with a blueprint id,
     * /api/actions/project.applyBlueprint { blueprint, name }. Both also create
     * the project's first (sandbox) environment. Then GET /api/projects/:id.
     */
    async createProject(input) {
      const result = input.blueprintId
        ? await execute("project.applyBlueprint", { blueprint: input.blueprintId, name: input.name })
        : await execute("project.create", { name: input.name });
      const projectId = dataString(result, "projectId");
      if (!projectId) throw new ZenithError(result.summary || "The server did not say which project it created.", 502, "Refresh the project list to find it.");
      return toProject((await readProject(projectId)).project);
    },

    /**
     * POST /api/actions/ops.scaleService { projectId, serviceId, replicas?, size? }
     * — edits the working manifest only. Then GET /api/projects/:id.
     */
    async updateService(projectId, serviceId, patch: ServicePatch) {
      if (patch.replicas === undefined && patch.size === undefined) throw new ZenithError("Nothing to change on this service.", 400, "Set replicas, size, or both.");
      await execute("ops.scaleService", { projectId, serviceId, replicas: patch.replicas, size: patch.size }, { projectId });
      return toProject((await readProject(projectId)).project);
    },

    /* -------------------------------- revisions ------------------------------ */

    /**
     * GET /api/projects/:id/revisions?limit=50 (newest first, metadata only),
     * plus GET /api/revisions/:id per row for its manifest. The contract has no
     * paging, so this is the newest 50.
     */
    async revisions(projectId) {
      const { revisions } = await http.get<{ revisions: RevisionMeta[] }>(`/api/projects/${enc(projectId)}/revisions?limit=${REVISION_PAGE}`);
      return hydrate([...revisions].sort((a, b) => b.number - a.number));
    },

    /**
     * GET /api/revisions/:id, GET /api/projects/:id to find the revision before
     * it, and GET /api/revisions/:id for that one. The server has no diff
     * endpoint: like the web's compare view, the changeset is the shared pure
     * diff run over the two manifests.
     */
    async revision(revisionId) {
      const { revision: wire } = await http.get<{ revision: WireRevision }>(`/api/revisions/${enc(revisionId)}`);
      const payload = await readProject(wire.projectId);
      const before = payload.revisions.filter((meta) => meta.number < wire.number).sort((a, b) => b.number - a.number)[0];
      const previous = before ? await readRevision(before.id) : undefined;
      return {
        revision: toRevision({ ...wire, deployedTo: wire.deployedTo ?? payload.revisions.find((meta) => meta.id === wire.id)?.deployedTo ?? [] }),
        changeset: diffManifests(previous?.manifest ?? emptyManifest(), wire.manifest),
        previous: before && previous ? hydrateRevision(before, previous) : undefined,
      };
    },

    /* --------------------------------- deploys ------------------------------- */

    /**
     * POST /api/actions/deploy.plan (plan mode) for risk, approval and
     * `blocked`; GET /api/projects/:id?env= for the server's changeset; POST
     * /api/environments/:id/plan-steps { revisionSource: "working" } for the
     * provider's own step preview (and whether it is simulated).
     */
    async planDeploy(projectId, environmentId) {
      const scope = { projectId, environmentId };
      const [planned, payload, steps, boot] = await Promise.all([
        plan("deploy.plan", scope, scope),
        readProject(projectId, environmentId),
        // A preview that cannot be fetched does not stop a plan; `blocked` already carries what matters.
        http.post<WireStepPlan>(`/api/environments/${enc(environmentId)}/plan-steps`, { revisionSource: "working" }).catch(() => undefined),
        readBootstrap(),
      ]);
      const environment = payload.environments.find((e) => e.id === environmentId);
      const changeset = payload.changesets[environmentId];
      if (!environment || !changeset)
        throw new ZenithError(planned.blocked ?? `Environment "${environmentId}" is not part of this project.`, 404, "Pick an environment from this project.");
      return toDeployPlan({
        projectId: payload.project.id,
        environment,
        plan: planned,
        changeset,
        steps: toPlanSteps(steps),
        simulated: steps?.simulated ?? providerOf(boot, environment) === "sandbox",
      });
    },

    /** POST /api/actions/deploy.apply { projectId, environmentId, message? }, then GET /api/deployments/:id. */
    async executeDeploy(projectId, environmentId, message) {
      const note = message?.trim();
      const result = await execute("deploy.apply", { projectId, environmentId, ...(note ? { message: note } : {}) }, { projectId, environmentId });
      return deploymentFrom(result);
    },

    /**
     * POST /api/actions/deploy.rollback (plan mode) { environmentId,
     * toRevisionId } for risk, approval and `blocked`. Its changeset is the
     * same pure diff the server's plan runs — what is live now against the
     * target, both from GET /api/revisions/:id. The server previews steps for
     * the working copy only, so a rollback plan lists none.
     */
    async planRollback(environmentId, revisionId) {
      const [{ boot, environment }, planned] = await Promise.all([
        environmentOf(environmentId),
        plan("deploy.rollback", { environmentId, toRevisionId: revisionId }, { environmentId }),
      ]);
      const target = await readRevision(revisionId);
      if (target.projectId !== environment.projectId)
        throw new ZenithError(planned.blocked ?? `Revision "${revisionId}" belongs to a different project.`, 409, "Pick a revision from this project's history.");
      const current = environment.deployedRevisionId ? await readRevision(environment.deployedRevisionId) : undefined;
      return toDeployPlan({
        projectId: environment.projectId,
        environment,
        plan: planned,
        changeset: diffManifests(current?.manifest ?? emptyManifest(), target.manifest),
        steps: [],
        simulated: providerOf(boot, environment) === "sandbox",
      });
    },

    /** POST /api/actions/deploy.rollback { environmentId, toRevisionId }, then GET /api/deployments/:id. */
    async executeRollback(environmentId, revisionId) {
      return deploymentFrom(await execute("deploy.rollback", { environmentId, toRevisionId: revisionId }, { environmentId }));
    },

    /** GET /api/environments/:id/deployments?limit=50 — newest first. */
    async deployments(environmentId) {
      return (await http.get<{ deployments: Deployment[] }>(`/api/environments/${enc(environmentId)}/deployments?limit=50`)).deployments;
    },

    /** GET /api/deployments/:id */
    deployment: (deploymentId) => readDeployment(deploymentId),

    /** POST /api/actions/deploy.cancel { deploymentId } */
    async cancelDeployment(deploymentId) {
      await execute("deploy.cancel", { deploymentId });
    },

    /**
     * GET /api/deployments/:id/events?after=<seq> — SSE over a streamed fetch,
     * reconnecting with the cursor; polls GET /api/deployments/:id where a body
     * cannot be streamed. See `./streams`.
     */
    subscribeDeployment: (deploymentId, onEvent, onDone) => watchDeployment(http, deploymentId, onEvent, onDone),

    /* --------------------------------- observe ------------------------------- */

    /**
     * GET /api/health/:envId, with service names from the deployed revision
     * (GET /api/revisions/:id). `simulated` is the server's flag.
     */
    async health(environmentId) {
      const [{ environment }, wire] = await Promise.all([environmentOf(environmentId), http.get<WireHealth>(`/api/health/${enc(environmentId)}`)]);
      // Names are a courtesy; health still reads (by service id) if the revision cannot be loaded.
      const deployed = await deployedManifest(environment).catch(() => undefined);
      return toHealth(wire, environment, deployed);
    },

    /**
     * Unsupported: the server exposes no metric series. Its health route has
     * one generated latency reading per service and nothing over time.
     */
    async metrics() {
      throw new UnsupportedError("Metrics");
    },

    /** GET /api/logs/:envId/:serviceId?after=-1 — the SSE log tail, read for its current backlog. See `./streams`. */
    logs: (environmentId, serviceId, opts) => tailLogs(http, environmentId, serviceId, opts?.limit ?? 200),

    /**
     * No cost route exists for the product API: like the web's cost card, this
     * applies the static price table to the manifest the environment runs
     * (GET /api/bootstrap for the environment and its budget, GET
     * /api/revisions/:id for the manifest). An estimate, never a bill.
     */
    async cost(environmentId) {
      const { environment } = await environmentOf(environmentId);
      const deployed = await deployedManifest(environment);
      return toCostEstimate(environment, deployed, await costHistory(environment, deployed));
    },

    /* --------------------------------- security ------------------------------ */

    /** GET /api/projects/:id — its `findings` (the read also re-runs the server's scanner). */
    async findings(projectId) {
      return (await readProject(projectId)).findings ?? [];
    },

    /**
     * GET /api/secrets (workspace metadata; never a value) joined with the
     * `secretRef`s in the project's working manifest (GET /api/projects/:id).
     */
    async secrets(projectId) {
      const [payload, store] = await Promise.all([readProject(projectId), http.get<WireSecrets>("/api/secrets")]);
      return toSecretRefs(toProject(payload.project), store);
    },

    /* --------------------------------- activity ------------------------------ */

    /**
     * GET /api/projects/:id/audit?limit=&env= — the server's audit feed is per
     * project. Without a project in scope this reads every project in the
     * workspace and merges newest first (workspace-level entries that belong
     * to no project are not in any of those feeds).
     */
    async audit(scope: AuditScope = {}) {
      const limit = Math.min(Math.max(Math.trunc(scope.limit ?? 50), 1), 500);
      let projectIds: string[];
      if (scope.projectId) projectIds = [scope.projectId];
      else if (scope.environmentId) projectIds = [(await environmentOf(scope.environmentId)).environment.projectId];
      else projectIds = (await readBootstrap()).projects.map((p) => p.id);
      const query = `limit=${limit}${scope.environmentId ? `&env=${enc(scope.environmentId)}` : ""}`;
      const pages = await mapLimit(projectIds, 4, (id) => http.get<{ events: AuditEvent[] }>(`/api/projects/${enc(id)}/audit?${query}`));
      const events = pages.flatMap((page) => page.events);
      return projectIds.length > 1 ? events.sort((a, b) => (a.ts < b.ts ? 1 : -1)).slice(0, limit) : events;
    },

    /** GET /api/projects/:id/alerts — rules, and events with open ones first. */
    async alerts(projectId) {
      const feed = await http.get<{ rules: AlertRule[]; events: AlertEvent[] }>(`/api/projects/${enc(projectId)}/alerts`);
      return { rules: feed.rules ?? [], events: feed.events ?? [] };
    },

    /** POST /api/actions/alerts.acknowledge { eventId, note? } */
    async acknowledgeAlert(projectId, eventId, note) {
      const text = note?.trim();
      await execute("alerts.acknowledge", { eventId, ...(text ? { note: text } : {}) }, { projectId });
    },

    /** POST /api/actions/alerts.updateRule { ruleId, enabled } */
    async setAlertRuleEnabled(projectId, ruleId, enabled) {
      await execute("alerts.updateRule", { ruleId, enabled }, { projectId });
    },

    /* --------------------------------- approvals ----------------------------- */

    /**
     * The server has no approvals inbox; this is its two sources of "waiting on
     * a person": GET /api/bootstrap (deployments at `awaiting_approval`) and
     * GET /api/navigator/runs (proposed steps that need approval).
     */
    async approvals() {
      const [boot, navigator] = await Promise.all([readBootstrap(), http.get<{ runs: NavigatorRun[] }>("/api/navigator/runs?limit=50")]);
      return toApprovals(boot, navigator.runs ?? []);
    },

    /**
     * Deployments: POST /api/actions/deploy.approve { deploymentId } to
     * approve, /api/actions/deploy.cancel { deploymentId } to reject. The
     * server records no note with either, so `note` is not sent.
     *
     * Unsupported: approving a deployment a cloud workflow runs (it is approved
     * against a plan digest on the web's platform pages), and any decision on a
     * Navigator step (the Navigator's write path is web server actions, not HTTP).
     */
    async decideApproval(approvalId, decision) {
      const ref = parseApprovalId(approvalId);
      if (!ref) throw new ZenithError("That approval is no longer in the list.", 404, "Pull to refresh the approvals.");
      if (ref.kind === "navigator_step") throw new UnsupportedError(decision === "approve" ? "Approving a Navigator step" : "Rejecting a Navigator step");
      if (decision === "reject") {
        await execute("deploy.cancel", { deploymentId: ref.deploymentId });
        return;
      }
      const deployment = await readDeployment(ref.deploymentId);
      if (deployment.executor === "workflow" || deployment.operationId !== undefined) throw new UnsupportedError("Approving a deployment that a cloud workflow runs");
      await execute("deploy.approve", { deploymentId: ref.deploymentId });
    },

    /* --------------------------------- navigator ----------------------------- */

    /** GET /api/navigator/runs?projectId=&limit=50 — newest first. */
    async navigatorRuns(projectId) {
      return (await http.get<{ runs: NavigatorRun[] }>(`/api/navigator/runs?projectId=${enc(projectId)}&limit=50`)).runs ?? [];
    },

    /** GET /api/navigator/runs/:id */
    async navigatorRun(runId) {
      return (await http.get<{ run: NavigatorRun }>(`/api/navigator/runs/${enc(runId)}`)).run;
    },

    /**
     * Unsupported: planning, executing and cancelling a run are Next.js server
     * actions on the web (`src/lib/navigator/server-actions.ts`); the HTTP API
     * under /api/navigator is read-only.
     */
    async startNavigatorRun() {
      throw new UnsupportedError("Starting a Navigator run");
    },

    /** Unsupported — see `startNavigatorRun`. */
    async approveNavigatorStep() {
      throw new UnsupportedError("Approving a Navigator step");
    },

    /** Unsupported — see `startNavigatorRun`. */
    async cancelNavigatorRun() {
      throw new UnsupportedError("Cancelling a Navigator run");
    },

    /** POST /api/actions/workspace.setAutonomy { level } — admin only; the level is install-wide on the server. */
    async setAutonomy(level) {
      await execute("workspace.setAutonomy", { level });
    },

    /* -------------------------------- connections ---------------------------- */

    /** POST /api/actions/connection.check { connectionId } — re-runs the provider's read-only preflight. */
    async verifyConnection(connectionId) {
      await execute("connection.check", { connectionId });
    },
  };
}

/* ---------------------------------- probe ---------------------------------- */

const PROBE_TIMEOUT_MS = 6000;

interface MePayload {
  configured: boolean;
  signedIn: boolean;
  hasWorkspace?: boolean;
  waitlistRequired?: boolean;
}

const isMe = (value: unknown): value is MePayload =>
  typeof value === "object" && value !== null && typeof (value as MePayload).configured === "boolean" && typeof (value as MePayload).signedIn === "boolean";

/** What else to try when an address does not answer, by the scheme that was used. */
function schemeHint(url: string): string {
  const secure = /^https:/i.test(url);
  const hints = [secure ? "If this is a local server without TLS, start the address with http://." : "If the server is served over HTTPS, start the address with https://."];
  // The server sends no CORS headers, so a browser can only talk to it from its own origin.
  const page = (globalThis as { location?: { origin?: string } }).location?.origin;
  if (process.env.EXPO_OS === "web" && page && !url.toLowerCase().startsWith(page.toLowerCase()))
    hints.push("In a browser the server must be on this page's own address — it does not answer cross-origin requests.");
  return hints.join(" ");
}

/**
 * Checks a server URL before the session switches to it: GET /api/me, six
 * seconds at most. Never throws; reports `ok: false` with a message.
 */
export async function probeServer(baseUrl: string): Promise<ServerProbe> {
  const fail = (message: string): ServerProbe => ({ ok: false, authConfigured: false, signedIn: false, message });

  const url = normalizeServerUrl(baseUrl ?? "");
  if (!url) return fail("Enter the address of your Zenith server, for example 192.168.1.20:3000.");
  if (!/^https?:\/\/[^\s/?#]+/i.test(url)) return fail(`"${baseUrl.trim()}" is not an address Zenith can open. Use something like 192.168.1.20:3000 or https://zenith.example.com.`);
  const host = hostOf(url);

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, PROBE_TIMEOUT_MS);

  try {
    let status: number;
    let ok: boolean;
    let body: unknown;
    try {
      const res = await expoFetch(`${url}/api/me`, { method: "GET", headers: { accept: "application/json" }, credentials: "include", signal: controller.signal });
      status = res.status;
      ok = res.ok;
      const text = await res.text();
      try {
        body = JSON.parse(text);
      } catch {
        body = undefined;
      }
    } catch {
      return fail(
        timedOut
          ? `${host} did not answer within ${PROBE_TIMEOUT_MS / 1000} seconds. Check the address and that your phone is on the same network. ${schemeHint(url)}`
          : `Could not reach ${host}. Check the address and that your phone is on the same network. ${schemeHint(url)}`,
      );
    }

    if (!isMe(body)) {
      // A Zenith server that is shedding load or failing still answers in its own error envelope.
      const envelope = (body as { error?: { message?: unknown; fix?: unknown } } | undefined)?.error;
      if (envelope && typeof envelope.message === "string")
        return fail(`${host} answered with an error: ${envelope.message}${typeof envelope.fix === "string" ? ` ${envelope.fix}` : ""}`);
      return fail(`${host} answered${ok ? "" : ` (HTTP ${status})`}, but not like a Zenith server. Check the address and port. ${schemeHint(url)}`);
    }

    // Local mode: the API is open with one demo admin. Nothing to sign in to.
    if (!body.configured) return { ok: true, authConfigured: false, signedIn: false };

    if (!body.signedIn) return { ok: true, authConfigured: true, signedIn: false, message: SIGN_IN_FIX };

    // A browser session rode along (a web build on the server's own origin).
    if (body.waitlistRequired)
      return { ok: true, authConfigured: true, signedIn: true, message: "This account is on the waitlist and cannot use the product yet. Open Zenith on the web to check its status." };
    if (body.hasWorkspace === false)
      return { ok: true, authConfigured: true, signedIn: true, message: "This account is not in a workspace yet. Create or join one on the web first." };
    return { ok: true, authConfigured: true, signedIn: true };
  } catch {
    return fail(`Could not check ${host}. Try again.`);
  } finally {
    clearTimeout(timer);
  }
}
