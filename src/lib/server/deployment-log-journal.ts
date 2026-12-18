import { open } from "node:fs/promises";
import path from "node:path";
import { stepRowId } from "@/lib/bridge/steps";
import { isPostgres } from "@/lib/db/store";
import { env } from "@/lib/env";
import type { Deployment } from "@/lib/domain/types";
import { redactText, truncateUtf8 } from "@/lib/machines/redact";
import {
  DEPLOYMENT_LOG_LIMIT,
  type DeploymentJournalLine,
  type DeploymentLogSnapshot,
  type DeploymentLogView,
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
};

/** Serialize only known log fields. Labels, log bodies and old provider notes are not instructions. */
export function readJournalLine(row: Candidate): DeploymentJournalLine | undefined {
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
  return { seq, ts: new Date(ts).toISOString(), stepId, stream, line: clipped.text + (clipped.truncated ? "…" : "") };
}

type Rows = { limited: boolean; lines: DeploymentJournalLine[] };
const page = (values: Map<number, DeploymentJournalLine>, incomplete: boolean): Rows => ({
  limited: incomplete || values.size > DEPLOYMENT_LOG_LIMIT,
  lines: [...values.values()].sort((a, b) => a.seq - b.seq).slice(-DEPLOYMENT_LOG_LIMIT),
});

async function fromFile(deploymentId: string, view: DeploymentLogView, signal: AbortSignal): Promise<Rows> {
  // The file backend is for local work. Do not rehydrate the unbounded event
  // log or the event-tail cache just to open a recent view. Count this as a
  // partial window even if the omitted bytes might be from another run.
  const file = await open(path.join(env().ZENITH_DATA, "events.jsonl"), "r").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return undefined;
    throw err;
  });
  if (!file) return { lines: [], limited: false };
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
        (view === "build" && row.stepId !== BUILD_STEP)) continue;
      const line = readJournalLine(row);
      if (line) lines.set(line.seq, line);
      else limited = true;
    }
    return page(lines, limited);
  } finally {
    await file.close();
  }
}

async function fromPostgres(workspaceId: string, deploymentId: string, view: DeploymentLogView, signal: AbortSignal): Promise<Rows> {
  const { restAsync } = await import("@/lib/db/pg/sync-rest");
  // Service-role REST is not a workspace grant. Require both owning ids in the
  // query, then recheck the returned rows before rendering any log text.
  const query = new URLSearchParams({
    select: "deployment_id,workspace_id,seq,ts,step_id:body->>stepId,stream:body->>stream,line:body->>line",
    deployment_id: `eq.${deploymentId}`,
    workspace_id: `eq.${workspaceId}`,
    "body->>type": "eq.log",
    order: "seq.desc",
    limit: String(DEPLOYMENT_LOG_LIMIT + 1),
  });
  if (view === "build") query.set("body->>stepId", `eq.${BUILD_STEP}`);
  const { rows } = await restAsync({
    method: "GET", table: "deployment_events", op: "read deployment log",
    path: `deployment_events?${query}`,
  }, { signal, timeoutMs: 5000, maxResponseBytes: MAX_SOURCE_BYTES });
  if (rows.length > DEPLOYMENT_LOG_LIMIT + 1 || rows.some(row =>
    row?.workspace_id !== workspaceId || row.deployment_id !== deploymentId ||
    (view === "build" && row.step_id !== BUILD_STEP)
  )) throw new Error("The journal did not match the requested deployment.");
  const lines = new Map<number, DeploymentJournalLine>();
  for (const row of rows) {
    const line = readJournalLine({ ...row, stepId: row.step_id });
    if (line) lines.set(line.seq, line);
  }
  return page(lines, rows.length !== lines.size);
}

/** Call only after scoping the deployment to the authenticated workspace. No provider adapter is involved. */
export async function readDeploymentLogSnapshot(workspaceId: string, d: Deployment, view: DeploymentLogView, signal: AbortSignal): Promise<DeploymentLogSnapshot> {
  signal.throwIfAborted();
  const rows = isPostgres() ? await fromPostgres(workspaceId, d.id, view, signal) : await fromFile(d.id, view, signal);
  return {
    deploymentId: d.id,
    view,
    origin: d.executor === "workflow" ? "workflow-journal" : "engine-journal",
    providerOutput: "not-collected",
    runStatus: d.status,
    buildStep: d.steps.find(step => step.id === BUILD_STEP)?.status ?? null,
    ...rows,
  };
}
