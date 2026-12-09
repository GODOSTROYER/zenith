/**
 * Server-sent events without `EventSource` (React Native has none).
 *
 * The server's streams (`src/lib/server/sse.ts`) are plain `text/event-stream`:
 * `id:` carries the replay cursor, `event:` the name, `data:` one JSON line,
 * a blank line ends the frame, and `: …` comment lines are heartbeats. A
 * stream that is finished says so with `event: done`; a caller who lost access
 * gets `event: error` with the usual `{ message, fix }` before it closes.
 *
 * Reading is `fetch` + `response.body.getReader()`, which exists on web and on
 * native through `expo/fetch`. `streamOf` answers whether this runtime can do
 * that, so callers can fall back to polling instead of hanging on a body that
 * never resolves.
 */

export interface SseFrame {
  /** the `event:` name; "message" when the frame had none */
  event: string;
  /** the `id:` of this frame — the cursor to resume after */
  id?: string;
  data: string;
}

/**
 * Incremental parser: feed it text as it arrives, in any chunking.
 * `onComment` fires for `: …` lines (the server's `: open` and heartbeats).
 */
export function createSseParser(onFrame: (frame: SseFrame) => void, onComment?: () => void): { push(text: string): void } {
  let buffer = "";
  let event = "";
  let id: string | undefined;
  let data: string[] = [];

  const dispatch = () => {
    // Per the SSE spec a frame without data is not an event.
    if (data.length) onFrame({ event: event || "message", id, data: data.join("\n") });
    event = "";
    id = undefined;
    data = [];
  };

  const line = (raw: string) => {
    if (raw === "") return dispatch();
    if (raw.startsWith(":")) return onComment?.();
    const colon = raw.indexOf(":");
    const field = colon < 0 ? raw : raw.slice(0, colon);
    let value = colon < 0 ? "" : raw.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value;
    else if (field === "data") data.push(value);
    else if (field === "id") id = value;
  };

  return {
    push(text: string) {
      buffer += text;
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const raw = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        line(raw.endsWith("\r") ? raw.slice(0, -1) : raw);
        newline = buffer.indexOf("\n");
      }
    },
  };
}

/** Every frame in a complete SSE document (a stream read to its end as text). */
export function parseSseText(text: string): SseFrame[] {
  const frames: SseFrame[] = [];
  const parser = createSseParser((frame) => frames.push(frame));
  parser.push(text.endsWith("\n\n") ? text : `${text}\n\n`);
  return frames;
}

interface ByteReader {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
  cancel(reason?: unknown): Promise<void>;
}

export interface StreamBody {
  getReader(): ByteReader;
}

/** The response's readable byte stream, or null when this runtime cannot stream a body. */
export function streamOf(res: { body?: unknown }): StreamBody | null {
  const body = res.body as Partial<StreamBody> | null | undefined;
  return body && typeof body.getReader === "function" && typeof TextDecoder !== "undefined" ? (body as StreamBody) : null;
}

/**
 * Read a stream frame by frame until it ends. Return `false` from `onFrame` to
 * stop early. Resolves when the stream closes or was stopped; rejects when the
 * connection breaks or the request is aborted.
 */
export async function pumpSse(body: StreamBody, onFrame: (frame: SseFrame) => boolean | void, onComment?: () => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let stopped = false;
  const parser = createSseParser((frame) => {
    if (!stopped && onFrame(frame) === false) stopped = true;
  }, onComment);
  try {
    while (!stopped) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value) parser.push(decoder.decode(value, { stream: true }));
    }
  } finally {
    // Not awaited: cancelling a stream that already errored can itself reject or hang.
    try {
      void reader.cancel().catch(() => {});
    } catch {
      /* already released */
    }
  }
}

/** `JSON.parse` that answers undefined instead of throwing on a malformed frame. */
export function frameJson(frame: SseFrame): unknown {
  try {
    return JSON.parse(frame.data);
  } catch {
    return undefined;
  }
}
