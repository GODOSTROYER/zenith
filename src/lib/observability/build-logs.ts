/**
 * Copies a deployment's CodeBuild output into its journal.
 *
 * Which build, in which account and region, comes from the launch Zenith
 * recorded for this workspace and operation. The log group and stream are
 * derived from that record; nothing in a request names them. Reads use the
 * observe role, narrowed to exactly those streams.
 *
 * Collection is a series of short passes. The journal itself holds the
 * position (see `BuildLogPosition`), so a pass that dies half way is carried
 * on by the next one, in any process, with no line twice and none missing.
 *
 * Bounded: the first lines, then the last lines once the build has ended, with
 * a line in between that says something was left out. The end of a failed build
 * is what explains it, so it is never what the limit costs.
 *
 * Evidence level: `contract` (mocked SDK clients). No live cloud was read.
 */
import { CloudWatchLogsClient, GetLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs";
import type { BuildLaunch } from "@/lib/controlplane/db/repos/build-launches";
import type { Principal } from "@/lib/controlplane/types";
import type { BuildLogPosition, Deployment, Environment } from "@/lib/domain/types";
import { appendBuildLogRows, BuildLogMovedError, readBuildLogPosition, type BuildLogRow } from "@/lib/server/deployment-log-journal";
import type { ProviderOutput } from "@/lib/view/deployment-log-journal";
import { signalUnavailable, type SignalCode, type SignalUnavailable } from "@/lib/view/project-views-signals";
import { BuildLogText, type BuildEvent } from "./build-log-text";
import { codeOf, decideRead, liveDeps, observeSession, Refusal, type LiveDeps } from "./live";
import { raceAbort } from "./abort";
import { KEY_MAX_LINES } from "./log-text";
import { abortable } from "./sources/util";

const PROVIDER = "AWS";
export const BUILD_HEAD_LINES = 1000;
export const BUILD_TAIL_LINES = 200;
const HEAD_BYTES = 256 * 1024;
/** room for lines CloudWatch still receives after the tail was chosen */
const TAIL_LINES_MAX = 2 * BUILD_TAIL_LINES;
const PAGE_EVENTS = 1000;
const PAGES_PER_PASS = 20;
const BATCH = 200;
/** CloudWatch may still be receiving lines for a while after a build ends. */
const SETTLE_MS = 30_000;
/** A deployment can end without Zenith learning how its build did; after this long the build is over either way. */
const LOST_BUILD_MS = 3 * 60 * 60_000;
const LEFT_OUT = "[Zenith left out some lines here. The complete output is in this build's CloudWatch log stream.]";
const ENDED: Record<string, string> = { SUCCEEDED: "The build succeeded.", FAILED: "The build failed.", FAULT: "The build stopped on a CodeBuild fault.", TIMED_OUT: "The build timed out.", STOPPED: "The build was stopped." };

export interface BuildLogRequest {
  workspaceId: string;
  principal: Principal;
  environment: Pick<Environment, "id" | "projectId" | "connectionId">;
  deployment: Pick<Deployment, "id" | "operationId" | "endedAt">;
}

/* ------------------------------------ one build ------------------------------------ */

/** `/aws/codebuild/<project>` and the build's own stream, from Zenith's record of the launch. */
export function buildLogStream(launch: Pick<BuildLaunch, "binding" | "build_id">): { group: string; stream: string } | undefined {
  const [project, stream, ...more] = launch.build_id?.split(":") ?? [];
  if (!stream || more.length || project !== launch.binding.projectName || !/^[a-f0-9-]{36}$/.test(stream)) return;
  return { group: `/aws/codebuild/${project}`, stream };
}

interface Pass { client: CloudWatchLogsClient; req: BuildLogRequest; launch: BuildLaunch; group: string; stream: string; now: number; signal: AbortSignal }
type Outcome = "collecting" | "waiting" | "collected";

async function page(p: Pass, input: { startTime?: number; nextToken?: string; fromStart: boolean; limit: number }): Promise<{ events: BuildEvent[]; next?: string }> {
  const res = await abortable(p.client.send(new GetLogEventsCommand({ logGroupName: p.group, logStreamName: p.stream, startFromHead: input.fromStart, limit: input.limit,
    ...(input.startTime ? { startTime: input.startTime } : {}), ...(input.nextToken ? { nextToken: input.nextToken } : {}) }), { abortSignal: p.signal }), p.signal);
  const events = (res.events ?? []).flatMap((e) => typeof e.message === "string" && typeof e.timestamp === "number" && e.timestamp > 0 && e.timestamp < 8e15 ? [{ timestamp: e.timestamp, message: e.message }] : []);
  return { events, next: res.nextForwardToken };
}

/** Where the last lines start, or nothing when they directly follow what is already there. */
async function tailStart(p: Pass, position: BuildLogPosition): Promise<BuildLogPosition | undefined> {
  const { events } = await page(p, { fromStart: false, limit: 10_000 });
  const first = events[0]?.timestamp;
  if (first === undefined) return;
  // Whether a key is open before the window is unknown, so it counts as open until a last line or enough lines say otherwise.
  // The same goes for a credential cut there.
  const text = new BuildLogText({ ...position, at: first, skip: 0, mask: KEY_MAX_LINES, drop: false, lead: true });
  text.push(events);
  // Characters used before the window are unknown in its first millisecond, so no place is taken from there.
  const lines = text.take(true).filter((l) => l.src.at > first);
  const start = lines[Math.max(0, lines.length - 1 - BUILD_TAIL_LINES)]?.src;
  if (!start || start.at < position.at || (start.at === position.at && start.skip <= position.skip)) return;
  return start;
}

/** When the build ended, or NaN while it may still be running. */
function endOf(launch: BuildLaunch, req: BuildLogRequest): number {
  if (launch.phase === "terminal") return Date.parse(launch.provider_finished_at ?? "");
  return req.deployment.endedAt ? Date.parse(req.deployment.endedAt) + LOST_BUILD_MS : NaN;
}

async function collectOne(p: Pass): Promise<Outcome> {
  const { workspaceId, deployment } = p.req, buildId = p.launch.build_id!;
  let recorded = await readBuildLogPosition(workspaceId, deployment.id, buildId, p.signal);
  if (recorded?.phase === "done") return "collected";
  let at: BuildLogPosition = recorded ?? { build: buildId, service: p.launch.service_address, at: 0, skip: 0, mask: 0, rows: 0, bytes: 0, phase: "head" };
  const append = async (rows: BuildLogRow[]) => {
    for (let i = 0; i < rows.length; i += BATCH) {
      const batch = rows.slice(i, i + BATCH);
      await appendBuildLogRows(workspaceId, deployment.id, recorded, batch, p.signal);
      recorded = at = batch.at(-1)!.src;
    }
  };
  const ended = endOf(p.launch, p.req);
  const settled = p.now - ended >= SETTLE_MS;
  const fits = (before: { rows: number; bytes: number }) => at.phase === "head" ? before.rows < BUILD_HEAD_LINES && before.bytes < HEAD_BYTES : before.rows < TAIL_LINES_MAX;

  let cut = false, drained = false;
  for (let budget = PAGES_PER_PASS; budget > 0 && !drained;) {
    if (!fits(at)) {
      if (at.phase === "tail") { cut = true; break; }
      if (!settled) return "collecting"; // the rest waits until the build's last lines are known
      const start = await tailStart(p, at);
      budget--;
      const next: BuildLogPosition = { ...(start ?? at), phase: "tail", rows: 0, bytes: 0, ...(start || at.cut ? { cut: true } : {}) };
      if (start) await append([{ ts: new Date(start.at).toISOString(), line: LEFT_OUT, stream: "info", src: next }]);
      else at = next;
    }
    const text = new BuildLogText(at), startTime = at.at;
    let token: string | undefined;
    while (budget-- > 0) {
      const { events, next } = await page(p, { startTime, nextToken: token, fromStart: true, limit: PAGE_EVENTS });
      text.push(events);
      const last = !next || next === token, lines = text.take(last && settled), kept = lines.filter((l) => fits({ rows: l.src.rows - 1, bytes: l.src.bytes - Buffer.byteLength(l.line) }));
      await append(kept.map((l) => ({ ...l, stream: "provider" as const })));
      drained = last && kept.length === lines.length;
      if (last || !fits(at)) break;
      token = next;
    }
    if (drained) at = text.position;
  }
  if (!settled || !(drained || cut)) return at.rows || recorded ? "collecting" : "waiting";
  const line = `${ENDED[p.launch.terminal_status ?? ""] ?? "Zenith has no record of how this build ended."}${cut ? " Its last lines were left out here." : at.at === 0 ? " It wrote no output." : ""}`;
  await append([{ ts: new Date(ended).toISOString(), line, stream: "info", src: { ...at, phase: "done", ...(cut ? { cut: true } : {}) } }]);
  return "collected";
}

/* --------------------------------- one deployment --------------------------------- */

export async function collectBuildLogs(deps: LiveDeps, req: BuildLogRequest): Promise<ProviderOutput> {
  const operationId = req.deployment.operationId;
  if (!operationId) return { state: "not-collected" };
  const { repos } = await import("@/lib/controlplane/db");
  const now = deps.now?.() ?? Date.now();
  const found = await deps.sql.query<{ build_id: string | null }>(
    "select build_id from platform.build_launches where workspace_id = $1 and operation_id = $2 and environment_id = $3 order by service_address limit 20", [req.workspaceId, operationId, req.environment.id]);
  if (!found.length) return { state: "not-collected" };
  const launches = (await Promise.all(found.map((r) => r.build_id ? repos.buildLaunches.get(deps.sql, req.workspaceId, operationId, r.build_id) : null))).filter((l): l is BuildLaunch => l !== null);
  const outcomes: Outcome[] = [], refused: SignalCode[] = [];
  // Asked for, but no build id came back: it may still, until the deployment is over.
  if (found.length > launches.length) { if (req.deployment.endedAt) refused.push("not_recorded"); else outcomes.push("waiting"); }
  const todo: { launch: BuildLaunch; group: string; stream: string }[] = [];
  const signal = AbortSignal.timeout(20_000);
  for (const launch of launches) {
    const position = await readBuildLogPosition(req.workspaceId, req.deployment.id, launch.build_id!, signal);
    const stream = buildLogStream(launch);
    if (position?.phase === "done") outcomes.push("collected");
    else if (stream && launch.environment_id === req.environment.id) todo.push({ launch, ...stream });
    else refused.push("not_recorded");
  }
  // One session per region; in practice every build of an environment runs in one.
  for (const region of new Set(todo.map((t) => t.launch.binding.region))) {
    const mine = todo.filter((t) => t.launch.binding.region === region);
    try {
      await observeSession(deps, req, "logs.read", region, async (config) => {
        // The connection may have been pointed at another account since. That account's logs are not this build's.
        if (mine.some((t) => t.launch.binding.accountId !== config.accountId)) throw new Refusal("source_missing");
        return { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: ["logs:GetLogEvents"], Resource: mine.map((t) => `arn:aws:logs:${region}:${config.accountId}:log-group:${t.group}:log-stream:${t.stream}`) }] };
      }, async (session, abort) => {
        const client = session.client(CloudWatchLogsClient);
        for (const t of mine) {
          try { outcomes.push(await collectOne({ client, req, ...t, now, signal: abort })); }
          catch (error) {
            if (error instanceof BuildLogMovedError) { outcomes.push("collecting"); continue; }
            const code = codeOf(error);
            // Before the first line there is no stream to find.
            if (code === "source_missing" && !(now - endOf(t.launch, req) >= SETTLE_MS)) outcomes.push("waiting");
            else refused.push(code);
          }
        }
      });
    } catch (error) { refused.push(codeOf(error)); }
  }
  if (refused.length) return { state: "unavailable", reason: signalUnavailable("build", refused[0], PROVIDER) };
  if (outcomes.every((o) => o === "collected")) return { state: "collected" };
  if (outcomes.every((o) => o === "waiting")) return { state: "collecting", reason: signalUnavailable("build", "no_data_yet", PROVIDER) };
  return { state: "collecting" };
}
/* ------------------------------------- access ------------------------------------- */

export type BuildLogAccess = { allowed: true } | { allowed: false; reason: SignalUnavailable };
const DECISION_MS = 5000;

/**
 * May this principal read copied build output? The same `logs.read` decision as for live logs, asked again for every
 * read: that the output was copied once, by whoever, gives nobody else access. No decision means no.
 */
export async function buildLogAccess(req: Pick<BuildLogRequest, "workspaceId" | "principal" | "environment">): Promise<BuildLogAccess> {
  try {
    await raceAbort(liveDeps().then((deps) => decideRead(deps, req, "logs.read")), AbortSignal.timeout(DECISION_MS));
    return { allowed: true };
  } catch (error) {
    const code = error instanceof Refusal ? error.signal : "failed";
    return { allowed: false, reason: code !== "failed" ? signalUnavailable("build", code, PROVIDER)
      : { code, message: "Build output is not available: Zenith could not check whether you may read it.", fix: "Try again. This does not change your deployment.", retryable: true } };
  }
}

/** The decision for a connection that stays open, asked again every few seconds. */
export function buildLogGate(req: BuildLogRequest): () => Promise<BuildLogAccess> {
  let held: { until: number; value: Promise<BuildLogAccess> } | undefined;
  return () => (held && held.until > Date.now() ? held : (held = { until: Date.now() + AGAIN_MS, value: buildLogAccess(req) })).value;
}

/* ------------------------------------- callers ------------------------------------- */

const AGAIN_MS = 4000;
const PASSES_MAX = 500;
/** `final`: the deployment is over, so no other build of it can start */
interface Running { until: number; value: Promise<ProviderOutput>; final?: boolean }
type G = typeof globalThis & { __zenithBuildLogs?: Map<string, Running> };

/**
 * One pass for whoever is looking, shared while it runs and for a few seconds after. Never throws: the journal
 * is readable whatever the provider said. Call it only for a deployment already bound to this workspace.
 */
export function refreshBuildLogs(req: BuildLogRequest): Promise<ProviderOutput> {
  if (!req.deployment.operationId) return Promise.resolve({ state: "not-collected" });
  const passes = (globalThis as G).__zenithBuildLogs ??= new Map();
  const key = JSON.stringify([req.workspaceId, req.principal.kind, req.principal.id, req.environment.id, req.environment.connectionId, req.deployment.id]);
  const hit = passes.get(key);
  if (hit && (hit.final || hit.until > Date.now())) return hit.value;
  const value = liveDeps().then((deps) => collectBuildLogs(deps, req)).catch((error: unknown): ProviderOutput => {
    const code = codeOf(error);
    // A server without the platform store never launched a provider build.
    return code === "platform_unavailable" ? { state: "not-collected" } : { state: "unavailable", reason: signalUnavailable("build", code, PROVIDER) };
  });
  const entry: Running = { until: Infinity, value };
  void value.then((answer) => { entry.until = Date.now() + AGAIN_MS; entry.final = answer.state === "collected" && !!req.deployment.endedAt; });
  for (const k of passes.keys()) { if (passes.size < PASSES_MAX) break; passes.delete(k); }
  passes.set(key, entry);
  return entry.value;
}
export const resetBuildLogsForTests = (): void => void (globalThis as G).__zenithBuildLogs?.clear();
