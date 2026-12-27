/**
 * SSE: replay from `?after=<seq>` then tail.
 *
 * The stream ends 2s after the deployment reaches a terminal status, giving
 * late events (final outputs) time to land. Reconnecting with the last seq
 * replays everything missed — a refresh mid-deploy loses nothing.
 *
 * Each 300ms tick is one keyed read of the log:
 *
 *  - file store — `readEvents` keeps a byte cursor into the JSONL, so a poll
 *    parses only what was appended since the last one;
 *  - Postgres — `readEventsAsync` is a range read on the primary key
 *    `(deployment_id, seq)`, index-only, never a scan. It is the async reader
 *    on purpose: the synchronous one blocks the event loop for its round trip,
 *    and a tailing client must not do that 200 times a minute.
 *
 * Copied build output is sent only while the reader's own `logs.read` decision allows it, asked again every few
 * seconds. Otherwise those lines are left out and one `build-output` event says why; steps and notes go on.
 *
 * The terminal check follows the same split. `q.deployment()` is live on the
 * file store, but on Postgres it reads the snapshot this request loaded at
 * connect, which never changes while the stream is open — so the status the
 * log itself reports wins when the stream has seen one. Every transition emits
 * a `status` event, so that is the same answer, one poll earlier.
 */
import { isPostgres, q, readEvents } from "@/lib/db/store";
import { readEventsAsync } from "@/lib/db/pg/history";
import type { DeploymentEvent, DeploymentStatus } from "@/lib/domain/types";
import { followsStatus } from "@/lib/domain/deployment-status";
import { buildLogScope } from "@/lib/observability/live-scope";
import { buildLogGate, refreshBuildLogs } from "@/lib/observability/build-logs";
import { intParam, membershipCheck, requireWorkspace, resolveActor, route, scopedDeployment } from "@/lib/server/context";
import { isBuildOutput, readJournalLine } from "@/lib/server/deployment-log-journal";
import { sseResponse, type SseEvent } from "@/lib/server/sse";

export const dynamic = "force-dynamic";

const TERMINAL: DeploymentStatus[] = ["succeeded", "failed", "rolled_back", "cancelled"];
const LINGER_MS = 2_000;

export const GET = route<{ id: string }>(async (req, { id }) => {
  // Bound to the caller's workspace, same as the deployment's own GET: a
  // foreign id 404s exactly like a missing one, so the id space stays
  // unenumerable through the event log too.
  const deployment = scopedDeployment(id);

  // The default bounds stop at 1,000, which would replay a long journal on every reconnect.
  let cursor = intParam(req, "after", -1, { min: -1, max: Number.MAX_SAFE_INTEGER });
  let terminalSince: number | null = null;
  const builds = buildLogScope(requireWorkspace().id, await resolveActor(req), deployment);
  const mayRead = builds && buildLogGate(builds);
  let told: string | undefined;
  /** the newest status the log has reported on this connection */
  let streamed: DeploymentStatus | undefined;

  // Membership is re-checked on every poll, not just here at connect — a
  // deployment log is a live read and losing access has to stop it.
  return sseResponse(req.signal, membershipCheck(), async () => {
    const events: DeploymentEvent[] = isPostgres()
      ? await readEventsAsync(deployment.id, cursor, { signal: req.signal })
      : readEvents(deployment.id, cursor);
    for (const e of events) {
      cursor = Math.max(cursor, e.seq);
      // A stale status appended after a terminal one (a superseded writer)
      // must not reopen the stream: it would never send `done`.
      if (e.type === "status" && (!streamed || followsStatus(streamed, e.status))) streamed = e.status;
    }

    const status = streamed ?? q.deployment(deployment.id)?.status;
    if (status && TERMINAL.includes(status)) {
      terminalSince ??= Date.now();
      if (Date.now() - terminalSince > LINGER_MS && events.length === 0) return null;
    } else {
      terminalSince = null;
    }

    // Copies new build output into the journal, which the next tick then streams. Shared and paced; never awaited here.
    if (builds && !terminalSince) void refreshBuildLogs(builds);

    const access = events.some((e) => e.type === "log" && isBuildOutput(e)) ? await mayRead?.() : undefined;
    const buildOutput = access?.allowed === true, out: SseEvent[] = [];
    if (buildOutput) told = undefined;
    else if (access && !access.allowed && told !== access.reason.code) {
      told = access.reason.code;
      out.push({ event: "build-output", data: { state: "unavailable", reason: access.reason } });
    }
    return out.concat(events.flatMap((e): SseEvent[] => {
      if (e.type !== "log") return [{ event: e.type, id: e.seq, data: e }];
      const line = e.deploymentId === deployment.id ? readJournalLine(e, { buildOutput }) : undefined;
      return line ? [{ event: "log", id: e.seq, data: { ...line, type: "log", deploymentId: deployment.id } }] : [];
    }));
  });
});
