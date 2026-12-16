/**
 * Logs stubs — slice S5 (09 Logs, 07 "View log entry", 27 "View logs").
 *
 * Today logs are per-service SSE feeds from the log simulator
 * (`GET /api/logs/:envId/:serviceId`, `simulated: true`) fanned in on the
 * client: no server-side merge, no resources, no revision filter, no entry ids
 * and no per-entry explanation. Deployment narration exists as
 * `DeploymentEvent` `type: "log"`.
 */
import { readStub } from "./define";
import { EXAMPLE_NOW, nameKey, shiftMinutes } from "./example";
import type { NodeRef, RuntimeProvenance } from "./shared";

export type LogLevel = "info" | "warn" | "error";

export interface LogEntry {
  id: string;
  ts: string;
  level: LogLevel;
  /** node id (service or resource) */
  serviceId: string;
  message: string;
  revisionNumber: number;
  deploymentId?: string;
}

export interface LogQuery {
  revision?: number;
  serviceIds?: string[];
  level?: LogLevel | "warn_or_worse";
  since?: string;
  until?: string;
  cursor?: string;
  limit?: number;
}

export interface LogPage extends RuntimeProvenance {
  entries: LogEntry[];
  nextCursor?: string;
}

export interface LogEntryDetail extends RuntimeProvenance {
  entry: LogEntry;
  /** "Each entry explains what happened": one or two plain sentences */
  explanation: string;
  relatedDeploymentId?: string;
  relatedAlertId?: string;
  /** entries just before and after, oldest first */
  surrounding: LogEntry[];
}

export interface LogHints {
  nodes: NodeRef[];
  /** the environment's live revision number ("Revision 2") */
  revisionNumber?: number;
  deploymentId?: string;
  now?: string;
}

/** The design's startup sequence (09), seconds after the deploy at 09:41:00. */
const SCRIPT: { s: number; node: string; level: LogLevel; message: string; explanation: string }[] = [
  { s: 0, node: "api", level: "info", message: "Preparing API", explanation: "The new revision of the API began starting." },
  { s: 1, node: "web", level: "info", message: "Website ready", explanation: "The website started and accepts requests." },
  { s: 1, node: "api", level: "info", message: "Started Node.js 20", explanation: "The API's runtime started." },
  { s: 2, node: "api", level: "warn", message: "Cache miss during startup", explanation: "The API asked the cache for data it did not have yet, so it read from the database instead. This is expected right after a deploy; the cache warmed up a second later." },
  { s: 3, node: "api", level: "info", message: "Cache initialized", explanation: "The API's cache is warm." },
  { s: 4, node: "postgres", level: "info", message: "Connection ready", explanation: "The database accepted connections from the API." },
  { s: 4, node: "worker", level: "info", message: "Worker started", explanation: "The background worker started taking jobs." },
  { s: 5, node: "redis", level: "info", message: "Cache ready", explanation: "The cache accepted connections." },
  { s: 5, node: "api", level: "info", message: "Health check passed", explanation: "The API answered its health check, so it can receive traffic." },
  { s: 6, node: "api", level: "info", message: "3 of 3 instances ready", explanation: "Every API instance passed its checks; traffic switched to this revision." },
];

/** The example id of the design's warning entry — `notices.latest` links to it. */
export const EXAMPLE_WARNING_ENTRY = "log-3";

const PROVENANCE: RuntimeProvenance = { simulated: true, source: "example" };

function entriesFor(_environmentId: string, hints: LogHints): (LogEntry & { explanation: string })[] {
  const deployedAt = shiftMinutes(hints.now ?? EXAMPLE_NOW, -16);
  const byName = new Map(hints.nodes.map((n) => [nameKey(n.name), n]));
  const fallback = hints.nodes[0];
  return SCRIPT.flatMap((line, i) => {
    const node = byName.get(line.node) ?? (line.node === "api" ? fallback : undefined);
    if (!node) return [];
    return [
      {
        id: `log-${i}`,
        ts: new Date(new Date(deployedAt).getTime() + line.s * 1000).toISOString(),
        level: line.level,
        serviceId: node.id,
        message: line.message,
        revisionNumber: hints.revisionNumber ?? 2,
        ...(hints.deploymentId ? { deploymentId: hints.deploymentId } : {}),
        explanation: line.explanation,
      },
    ];
  });
}

const strip = ({ explanation: _explanation, ...entry }: LogEntry & { explanation: string }): LogEntry => entry;

const query = readStub(
  {
    id: "logs.query",
    kind: "read",
    summary:
      "One merged, filterable log for an environment: app lines from every service and resource plus deployment narration, filtered by revision, services, level (or warnings and worse) and time range, cursor-paged, each entry with a stable id, level, node id, message, revision number and deployment id. Older revisions return deployment narration only, and say so.",
    screens: ["09", "07", "27"],
    replaceWith: "logsim + DeploymentEvent type \"log\"; real: src/lib/observability/sources/{aws-cloudwatch-logs,loki,oci-logging}.ts",
    label: "Example log lines — not from this environment",
  },
  (environmentId: string, q: LogQuery, hints: LogHints): LogPage => {
    const all = entriesFor(environmentId, hints).map(strip);
    const entries = all.filter(
      (e) =>
        (q.revision === undefined || e.revisionNumber === q.revision) &&
        (!q.serviceIds?.length || q.serviceIds.includes(e.serviceId)) &&
        (!q.level || (q.level === "warn_or_worse" ? e.level !== "info" : e.level === q.level)) &&
        (!q.since || e.ts >= q.since) &&
        (!q.until || e.ts <= q.until)
    );
    return { entries: entries.slice(0, q.limit ?? 200), ...PROVENANCE };
  }
);

const entry = readStub(
  {
    id: "logs.entry",
    kind: "read",
    summary:
      "One log entry by id with a plain explanation of what happened, the deployment and alert it relates to, and the entries around it.",
    screens: ["09", "07"],
    replaceWith: "same sources as logs.query (entry ids do not exist today)",
    label: "Example log entry — not from this environment",
  },
  (environmentId: string, entryId: string, hints: LogHints): LogEntryDetail => {
    const all = entriesFor(environmentId, hints);
    const i = Math.max(0, all.findIndex((e) => e.id === entryId));
    const found = all[i] ?? {
      id: entryId,
      ts: hints.now ?? EXAMPLE_NOW,
      level: "info" as const,
      serviceId: hints.nodes[0]?.id ?? "",
      message: "No example entry",
      revisionNumber: hints.revisionNumber ?? 2,
      explanation: "",
    };
    return {
      entry: strip({ ...found, id: entryId }),
      explanation: found.explanation,
      ...(hints.deploymentId ? { relatedDeploymentId: hints.deploymentId } : {}),
      surrounding: all.slice(Math.max(0, i - 2), i + 3).filter((e) => e !== found).map(strip),
      ...PROVENANCE,
    };
  }
);

export const logs = { query, entry } as const;
