/**
 * The two server streams the phone reads, on top of `./sse`.
 *
 *  - `GET /api/deployments/:id/events?after=<seq>` — the deployment's event log
 *    (status, step, log, output). It replays everything after the cursor, then
 *    tails, and says `event: done` about two seconds after the deployment
 *    reaches a terminal status. Reconnecting with the last `seq` loses nothing.
 *  - `GET /api/logs/:envId/:serviceId?after=<seq>` — a service's log tail. It
 *    never ends; the contract's `logs()` is a snapshot, so it is read for a
 *    moment and closed.
 */
import { ZenithError } from "../contract";
import { asDeploymentEvent, asLogLine, isTerminalStatus, snapshotEvents, toLogLine, type WireLogLine } from "./adapters";
import { frameJson, parseSseText, pumpSse, streamOf } from "./sse";
import { errorFromBody, TIMED_OUT, type Transport } from "./transport";
import type { Deployment, DeploymentEvent, LogLine } from "@/lib/types";

const RECONNECT_MS = 1200;
const MAX_BACKOFF_MS = 10_000;
const POLL_MS = 1500;
const HELD_MS = 15_000;
/** Statuses that mean the deployment can no longer be read — waiting longer changes nothing. */
const GONE = [401, 403, 404, 410];

/** A streaming server sends its headers at once; one that has not after this long is not streaming. */
const STREAM_OPEN_MS = 8000;

type Connection = "done" | "gone" | "unstreamable" | "stalled" | "broken";

/**
 * Live events for one deployment, replayed from the start.
 *
 * Streaming is the normal path (web, and native through `expo/fetch`). A
 * dropped connection reconnects with the `after` cursor, backing off while the
 * server stays unreachable. Where a response body cannot be streamed it falls
 * back to polling the deployment snapshot. `onDone` fires exactly once, when
 * the deployment is finished (or can no longer be read) — never on unsubscribe.
 */
export function watchDeployment(http: Transport, deploymentId: string, onEvent: (event: DeploymentEvent) => void, onDone?: () => void): () => void {
  const path = `/api/deployments/${encodeURIComponent(deploymentId)}`;
  const state = { closed: false, finished: false, cursor: -1, failures: 0, stalls: 0 };
  let controller: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wake: (() => void) | undefined;

  const live = () => !state.closed && !state.finished;

  const emit = (event: DeploymentEvent) => {
    if (!live()) return;
    try {
      onEvent(event);
    } catch (cause) {
      // A listener that throws must not take the stream down with it.
      console.warn("[zenith] deployment event listener threw", cause);
    }
  };

  const finish = () => {
    if (!live()) return;
    state.finished = true;
    controller?.abort();
    try {
      onDone?.();
    } catch (cause) {
      console.warn("[zenith] deployment done listener threw", cause);
    }
  };

  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      wake = resolve;
      timer = setTimeout(resolve, ms);
    });

  /** GET /api/deployments/:id — the snapshot, "gone" when it cannot be read any more, undefined when the server did not answer. */
  const snapshot = async (): Promise<Deployment | "gone" | undefined> => {
    try {
      return (await http.get<{ deployment: Deployment }>(path)).deployment;
    } catch (cause) {
      return cause instanceof ZenithError && GONE.includes(cause.status) ? "gone" : undefined;
    }
  };

  /** One connection to the event stream: replay after the cursor, then tail until it ends. */
  const connect = async (): Promise<Connection> => {
    controller = new AbortController();
    const res = await http.open(`${path}/events?after=${state.cursor}`, controller.signal, STREAM_OPEN_MS);
    if (!res.ok) {
      controller.abort();
      return GONE.includes(res.status) ? "gone" : "broken";
    }
    const body = streamOf(res);
    if (!body) {
      controller.abort();
      return "unstreamable";
    }
    const seen = { done: false };
    await pumpSse(body, (frame) => {
      if (frame.event === "done") {
        seen.done = true;
        return false;
      }
      // The server says why before it closes a stream; reconnecting then answers with the real status.
      if (frame.event === "error") return false;
      const event = asDeploymentEvent(frameJson(frame));
      // A replay can resend what already arrived; the cursor only moves forward.
      if (!event || event.seq <= state.cursor) return;
      state.cursor = event.seq;
      state.failures = 0;
      state.stalls = 0;
      emit(event);
    });
    return seen.done ? "done" : "broken";
  };

  /**
   * No streaming here: the event route would hold its answer until the
   * deployment ends. Poll the snapshot for status, steps and outputs; once it
   * is terminal the event stream closes by itself (~2 s), so the log lines can
   * be read whole and delivered before `onDone`.
   */
  const poll = async () => {
    let previous: Deployment | undefined;
    let synthetic = 0;
    while (live()) {
      const current = await snapshot();
      if (!live()) return;
      if (current === "gone") return finish();
      if (current) {
        for (const event of snapshotEvents(previous, current, () => --synthetic)) emit(event);
        previous = current;
        if (isTerminalStatus(current.status)) {
          await replayLogLines();
          return finish();
        }
      }
      await sleep(POLL_MS);
    }
  };

  const replayLogLines = async () => {
    controller = new AbortController();
    const guard = setTimeout(() => controller?.abort(), 15_000);
    try {
      const res = await http.open(`${path}/events?after=-1`, controller.signal);
      if (!res.ok) return;
      for (const frame of parseSseText(await res.text())) {
        const event = asDeploymentEvent(frameJson(frame));
        // Status, steps and outputs were already delivered from the snapshots.
        if (event?.type === "log") emit(event);
      }
    } catch {
      // The deployment's outcome is already known from its snapshot; its log
      // lines stay readable on the web.
    } finally {
      clearTimeout(guard);
    }
  };

  const stream = async () => {
    while (live()) {
      const openedAt = Date.now();
      let outcome: Connection;
      try {
        outcome = await connect();
      } catch (cause) {
        outcome = cause instanceof ZenithError && cause.status === TIMED_OUT ? "stalled" : "broken";
      }
      if (!live()) return;
      if (outcome === "done" || outcome === "gone") return finish();
      if (outcome === "unstreamable") return poll();
      // One slow open can be a cold server (a dev build compiling the route). Twice in a row,
      // with no headers from the event route while the server answers everything else, is a
      // fetch (or a proxy) that holds a response until it is complete: streaming will not
      // work on this connection, so poll.
      if (outcome === "stalled" && ++state.stalls >= 2) {
        const current = await snapshot();
        if (!live()) return;
        if (current === "gone") return finish();
        if (current) return poll();
      }

      // A connection that held for a while and then dropped (an idle proxy, a
      // phone that slept) is not a failing server: reconnect promptly.
      if (Date.now() - openedAt > HELD_MS) state.failures = 0;
      state.failures += 1;
      if (state.failures >= 2) {
        // The stream keeps breaking. Ask the snapshot whether anything is left to wait for.
        const current = await snapshot();
        if (!live()) return;
        if (current === "gone" || (current && isTerminalStatus(current.status))) return finish();
      }
      await sleep(Math.min(RECONNECT_MS * 2 ** (state.failures - 1), MAX_BACKOFF_MS));
    }
  };

  void stream();

  return () => {
    state.closed = true;
    controller?.abort();
    if (timer) clearTimeout(timer);
    wake?.();
  };
}

/** How long to wait for the server's first batch after it says the stream is open. */
const FIRST_BATCH_MS = 900;
/** The backlog arrives in one burst; this much silence after a line means it is over. */
const QUIET_MS = 250;
const OPEN_WAIT_MS = 5000;

/**
 * GET /api/logs/:envId/:serviceId?after=-1 — the current backlog of a service's
 * log (the server keeps the newest 200 lines), read from the SSE tail and then
 * closed. Each frame labels itself `simulated`: these lines are generated by
 * the server's log simulator for every provider today.
 */
export async function tailLogs(http: Transport, environmentId: string, serviceId: string, limit: number): Promise<LogLine[]> {
  const controller = new AbortController();
  const res = await http.open(`/api/logs/${encodeURIComponent(environmentId)}/${encodeURIComponent(serviceId)}?after=-1`, controller.signal);
  if (!res.ok) throw await http.errorFrom(res);
  const body = streamOf(res);
  if (!body) {
    controller.abort();
    throw new ZenithError("Service logs arrive as a stream, and this build cannot read streamed responses.", 501, "Open Zenith on the web to read logs.");
  }

  const lines: WireLogLine[] = [];
  const state: { opened: boolean; denial?: ZenithError } = { opened: false };
  let timer = setTimeout(() => controller.abort(), OPEN_WAIT_MS);
  const settleIn = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), ms);
  };

  try {
    await pumpSse(
      body,
      (frame) => {
        if (frame.event === "error") {
          // Lost access, or the generator failed: the frame is the usual { message, fix }.
          state.denial = errorFromBody(500, { error: frameJson(frame) });
          return false;
        }
        if (frame.event === "done") return false;
        if (frame.event !== "log") return;
        const line = asLogLine(frameJson(frame));
        if (!line) return;
        lines.push(line);
        settleIn(QUIET_MS);
      },
      () => {
        // ": open" — the first batch follows immediately; heartbeats later must not extend the wait.
        if (state.opened) return;
        state.opened = true;
        settleIn(FIRST_BATCH_MS);
      },
    );
  } catch {
    // Our own timer closing the tail is the normal ending; anything else is a broken connection.
    if (!controller.signal.aborted) throw new ZenithError(`The log stream from ${http.host} broke off.`, 0, "Check your connection, then retry.");
  } finally {
    clearTimeout(timer);
    controller.abort();
  }

  if (state.denial) throw state.denial;
  return lines.slice(-Math.max(1, limit)).map((line) => toLogLine(line, serviceId));
}
