/**
 * 09 Logs — pure selectors. No React, no store.
 *
 * The rows come from the simulated per-service feeds (`GET /api/logs/:envId/:serviceId`,
 * see `src/lib/logsim/index.ts`). A line arrives as
 * `"<iso> INFO  req=… GET / 200 12ms 10.0.1.4"` on stdout or stderr; this file
 * turns it into a level and a message, merges the feeds into one time-ordered
 * buffer, filters it, and reads/writes the page's URL state.
 */

export type LogLevel = "info" | "warn" | "error";

/** What the SSE route sends per frame (`AppLogLine` + provenance). */
export interface WireLogLine {
  seq: number;
  ts: string;
  line: string;
  stream?: string;
  simulated?: boolean;
  provider?: { id: string; displayName: string };
}

/** One row of the merged table. */
export interface LiveLogLine {
  /** `<serviceId>~<seq>` — stable across reconnects, so replays de-duplicate */
  id: string;
  serviceId: string;
  seq: number;
  ts: string;
  level: LogLevel;
  message: string;
  stream: "stdout" | "stderr";
}

/** The newest lines the page keeps; older ones are dropped and the page says so. */
export const LOG_BUFFER_CAP = 500;

const LEVEL_TOKENS: Record<string, LogLevel> = {
  INFO: "info",
  DEBUG: "info",
  TRACE: "info",
  NOTICE: "info",
  WARN: "warn",
  WARNING: "warn",
  ERROR: "error",
  ERR: "error",
  FATAL: "error",
  CRITICAL: "error",
};

const ISO_PREFIX = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s+/;

/**
 * Level and message of one simulated app line. The level is the token after
 * the timestamp; a line without a known token falls back to its stream
 * (stderr → error, stdout → info).
 */
export function parseAppLine(line: string, stream?: string): { level: LogLevel; message: string; ts?: string } {
  let rest = line.trim();
  let ts: string | undefined;
  const iso = ISO_PREFIX.exec(rest);
  if (iso) {
    ts = iso[1];
    rest = rest.slice(iso[0].length);
  }
  const token = /^([A-Za-z]+)\b:?\s*/.exec(rest);
  const level = token ? LEVEL_TOKENS[token[1].toUpperCase()] : undefined;
  if (token && level) rest = rest.slice(token[0].length);
  return {
    level: level ?? (stream === "stderr" ? "error" : "info"),
    message: rest.trim(),
    ...(ts ? { ts } : {}),
  };
}

export const liveLineId = (serviceId: string, seq: number): string => `${serviceId}~${seq}`;

export function toLiveLine(serviceId: string, wire: WireLogLine): LiveLogLine {
  const parsed = parseAppLine(wire.line, wire.stream);
  return {
    id: liveLineId(serviceId, wire.seq),
    serviceId,
    seq: wire.seq,
    ts: wire.ts || parsed.ts || "",
    level: parsed.level,
    message: parsed.message,
    stream: wire.stream === "stderr" ? "stderr" : "stdout",
  };
}

/** Oldest first; ties by service id then sequence, so the order is stable across feeds. */
export function compareLines(a: LiveLogLine, b: LiveLogLine): number {
  if (a.ts !== b.ts) return a.ts < b.ts ? -1 : 1;
  if (a.serviceId !== b.serviceId) return a.serviceId < b.serviceId ? -1 : 1;
  return a.seq - b.seq;
}

/**
 * Merge new lines into the buffer: de-duplicated by id, time-ordered, the
 * newest `cap` kept. `dropped` counts every line ever pushed out.
 */
export function mergeLines(
  current: readonly LiveLogLine[],
  incoming: readonly LiveLogLine[],
  cap = LOG_BUFFER_CAP,
  droppedBefore = 0
): { lines: LiveLogLine[]; dropped: number } {
  if (incoming.length === 0) return { lines: current as LiveLogLine[], dropped: droppedBefore };
  const seen = new Set(current.map((l) => l.id));
  const fresh: LiveLogLine[] = [];
  for (const l of incoming) {
    if (seen.has(l.id)) continue;
    seen.add(l.id);
    fresh.push(l);
  }
  if (fresh.length === 0) return { lines: current as LiveLogLine[], dropped: droppedBefore };
  const all = [...current, ...fresh].sort(compareLines);
  const over = Math.max(0, all.length - cap);
  return { lines: over ? all.slice(over) : all, dropped: droppedBefore + over };
}

/* --------------------------------- filters -------------------------------- */

export type LevelFilter = "all" | "warn";

export const ALL_SERVICES = "";

export const isWarningOrWorse = (level: LogLevel): boolean => level !== "info";

export function filterLines(
  lines: readonly LiveLogLine[],
  filter: { service?: string; level?: LevelFilter; since?: string }
): LiveLogLine[] {
  const start = filter.since ? Date.parse(filter.since) : Number.NaN;
  return lines.filter(
    (l) =>
      (!Number.isFinite(start) || Date.parse(l.ts) >= start) &&
      (!filter.service || l.serviceId === filter.service) &&
      (filter.level !== "warn" || isWarningOrWorse(l.level))
  );
}

/** "INFO" / "WARN" / "ERROR", as the table prints it. */
export const levelLabel = (level: LogLevel): string => level.toUpperCase();

/** `HH:MM:SS` in UTC, or "" for an unreadable time. */
export function utcTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString().slice(11, 19);
}

/** Up to `n` lines either side of `id` in the merged buffer, without the line itself. */
export function surroundingLines(
  lines: readonly LiveLogLine[],
  id: string,
  n = 3
): { before: LiveLogLine[]; after: LiveLogLine[] } {
  const i = lines.findIndex((l) => l.id === id);
  if (i < 0) return { before: [], after: [] };
  return { before: lines.slice(Math.max(0, i - n), i), after: lines.slice(i + 1, i + 1 + n) };
}

/** What the empty table says for the filter in force. */
export function emptyFilterMessage(
  filter: { level: LevelFilter; serviceName?: string }
): { title: string; body: string } {
  const where = filter.serviceName ? ` from ${filter.serviceName}` : "";
  if (filter.level === "warn")
    return {
      title: `No warnings${where}`,
      body: `None of the lines loaded${where ? where : " so far"} is a warning or an error. Switch to All events to see everything.`,
    };
  return {
    title: `No lines${where} yet`,
    body: "The simulator writes a line every couple of seconds once a service is running. New lines appear here as they arrive.",
  };
}

/* -------------------------------- entry ids ------------------------------- */

/** Ids of the example entries the `logs.entry` stub knows (`log-0` … ), e.g. Overview's notice link. */
export const isExampleEntryId = (id: string): boolean => /^log-\d+$/.test(id);

export type EntryResolution =
  | { kind: "none" }
  | { kind: "live"; line: LiveLogLine }
  | { kind: "example"; id: string }
  | { kind: "pending"; id: string }
  | { kind: "missing"; id: string };

/**
 * Which detail `?entry=` opens: a line in the live buffer; else an example
 * entry from the stub (clearly labelled); else — while the feeds are still
 * replaying — pending; else an entry that is no longer loaded.
 */
export function resolveEntry(
  id: string | undefined,
  lines: readonly LiveLogLine[],
  feedsSettled: boolean
): EntryResolution {
  if (!id) return { kind: "none" };
  const line = lines.find((l) => l.id === id);
  if (line) return { kind: "live", line };
  if (isExampleEntryId(id)) return { kind: "example", id };
  return feedsSettled ? { kind: "missing", id } : { kind: "pending", id };
}

/** The example entry whose explanation illustrates a live line of this level. */
export const exampleEntryForLevel = (level: LogLevel): string => (level === "info" ? "log-0" : "log-3");

/* -------------------------------- URL state ------------------------------- */

export interface LogsUrlState {
  /** revision number; undefined = the live one */
  revision?: number;
  /** service id; undefined = all services */
  service?: string;
  level: LevelFilter;
  /** Inclusive lower bound linked from a real alert. */
  since?: string;
  /** the open entry */
  entry?: string;
}

const OWN_KEYS = ["revision", "service", "level", "since", "entry"] as const;

export function parseLogsUrl(params: Pick<URLSearchParams, "get">): LogsUrlState {
  const rev = Number(params.get("revision"));
  const rawSince = params.get("since");
  const since = rawSince && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(rawSince) && Number.isFinite(Date.parse(rawSince))
    ? new Date(rawSince).toISOString() : undefined;
  const service = params.get("service") ?? "";
  const entry = params.get("entry") ?? "";
  return {
    ...(Number.isSafeInteger(rev) && rev > 0 ? { revision: rev } : {}),
    ...(since ? { since } : {}),
    ...(service ? { service } : {}),
    level: params.get("level") === "warn" ? "warn" : "all",
    ...(entry ? { entry } : {}),
  };
}

/**
 * The query string for `state`, keeping every other param of `base` (`env`
 * first, as `buildProjectHref` writes it). Defaults are left out.
 */
export function serialiseLogsUrl(state: LogsUrlState, base?: string | URLSearchParams): string {
  const prior = new URLSearchParams(base ?? "");
  const out = new URLSearchParams();
  const env = prior.get("env");
  if (env) out.set("env", env);
  for (const [k, v] of prior) {
    if (k === "env" || (OWN_KEYS as readonly string[]).includes(k)) continue;
    out.append(k, v);
  }
  if (state.revision !== undefined) out.set("revision", String(state.revision));
  if (state.service) out.set("service", state.service);
  if (state.level === "warn") out.set("level", "warn");
  if (state.since) out.set("since", state.since);
  if (state.entry) out.set("entry", state.entry);
  const s = out.toString();
  return s ? `?${s}` : "";
}

/* ------------------------------- deployments ------------------------------ */

interface DeploymentLike {
  id: string;
  environmentId: string;
  revisionId: string;
  status: string;
  createdAt: string;
}

/** The newest successful deployment of `revisionId` to `envId` (else the newest of any status). */
export function deploymentForRevision<D extends DeploymentLike>(
  deployments: readonly D[],
  envId: string | undefined,
  revisionId: string | undefined
): D | undefined {
  if (!envId || !revisionId) return undefined;
  const mine = deployments
    .filter((d) => d.environmentId === envId && d.revisionId === revisionId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return mine.find((d) => d.status === "succeeded") ?? mine[0];
}
