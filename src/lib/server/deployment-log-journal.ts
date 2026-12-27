import { open } from "node:fs/promises";
import path from "node:path";
import { stepRowId } from "@/lib/bridge/steps";
import { isPostgres } from "@/lib/db/store";
import { env } from "@/lib/env";
import type { BuildLogPosition, Deployment, DeploymentEvent } from "@/lib/domain/types";
import { redactText, truncateUtf8 } from "@/lib/machines/redact";
import {
  DEPLOYMENT_LOG_LIMIT,
  type DeploymentJournalLine,
  type DeploymentLogSnapshot,
  type DeploymentLogView,
  type ProviderOutput,
} from "@/lib/view/deployment-log-journal";

const BUILD_STEP = stepRowId("build");
const MAX_SOURCE_BYTES = 512 * 1024;
const MAX_LINE_BYTES = 2048;
const MAX_INPUT_LINE_BYTES = 4 * MAX_LINE_BYTES;
type Candidate = {
  seq?: unknown;
  ts?: unknown;
  stepId?: unknown;
  stream?: unknown;
  line?: unknown;
  src?: unknown;
};

/** Lines copied from a provider's build carry their position in it. Zenith's own notes do not. */
export const isBuildOutput = (row: { src?: unknown }): boolean => row.src !== undefined && row.src !== null;

/**
 * Serialize only known log fields. Labels, log bodies and old provider notes are not instructions.
 *
 * Copied build output comes back only with `buildOutput`, which a caller sets from `buildLogAccess` for the person
 * asking. Without it the line is withheld.
 */
export function readJournalLine(row: Candidate, access: { buildOutput?: boolean } = {}): DeploymentJournalLine | undefined {
  if (isBuildOutput(row) && access.buildOutput !== true) return;
  const { seq, ts, stepId, stream, line } = row;
  if (
    typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0 ||
    typeof ts !== "string" || ts.length > 40 || !Number.isFinite(Date.parse(ts)) ||
    typeof stepId !== "string" || !/^[a-zA-Z0-9._:/-]{0,128}$/.test(stepId) ||
    (stream !== "info" && stream !== "provider") || typeof line !== "string" || !line.trim()
  ) return;
  // Do not slice a long input before redaction: that can split a credential
  // into a prefix that no longer matches the pattern.
  const text = Buffer.byteLength(line) > MAX_INPUT_LINE_BYTES
    ? "[Oversized journal line omitted]"
    : redactText(line.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, c => c === "\n" || c === "\t" ? c : "")).text;
  const clipped = truncateUtf8(text, MAX_LINE_BYTES - 3);
  const from = (row.src as { service?: unknown } | null | undefined)?.service;
  const service = typeof from === "string" ? /^[a-z_]+\/([A-Za-z0-9_.-]{1,128})$/.exec(from)?.[1] : undefined;
  return { seq, ts: new Date(ts).toISOString(), stepId, stream, line: clipped.text + (clipped.truncated ? "…" : ""), ...(service ? { service } : {}) };
}

type Rows = { limited: boolean; older: number | null; lines: DeploymentJournalLine[] };
const page = (values: Map<number, DeploymentJournalLine>, incomplete: boolean, more = values.size > DEPLOYMENT_LOG_LIMIT, oldest = 0): Rows => {
  const lines = [...values.values()].sort((a, b) => a.seq - b.seq).slice(-DEPLOYMENT_LOG_LIMIT);
  return { limited: incomplete || more, older: more ? lines[0]?.seq ?? oldest : null, lines };
};

async function fromFile(deploymentId: string, view: DeploymentLogView, before: number | undefined, buildOutput: boolean, signal: AbortSignal): Promise<Rows> {
  // The file backend is for local work. Do not rehydrate the unbounded event
  // log or the event-tail cache just to open a recent view. Count this as a
  // partial window even if the omitted bytes might be from another run.
  const file = await open(path.join(env().ZENITH_DATA, "events.jsonl"), "r").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return undefined;
    throw err;
  });
  if (!file) return { lines: [], limited: false, older: null };
  try {
    const stat = await file.stat();
    if (!stat.isFile()) throw new Error("The deployment journal is not a regular file.");
    const start = Math.max(0, stat.size - MAX_SOURCE_BYTES);
    const buf = Buffer.alloc(stat.size - start);
    let read = 0;
    while (read < buf.length) {
      signal.throwIfAborted();
      const { bytesRead } = await file.read(buf, read, buf.length - read, start + read);
      if (bytesRead === 0) break;
      read += bytesRead;
    }
    const tail = buf.subarray(0, read).toString("utf8").split("\n");
    let limited = start !== 0 || read !== buf.length;
    if (start !== 0) tail.shift(); // first record may be partial
    if (tail.pop()) limited = true; // no trailing newline: wait for the record to finish
    const lines = new Map<number, DeploymentJournalLine>();
    for (const s of tail) {
      if (!s) continue;
      let row: (Candidate & { deploymentId?: unknown; type?: unknown }) | null;
      try { row = JSON.parse(s); } catch { limited = true; continue; }
      if (row?.deploymentId !== deploymentId || row.type !== "log" ||
        (view === "build" && row.stepId !== BUILD_STEP) ||
        (before !== undefined && typeof row.seq === "number" && row.seq >= before)) continue;
      if (!buildOutput && isBuildOutput(row)) continue;
      const line = readJournalLine(row, { buildOutput });
      if (line) lines.set(line.seq, line);
      else limited = true;
    }
    return page(lines, limited);
  } finally {
    await file.close();
  }
}

async function fromPostgres(workspaceId: string, deploymentId: string, view: DeploymentLogView, before: number | undefined, buildOutput: boolean, signal: AbortSignal): Promise<Rows> {
  const { restAsync } = await import("@/lib/db/pg/sync-rest");
  // Service-role REST is not a workspace grant. Require both owning ids in the
  // query, then recheck the returned rows before rendering any log text.
  const query = new URLSearchParams({
    select: "deployment_id,workspace_id,seq,ts,step_id:body->>stepId,stream:body->>stream,line:body->>line,src:body->src",
    deployment_id: `eq.${deploymentId}`,
    workspace_id: `eq.${workspaceId}`,
    "body->>type": "eq.log",
    order: "seq.desc",
    limit: String(DEPLOYMENT_LOG_LIMIT + 1),
  });
  if (before !== undefined) query.set("seq", `lt.${before}`);
  if (view === "build") query.set("body->>stepId", `eq.${BUILD_STEP}`);
  if (!buildOutput) query.set("body->src", "is.null");
  const { rows } = await restAsync({
    method: "GET", table: "deployment_events", op: "read deployment log",
    path: `deployment_events?${query}`,
  }, { signal, timeoutMs: 5000, maxResponseBytes: MAX_SOURCE_BYTES });
  if (rows.length > DEPLOYMENT_LOG_LIMIT + 1 || rows.some(row =>
    row?.workspace_id !== workspaceId || row.deployment_id !== deploymentId ||
    (view === "build" && row.step_id !== BUILD_STEP) || (!buildOutput && isBuildOutput(row))
  )) throw new Error("The journal did not match the requested deployment.");
  const lines = new Map<number, DeploymentJournalLine>();
  for (const row of rows) {
    const line = readJournalLine({ ...row, stepId: row.step_id }, { buildOutput });
    if (line) lines.set(line.seq, line);
  }
  return page(lines, rows.length !== lines.size, rows.length > DEPLOYMENT_LOG_LIMIT, Number(rows.at(-1)?.seq) || 0);
}

/* ----------------------------- collected build output ---------------------------- */

export interface BuildLogRow { ts: string; line: string; stream: "info" | "provider"; src: BuildLogPosition }
const PHASES: ReadonlySet<unknown> = new Set(["head", "tail", "done"]);
const count = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

function positionOf(value: unknown, buildId: string): BuildLogPosition | undefined {
  const p = value as BuildLogPosition | null | undefined;
  return p && typeof p === "object" && p.build === buildId && typeof p.service === "string" && [p.at, p.skip, p.mask, p.rows, p.bytes].every(count) && PHASES.has(p.phase) ? p : undefined;
}

function newestPosition(events: readonly DeploymentEvent[], buildId: string): BuildLogPosition | undefined {
  let found: { seq: number; src: BuildLogPosition } | undefined;
  for (const e of events) {
    const src = e.type === "log" ? positionOf(e.src, buildId) : undefined;
    if (src && e.seq >= (found?.seq ?? -1)) found = { seq: e.seq, src };
  }
  return found?.src;
}

/** Where the newest journal row of this build says collection stopped. */
export async function readBuildLogPosition(workspaceId: string, deploymentId: string, buildId: string, signal: AbortSignal): Promise<BuildLogPosition | undefined> {
  if (!isPostgres()) return newestPosition((await import("@/lib/db/store")).readEvents(deploymentId), buildId);
  const { restAsync } = await import("@/lib/db/pg/sync-rest");
  const query = new URLSearchParams({ select: "deployment_id,workspace_id,src:body->src", deployment_id: `eq.${deploymentId}`, workspace_id: `eq.${workspaceId}`,
    "body->src->>build": `eq.${buildId}`, order: "seq.desc", limit: "1" });
  const { rows } = await restAsync({ method: "GET", table: "deployment_events", op: "read build log position", path: `deployment_events?${query}` }, { signal, timeoutMs: 5000, maxResponseBytes: 64 * 1024 });
  if (!rows.length) return;
  const src = rows[0].workspace_id === workspaceId && rows[0].deployment_id === deploymentId ? positionOf(rows[0].src, buildId) : undefined;
  // Starting over would copy every line again.
  if (!src) throw new Error("The recorded build log position could not be read.");
  return src;
}

const MAX_SEQ_ATTEMPTS = 8;
/** Another collector recorded output of this build first. Nothing was written; read the position again. */
export class BuildLogMovedError extends Error {
  constructor() { super("The build log position moved."); }
}
const same = (a: BuildLogPosition | undefined, b: BuildLogPosition | undefined): boolean =>
  a?.at === b?.at && a?.skip === b?.skip && a?.rows === b?.rows && a?.phase === b?.phase;

/**
 * Append collected lines in order, only if collection still stands at `expected`.
 *
 * Each line carries its own position, so no line is recorded without the position that follows it. The journal's
 * numbering is the fence between collectors: the newest number is read first, then the position, then the batch is
 * written at the next numbers. A line recorded in between holds one of those numbers, so the write is refused and
 * the position is checked again. On Postgres a batch is one insert, recorded whole or not at all.
 */
export async function appendBuildLogRows(workspaceId: string, deploymentId: string, expected: BuildLogPosition | undefined, rows: readonly BuildLogRow[], signal: AbortSignal): Promise<void> {
  if (!rows.length) return;
  signal.throwIfAborted();
  const buildId = rows[0].src.build;
  const body = (r: BuildLogRow) => ({ type: "log" as const, stepId: BUILD_STEP, stream: r.stream, line: r.line, src: r.src });
  if (!isPostgres()) {
    const { appendEvent, readEvents } = await import("@/lib/db/store");
    // No await from here to the last append, so nothing else in this process can come between.
    const events = readEvents(deploymentId);
    if (!same(newestPosition(events, buildId), expected)) throw new BuildLogMovedError();
    let seq = events.reduce((max, e) => Math.max(max, e.seq), -1);
    for (const r of rows) appendEvent({ ts: r.ts, deploymentId, seq: ++seq, ...body(r) } satisfies DeploymentEvent);
    return;
  }
  const { restAsync } = await import("@/lib/db/pg/sync-rest");
  const newest = async (): Promise<number> => {
    const query = new URLSearchParams({ select: "seq", deployment_id: `eq.${deploymentId}`, order: "seq.desc", limit: "1" });
    const found = await restAsync({ method: "GET", table: "deployment_events", op: "read", path: `deployment_events?${query}` }, { signal, timeoutMs: 5000, maxResponseBytes: 4096 });
    return found.rows.length ? Number(found.rows[0].seq) : -1;
  };
  for (let attempt = 1; ; attempt++) {
    const first = (await newest()) + 1;
    if (!same(await readBuildLogPosition(workspaceId, deploymentId, buildId, signal), expected)) throw new BuildLogMovedError();
    try {
      await restAsync({ method: "POST", table: "deployment_events", op: "append build output", path: "deployment_events", prefer: "return=minimal",
        body: rows.map((r, i) => ({ deployment_id: deploymentId, workspace_id: workspaceId, seq: first + i, ts: r.ts, body: body(r) })) }, { signal, timeoutMs: 5000, maxResponseBytes: 64 * 1024 });
      return;
    } catch (error) {
      if (attempt >= MAX_SEQ_ATTEMPTS || !(error instanceof Error) || !/duplicate key/i.test(error.message)) throw error;
    }
  }
}

/**
 * Call only after scoping the deployment to the authenticated workspace. No provider adapter is involved.
 * `buildOutput` is the reader's `logs.read` decision (`buildLogAccess`); copied output is left out without it.
 */
export async function readDeploymentLogSnapshot(workspaceId: string, d: Deployment, view: DeploymentLogView, signal: AbortSignal,
  options: { before?: number; output?: ProviderOutput; buildOutput?: boolean } = {}): Promise<DeploymentLogSnapshot> {
  signal.throwIfAborted();
  const buildOutput = options.buildOutput === true;
  const rows = isPostgres() ? await fromPostgres(workspaceId, d.id, view, options.before, buildOutput, signal) : await fromFile(d.id, view, options.before, buildOutput, signal);
  return {
    deploymentId: d.id,
    view,
    origin: d.executor === "workflow" ? "workflow-journal" : "engine-journal",
    providerOutput: options.output?.state ?? "not-collected",
    providerReason: options.output?.reason ?? null,
    runStatus: d.status,
    buildStep: d.steps.find(step => step.id === BUILD_STEP)?.status ?? null,
    ...rows,
  };
}
