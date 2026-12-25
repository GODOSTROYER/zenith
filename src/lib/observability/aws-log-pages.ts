/**
 * Newest-first pages of CloudWatch runtime logs for a screen.
 *
 * `FilterLogEvents` returns events oldest first, so "the latest 100 lines" is
 * found by walking back from the end of the range in windows. A window too
 * busy to drain inside its page budget is made smaller and read again, so the
 * newest lines are never the ones that go missing; a quiet window grows.
 *
 * Paging is stateless. A line's id is its millisecond plus a digest of its
 * CloudWatch identity, lines sort by (time descending, digest), and a cursor
 * is the id of the last line shown. A cursor only says where to continue:
 * groups, range and scope come from the server on every call.
 *
 * What a line may show can depend on the lines before it: it may be inside a
 * private key, or be the second half of a line the log driver cut. So the
 * lines a page shows are masked over everything the walk read, plus enough
 * earlier events of the same stream to know that state. Where those cannot be
 * read, lines are masked until the state is known.
 *
 * Every read is bounded in calls, time, lines and bytes. When a bound stops
 * the walk, the page is still correct down to `floor` and the cursor carries
 * on from there.
 */
import { createHash } from "node:crypto";
import { CloudWatchLogsClient, FilterLogEventsCommand, GetLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs";
import type { SignalCode } from "@/lib/view/project-views-signals";
import { SourceTimeoutError, throwIfAborted } from "./abort";
import { cleanLogText, joinSplitEvents, LOG_LINE_MAX_BYTES, KEY_MAX_LINES, KeyBlockMask, neutralizeControls } from "./log-text";
import { inferSeverity, severityRank } from "./normalize";
import { abortable, mapPool } from "./sources/util";

export interface LogGroupTarget { serviceId: string; group: string }
export interface RuntimeLogLine {
  id: string;
  serviceId: string;
  ts: string;
  level: "info" | "warn" | "error";
  message: string;
  /** first eight characters of the ECS task that wrote it, when the stream names one */
  task?: string;
}
export interface RuntimeLogPage {
  lines: RuntimeLogLine[];
  nextCursor: string | null;
  /** services whose group could not be read; the others are still shown */
  failed: { serviceId: string; code: SignalCode }[];
}
export interface LogPageInput {
  targets: readonly LogGroupTarget[];
  from: number;
  to: number;
  limit: number;
  warnOnly?: boolean;
  /** the id of the last line already shown */
  cursor?: string;
}

const MAX_CALLS = 10;
const PAGE_EVENTS = 1000;
const PAGES_PER_WINDOW = 2;
const FIRST_WINDOW_MS = 5 * 60_000;
const SOFT_DEADLINE_MS = 8000;
/** Reading what came before the lines of a page, per stream: calls, events per call, and time for all of them. */
const CONTEXT_CALLS = 4;
const CONTEXT_EVENTS = 250;
const CONTEXT_STREAMS = 25;
const CONTEXT_DEADLINE_MS = 5000;
/** Docker cuts a line at 16 KiB; an event this long may continue in the next one of its stream. */
const SPLIT_CHARS = 16_000;
const POSITION = /^(\d{1,16})\.([0-9a-f]{1,16})$/;
const ECS_TASK = /^[^/]+\/[^/]+\/([0-9a-f]{8})[0-9a-f-]*$/;

interface Position { at: number; key: string }
export function parsePosition(value: string | undefined): Position | undefined {
  const m = value ? POSITION.exec(value) : null;
  const at = m ? Number(m[1]) : NaN;
  return m && Number.isSafeInteger(at) ? { at, key: m[2] } : undefined;
}
const after = (a: Position, b: Position) => a.at !== b.at ? b.at - a.at : a.key < b.key ? -1 : a.key > b.key ? 1 : 0;

/** AWS error → a state a person can act on. Names only; the provider's text is never read. */
export function awsErrorCode(error: unknown): SignalCode {
  const name = error instanceof Error ? error.name : "";
  if (/AccessDenied|NotAuthorized|UnrecognizedClient|InvalidClientToken|InvalidSignature|ExpiredToken|AuthFailure|Forbidden/i.test(name)) return "access_refused";
  if (/Throttl|TooManyRequests|LimitExceeded|RequestLimit|SlowDown/i.test(name)) return "throttled";
  if (/ResourceNotFound/i.test(name)) return "source_missing";
  return "failed";
}

interface Raw { at: number; key: string; stream: string; message: string }
type Entry = Position & RuntimeLogLine;
type Level = RuntimeLogLine["level"];

const byStream = (events: readonly Raw[]): Map<string, Raw[]> => {
  const streams = new Map<string, Raw[]>();
  for (const e of [...events].sort((a, b) => a.at - b.at)) {
    const list = streams.get(e.stream);
    if (list) list.push(e); else streams.set(e.stream, [e]);
  }
  return streams;
};

/** One stream's events, oldest first, as whole lines without terminal sequences. Not masked. */
const wholeLines = (events: readonly Raw[]): Raw[] =>
  joinSplitEvents(events, (x) => x.message.length >= SPLIT_CHARS && !x.message.endsWith("\n")).map((e) => ({ ...e, message: neutralizeControls(e.message) }));

function levelOf(message: string): Level {
  const rank = severityRank(inferSeverity(message.slice(0, LOG_LINE_MAX_BYTES)).severity);
  return rank >= severityRank("error") ? "error" : rank >= severityRank("warn") ? "warn" : "info";
}

/** The last events of a stream before `at`, oldest first. `whole`: nothing older can matter, or nothing older exists. */
async function eventsBefore(client: CloudWatchLogsClient, group: string, stream: string, at: number, signal: AbortSignal): Promise<{ events: Raw[]; whole: boolean }> {
  let events: Raw[] = [], token: string | undefined;
  try {
    for (let call = 0; call < CONTEXT_CALLS; call++) {
      const page = await abortable(client.send(new GetLogEventsCommand({ logGroupName: group, logStreamName: stream, endTime: at, startFromHead: false, limit: CONTEXT_EVENTS,
        ...(token ? { nextToken: token } : {}) }), { abortSignal: signal }), signal);
      events = [...(page.events ?? []).flatMap((e) => typeof e.timestamp === "number" && e.timestamp < at && typeof e.message === "string" ? [{ at: e.timestamp, key: "", stream, message: e.message }] : []), ...events];
      // The same token again is how CloudWatch says the stream has nothing older.
      if (page.nextBackwardToken && page.nextBackwardToken === token) return { events, whole: true };
      if (!page.nextBackwardToken) break;
      token = page.nextBackwardToken;
      if (wholeLines(events).length > KEY_MAX_LINES) break;
    }
  } catch { /* what is missing is masked */ }
  return { events, whole: false };
}

/**
 * The lines of one group at or after `cut`, masked with what came before them. A line that began before `floor`
 * belongs to an older page and is left out here.
 */
async function maskedLines(client: CloudWatchLogsClient, target: LogGroupTarget, streams: ReadonlyMap<string, Raw[]>, wanted: readonly string[], floor: number, cut: number, signal: AbortSignal): Promise<Entry[]> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(CONTEXT_DEADLINE_MS)]);
  const read = await mapPool(wanted, 5, signal, async (stream) => ({ stream,
    before: stream && wanted.indexOf(stream) < CONTEXT_STREAMS ? await eventsBefore(client, target.group, stream, floor, deadline) : { events: [], whole: false } }));
  throwIfAborted(signal);
  return read.flatMap(({ stream, before }) => {
    const mask = new KeyBlockMask(0, !before.whole), task = ECS_TASK.exec(stream)?.[1], out: Entry[] = [];
    for (const e of wholeLines([...before.events, ...streams.get(stream)!])) {
      const text = mask.apply(e.message);
      if (e.at < cut || e.at < floor || !e.message.trim()) continue;
      const message = cleanLogText(text).trimEnd();
      if (message) out.push({ at: e.at, key: e.key, id: `${e.at}.${e.key}`, serviceId: target.serviceId, ts: new Date(e.at).toISOString(), level: levelOf(e.message), message, ...(task ? { task } : {}) });
    }
    return out;
  });
}

/** One group, newest first. Complete down to `floor`; `floor === from` means nothing older is left. */
async function readGroup(client: CloudWatchLogsClient, target: LogGroupTarget, input: LogPageInput, end: number, soft: AbortSignal, signal: AbortSignal) {
  const linked = AbortSignal.any([signal, soft]);
  const start = input.cursor ? parsePosition(input.cursor) : undefined;
  const wanted = (l: Position & { level: Level }) => (!input.warnOnly || l.level !== "info") && (!start || after(l, start) > 0);
  const read: Raw[] = [];
  let shown: (Position & { stream: string; level: Level })[] = [];
  let floor = end + 1, to = end, size = FIRST_WINDOW_MS, calls = 0;
  try {
    while (to >= input.from && calls < MAX_CALLS) {
      const from = Math.max(input.from, to - size + 1);
      const raw = new Map<string, Raw>();
      let token: string | undefined, pages = 0;
      do {
        throwIfAborted(linked);
        const page = await abortable(client.send(new FilterLogEventsCommand({
          logGroupName: target.group, startTime: from, endTime: to, limit: PAGE_EVENTS, ...(token ? { nextToken: token } : {}),
        }), { abortSignal: linked }), linked);
        calls++; pages++;
        for (const e of page.events ?? []) {
          if (typeof e.timestamp !== "number" || typeof e.message !== "string" || e.timestamp < from || e.timestamp > to) continue;
          const stream = e.logStreamName ?? "";
          const identity = e.eventId ?? `${e.timestamp}\n${e.ingestionTime ?? ""}\n${e.message}`;
          const key = createHash("sha256").update(`${target.group}\n${stream}\n${identity}`).digest("hex").slice(0, 16);
          raw.set(key, { at: e.timestamp, key, stream, message: e.message });
        }
        token = page.nextToken;
      } while (token && pages < PAGES_PER_WINDOW && calls < MAX_CALLS);
      if (token && from < to && calls < MAX_CALLS) {
        // Too busy: what was read is the oldest part of the window. Look at a smaller, newer one instead.
        size = Math.max(1, Math.floor((to - from + 1) / 10));
        continue;
      }
      // Out of calls with a window half read: its newest lines are unknown, so none of it is shown.
      if (token && from < to) break;
      read.push(...raw.values());
      shown = shown.concat([...byStream([...raw.values()]).values()].flatMap(wholeLines).filter((l) => l.message.trim())
        .map(({ at, key, stream, message }) => ({ at, key, stream, level: levelOf(message) })).filter(wanted));
      floor = from;
      if (shown.length > input.limit) break;
      to = from - 1;
      size = Math.min(size * 4, 7 * 86_400_000);
    }
    // Not one complete window: saying "no logs" would be wrong.
    if (floor > end) throw new Error("The newest window could not be read within its limits.");
  } catch (error) {
    if (!soft.aborted || signal.aborted) throw error;
    if (floor > end) throw new SourceTimeoutError(SOFT_DEADLINE_MS);
  }
  // Only what this page can show is masked and returned, so only its streams need their earlier events.
  const cut = shown.length > input.limit ? shown.sort(after)[input.limit].at : floor;
  const streams = byStream(read);
  const found = await maskedLines(client, target, streams, [...new Set(shown.filter((l) => l.at >= cut).map((l) => l.stream))], floor, cut, signal);
  return { found: found.filter(wanted), floor: cut };
}

export async function readLogPage(client: CloudWatchLogsClient, input: LogPageInput, signal: AbortSignal): Promise<RuntimeLogPage> {
  const start = parsePosition(input.cursor);
  const end = start ? Math.min(start.at, input.to) : input.to;
  if (end < input.from) return { lines: [], nextCursor: null, failed: [] };
  const soft = AbortSignal.timeout(SOFT_DEADLINE_MS);
  const reads = await mapPool(input.targets, 4, signal, async (target) => {
    try { return { target, ...await readGroup(client, target, input, end, soft, signal) }; }
    catch (error) {
      throwIfAborted(signal);
      return { target, code: awsErrorCode(error) };
    }
  });
  const failed = reads.flatMap((r) => "code" in r && r.code ? [{ serviceId: r.target.serviceId, code: r.code }] : []);
  const good = reads.flatMap((r) => "found" in r && r.found ? [r] : []);
  // Older than this, some group has not been read yet, so its lines would be missing from the middle of the page.
  const floor = Math.max(input.from, ...good.map((r) => r.floor));
  const lines = good.flatMap((r) => r.found).filter((l) => l.at >= floor).sort(after);
  const page = lines.slice(0, input.limit);
  const nextCursor = lines.length > input.limit ? page.at(-1)!.id
    : good.length > 0 && floor > input.from && floor <= end ? `${floor - 1}.0` : null;
  return { lines: page.map(({ at: _at, key: _key, ...line }) => line), nextCursor, failed };
}

/** The one line an id names, looked up by its own millisecond. */
export async function readLogLine(client: CloudWatchLogsClient, targets: readonly LogGroupTarget[], id: string, range: { from: number; to: number }, signal: AbortSignal): Promise<RuntimeLogLine | null> {
  const position = parsePosition(id);
  if (!position || position.at < range.from || position.at > range.to) return null;
  const page = await readLogPage(client, { targets, from: position.at, to: position.at, limit: 1000 }, signal);
  return page.lines.find((l) => l.id === id) ?? null;
}
