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
 * Every read is bounded in calls, time, lines and bytes. When a bound stops
 * the walk, the page is still correct down to `floor` and the cursor carries
 * on from there.
 */
import { createHash } from "node:crypto";
import { CloudWatchLogsClient, FilterLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs";
import type { SignalCode } from "@/lib/view/project-views-signals";
import { SourceTimeoutError, throwIfAborted } from "./abort";
import { cleanLogText, joinSplitEvents, KeyBlockMask } from "./log-text";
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

/** Join, redact and classify the events of one group, stream by stream. */
function entries(serviceId: string, events: readonly Raw[]): Entry[] {
  const streams = new Map<string, Raw[]>();
  for (const e of [...events].sort((a, b) => a.at - b.at)) {
    const list = streams.get(e.stream);
    if (list) list.push(e); else streams.set(e.stream, [e]);
  }
  const out: Entry[] = [];
  for (const [stream, list] of streams) {
    const mask = new KeyBlockMask();
    for (const e of joinSplitEvents(list, (x) => x.message.length >= SPLIT_CHARS && !x.message.endsWith("\n"))) {
      const message = cleanLogText(mask.apply(e.message)).trimEnd();
      if (!message) continue;
      const rank = severityRank(inferSeverity(message).severity);
      const task = ECS_TASK.exec(stream)?.[1];
      out.push({ at: e.at, key: e.key, id: `${e.at}.${e.key}`, serviceId, ts: new Date(e.at).toISOString(),
        level: rank >= severityRank("error") ? "error" : rank >= severityRank("warn") ? "warn" : "info", message, ...(task ? { task } : {}) });
    }
  }
  return out;
}

/** One group, newest first. Complete down to `floor`; `floor === from` means nothing older is left. */
async function readGroup(client: CloudWatchLogsClient, target: LogGroupTarget, input: LogPageInput, end: number, soft: AbortSignal, signal: AbortSignal) {
  const linked = AbortSignal.any([signal, soft]);
  const start = input.cursor ? parsePosition(input.cursor) : undefined;
  const found: Entry[] = [];
  let floor = end + 1, to = end, size = FIRST_WINDOW_MS, calls = 0;
  const partial = () => ({ found, floor });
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
      const batch = entries(target.serviceId, [...raw.values()]).filter((l) =>
        (!input.warnOnly || l.level !== "info") && (!start || after(l, start) > 0));
      found.push(...batch);
      floor = from;
      if (found.length > input.limit) break;
      to = from - 1;
      size = Math.min(size * 4, 7 * 86_400_000);
    }
    // Not one complete window: saying "no logs" would be wrong.
    if (floor > end) throw new Error("The newest window could not be read within its limits.");
  } catch (error) {
    if (!soft.aborted || signal.aborted) throw error;
    if (floor > end) throw new SourceTimeoutError(SOFT_DEADLINE_MS);
  }
  return partial();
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
