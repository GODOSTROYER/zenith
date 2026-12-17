"use client";
/**
 * 09 Logs — the multi-service SSE fan-in.
 *
 * One EventSource per running service on `GET /api/logs/:envId/:serviceId`
 * (the idea of `observe/logs-panel.tsx`, in one hook instead of a component
 * per feed). Lines are batched, merged by time and capped (see
 * `mergeLines`); each feed reports its own state so the page can name the one
 * that failed and retry only that one.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  LOG_BUFFER_CAP,
  mergeLines,
  toLiveLine,
  type LiveLogLine,
  type WireLogLine,
} from "@/lib/view/project-views-logs";

export type FeedState =
  | { state: "connecting" }
  | { state: "open" }
  | { state: "reconnecting"; attempts: number }
  | { state: "error"; message: string };

export interface LogFeeds {
  /** merged, oldest first, at most `LOG_BUFFER_CAP` */
  lines: LiveLogLine[];
  /** lines pushed out of the buffer so far */
  dropped: number;
  feeds: Record<string, FeedState>;
  /** every feed has connected (or failed) at least once */
  settled: boolean;
  /** the provider the frames name, once one arrived */
  provider: { id: string; displayName: string } | undefined;
  retry: (serviceId: string) => void;
}

const FLUSH_MS = 200;
const RECONNECT_MS = 1500;
/** consecutive transport failures before a feed is reported as failed */
const MAX_ATTEMPTS = 3;

export function useLogFeeds(envId: string | undefined, serviceIds: readonly string[], cap = LOG_BUFFER_CAP): LogFeeds {
  const key = envId ? `${envId}|${serviceIds.join(",")}` : "";
  const [buffer, setBuffer] = useState<{ key: string; lines: LiveLogLine[]; dropped: number }>({ key, lines: [], dropped: 0 });
  const [feeds, setFeeds] = useState<Record<string, FeedState>>({});
  const [provider, setProvider] = useState<LogFeeds["provider"]>();
  const openers = useRef(new Map<string, () => void>());

  useEffect(() => {
    openers.current = new Map();
    setBuffer({ key, lines: [], dropped: 0 });
    setProvider(undefined);
    if (!envId || serviceIds.length === 0 || typeof EventSource === "undefined") {
      setFeeds({});
      return;
    }
    setFeeds(Object.fromEntries(serviceIds.map((id) => [id, { state: "connecting" } as FeedState])));

    let closed = false;
    let pending: LiveLogLine[] = [];
    const flush = setInterval(() => {
      if (pending.length === 0) return;
      const batch = pending;
      pending = [];
      setBuffer((prev) => {
        const merged = mergeLines(prev.lines, batch, cap, prev.dropped);
        return merged.lines === prev.lines ? prev : { key, ...merged };
      });
    }, FLUSH_MS);

    const setFeed = (id: string, next: FeedState) =>
      setFeeds((prev) => (JSON.stringify(prev[id]) === JSON.stringify(next) ? prev : { ...prev, [id]: next }));

    const sources = new Map<string, EventSource>();
    const timers = new Map<string, ReturnType<typeof setTimeout>>();

    for (const serviceId of serviceIds) {
      let cursor = -1;
      let attempts = 0;
      const open = () => {
        if (closed) return;
        clearTimeout(timers.get(serviceId));
        sources.get(serviceId)?.close();
        const source = new EventSource(`/api/logs/${encodeURIComponent(envId)}/${encodeURIComponent(serviceId)}?after=${cursor}`);
        sources.set(serviceId, source);
        const current = () => !closed && sources.get(serviceId) === source;
        source.onopen = () => {
          if (!current()) return;
          attempts = 0;
          setFeed(serviceId, { state: "open" });
        };
        source.addEventListener("log", (ev) => {
          if (!current() || !(ev instanceof MessageEvent)) return;
          try {
            const wire = JSON.parse(String(ev.data)) as WireLogLine;
            cursor = Math.max(cursor, wire.seq);
            if (wire.provider) setProvider((p) => (p?.id === wire.provider!.id ? p : wire.provider));
            pending.push(toLiveLine(serviceId, wire));
          } catch {
            // a frame that is not a log line is skipped, not shown
          }
        });
        source.addEventListener("error", (ev) => {
          // a named `error` frame is the server refusing, with a message
          if (!current() || !(ev instanceof MessageEvent)) return;
          let message = "The log stream refused the connection.";
          try {
            const e = JSON.parse(String(ev.data)) as { message?: string; fix?: string };
            message = [e.message, e.fix].filter(Boolean).join(" ") || message;
          } catch {
            /* keep the default */
          }
          source.close();
          sources.delete(serviceId);
          setFeed(serviceId, { state: "error", message });
        });
        source.onerror = (ev) => {
          if (!current() || ev instanceof MessageEvent) return;
          source.close();
          sources.delete(serviceId);
          attempts += 1;
          if (attempts >= MAX_ATTEMPTS) {
            setFeed(serviceId, { state: "error", message: "The log stream stopped answering." });
            return;
          }
          setFeed(serviceId, { state: "reconnecting", attempts });
          timers.set(serviceId, setTimeout(open, RECONNECT_MS));
        };
      };
      openers.current.set(serviceId, () => {
        attempts = 0;
        setFeed(serviceId, { state: "connecting" });
        open();
      });
      open();
    }

    return () => {
      closed = true;
      clearInterval(flush);
      for (const t of timers.values()) clearTimeout(t);
      for (const s of sources.values()) s.close();
    };
    // `key` carries envId and the service ids
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, cap]);

  const retry = useCallback((serviceId: string) => openers.current.get(serviceId)?.(), []);

  const current = buffer.key === key ? buffer : { lines: [] as LiveLogLine[], dropped: 0 };
  const settled = serviceIds.every((id) => feeds[id] && feeds[id].state !== "connecting");

  return useMemo(
    () => ({ lines: current.lines, dropped: current.dropped, feeds, settled, provider, retry }),
    [current.lines, current.dropped, feeds, settled, provider, retry]
  );
}
