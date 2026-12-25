/**
 * One service's real log lines as a tail for the event stream.
 *
 * Each step asks for the newest page and keeps what this connection has not
 * sent. CloudWatch accepts lines late, so a step looks back a minute past the
 * newest line and drops repeats by id. The number a client resumes from is the
 * line's millisecond times 1,000 plus its place within that millisecond.
 */
import { liveLogs, type LiveRequest } from "./live";
import type { SignalUnavailable } from "@/lib/view/project-views-signals";

export interface TailLine { seq: number; ts: string; line: string; stream: "stdout"; level: string; revision?: string | null }
export const TAIL_STEP_MS = 10_000;
const LATE_MS = 60_000;
const BACKLOG_MS = 60 * 60_000;
const SENT_MAX = 2000;

export function createLiveTail(req: LiveRequest, serviceId: string, options: { after: number; notBefore?: number; attribute?: (at: number) => string | null; now?: () => number }) {
  const now = options.now ?? Date.now;
  const resume = options.after >= 1000 ? options.after : -1;
  let newest = resume > 0 ? Math.floor(resume / 1000) : 0;
  let next = 0, reported: string | undefined;
  const sent = new Set<string>();
  const place = new Map<number, number>();
  return async (): Promise<{ lines: TailLine[]; unavailable?: SignalUnavailable }> => {
    if (now() < next) return { lines: [] };
    next = now() + TAIL_STEP_MS;
    const from = Math.max(options.notBefore ?? 0, newest ? newest - LATE_MS : now() - BACKLOG_MS);
    // Rounded so that people watching the same service share a read.
    const answer = await liveLogs(req, { services: [serviceId], from: Math.floor(from / 60_000) * 60_000 });
    if (!answer.ok) {
      const again = reported === answer.reason.code;
      reported = answer.reason.code;
      return again ? { lines: [] } : { lines: [], unavailable: answer.reason };
    }
    reported = undefined;
    const lines: TailLine[] = [];
    for (const l of [...answer.value.lines].reverse()) {
      if (sent.has(l.id)) continue;
      sent.add(l.id);
      const at = Date.parse(l.ts), n = place.get(at) ?? 0;
      place.set(at, Math.min(n + 1, 999));
      const seq = at * 1000 + n;
      newest = Math.max(newest, at);
      if (seq <= resume) continue;
      lines.push({ seq, ts: l.ts, line: l.message, stream: "stdout", level: l.level, ...(options.attribute ? { revision: options.attribute(at) } : {}) });
    }
    if (sent.size > SENT_MAX) for (const id of [...sent].slice(0, sent.size - SENT_MAX)) sent.delete(id);
    for (const at of place.keys()) if (at < newest - 2 * LATE_MS) place.delete(at);
    return { lines };
  };
}
