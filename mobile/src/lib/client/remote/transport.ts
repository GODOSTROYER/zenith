/**
 * HTTP transport for a Zenith server.
 *
 * One place owns the conventions the server's API has, so no method can drift:
 *  - JSON in, JSON out, with the error envelope `{ error: { message, fix } }`
 *    decoded into `ZenithError(message, status, fix)`;
 *  - a timeout on every request (the server may be a laptop that went to sleep);
 *  - conditional GETs: `/api/bootstrap` and `/api/projects/:id` answer with an
 *    ETag and `304 Not Modified`, so a poll that changed nothing costs a header;
 *  - `credentials: "include"`, so a cookie session works where one can exist
 *    (a web build served from the server's own origin).
 *
 * `fetch` comes from `expo/fetch`: the same WinterCG fetch on iOS, Android and
 * web, with a readable `response.body` — which is what the SSE reader needs.
 */
import { fetch as expoFetch } from "expo/fetch";

import { ZenithError } from "../contract";

/** What `fetch` resolves to here (expo's `FetchResponse` on native, `Response` on web). */
export type HttpResponse = Awaited<ReturnType<typeof expoFetch>>;

/** The fix attached to every 401: the product API has no sign-in a phone can use. */
export const SIGN_IN_FIX = "This server requires sign-in. Mobile sign-in is not available yet — use a local-mode server or the demo workspace.";

/** `ZenithError.status` for a request this client gave up waiting on (0 means the network refused it outright). */
export const TIMED_OUT = 408;

const JSON_TIMEOUT_MS = 20_000;
const CONNECT_TIMEOUT_MS = 15_000;
const ETAG_CACHE_MAX = 32;

/**
 * Trim, add `http://` when no scheme was typed, drop trailing slashes.
 * `"  192.168.1.20:3000/ "` → `"http://192.168.1.20:3000"`. Empty stays empty.
 */
export function normalizeServerUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return "";
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  // Schemes are case-insensitive; keep one spelling so the stored session URL is stable.
  return withScheme.replace(/^[a-z][a-z0-9+.-]*:\/\//i, (scheme) => scheme.toLowerCase()).replace(/\/+$/, "");
}

/** `host[:port]` of a normalised URL, for messages and `client.origin`. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/\/.*$/, "");
  }
}

/** True when the caller's own AbortSignal ended the request — not a failure to report. */
export class Cancelled extends Error {
  constructor() {
    super("The request was cancelled.");
    this.name = "Cancelled";
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The server's error envelope → a `ZenithError` that names its fix. */
export function errorFromBody(status: number, body: unknown): ZenithError {
  const envelope = isRecord(body) && isRecord(body.error) ? body.error : undefined;
  const message = typeof envelope?.message === "string" && envelope.message ? envelope.message : `Request failed (${status}).`;
  // The server's own fix for a 401 is "Open /login", which a phone cannot do.
  if (status === 401) return new ZenithError(message, status, SIGN_IN_FIX);
  const fix = typeof envelope?.fix === "string" && envelope.fix ? envelope.fix : undefined;
  // No envelope at all means something other than Zenith's API answered (a proxy, a crashed process).
  const fallback = envelope ? undefined : status >= 500 ? "The server, or a proxy in front of it, failed. Retry in a moment." : "Check that the address points at a Zenith server, then retry.";
  return new ZenithError(message, status, fix ?? fallback);
}

export interface RequestOptions {
  method?: "GET" | "POST";
  /** JSON-encoded as the request body */
  body?: unknown;
  timeoutMs?: number;
}

export class Transport {
  readonly baseUrl: string;
  /** `host[:port]` — what the app shows as where data comes from */
  readonly host: string;

  /** Last body per URL that came with an ETag, and the tag. */
  private readonly etags = new Map<string, { etag: string; body: unknown }>();
  /** Identical GETs already on the wire are shared, never doubled. */
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(baseUrl: string) {
    this.baseUrl = normalizeServerUrl(baseUrl);
    this.host = hostOf(this.baseUrl);
  }

  /** GET a JSON document. Conditional when an earlier answer carried an ETag. */
  get<T>(path: string): Promise<T> {
    const pending = this.inflight.get(path);
    if (pending) return pending as Promise<T>;
    const read = this.conditionalRead<T>(path, true).finally(() => {
      if (this.inflight.get(path) === read) this.inflight.delete(path);
    });
    this.inflight.set(path, read);
    return read;
  }

  /** POST a JSON body, decode a JSON answer. */
  post<T>(path: string, body: unknown, timeoutMs = 30_000): Promise<T> {
    return this.exchange<T>(path, { method: "POST", body, timeoutMs }, {}, (res) => this.decode<T>(res));
  }

  /**
   * Open a long-lived GET (SSE). The timeout covers connecting only; after the
   * headers arrive the stream lives until `signal` aborts or the server ends it.
   * Resolves with the raw response whatever its status — check `ok`.
   */
  async open(path: string, signal: AbortSignal, timeoutMs = CONNECT_TIMEOUT_MS): Promise<HttpResponse> {
    if (signal.aborted) throw new Cancelled();
    const controller = new AbortController();
    const relay = () => controller.abort();
    signal.addEventListener("abort", relay);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      return await expoFetch(this.baseUrl + path, { method: "GET", headers: { accept: "text/event-stream" }, credentials: "include", signal: controller.signal });
    } catch {
      signal.removeEventListener("abort", relay);
      if (signal.aborted) throw new Cancelled();
      throw this.unreachable(timedOut, timeoutMs);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Read a failed response's error envelope. */
  async errorFrom(res: HttpResponse): Promise<ZenithError> {
    const text = await res.text().catch(() => "");
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }
    return errorFromBody(res.status, body);
  }

  /** Forget every cached body — after switching workspace the same URLs mean different data. */
  clear(): void {
    this.etags.clear();
  }

  private async conditionalRead<T>(path: string, conditional: boolean): Promise<T> {
    const cached = conditional ? this.etags.get(path) : undefined;
    return this.exchange<T>(path, {}, cached ? { "if-none-match": cached.etag } : {}, async (res) => {
      if (res.status === 304) {
        // Only ever sent a tag we held, so this is the body that tag named. A
        // 304 without one (a proxy answering from its own cache) is re-asked plainly.
        if (cached) return cached.body as T;
        return this.conditionalRead<T>(path, false);
      }
      const body = await this.decode<T>(res);
      const etag = res.headers?.get("etag");
      this.etags.delete(path);
      if (etag) {
        this.etags.set(path, { etag, body });
        if (this.etags.size > ETAG_CACHE_MAX) this.etags.delete(this.etags.keys().next().value as string);
      }
      return body;
    });
  }

  /** One request with a timeout that spans the body read; network failures become `ZenithError`s. */
  private async exchange<T>(path: string, options: RequestOptions, headers: Record<string, string>, consume: (res: HttpResponse) => Promise<T>): Promise<T> {
    const timeoutMs = options.timeoutMs ?? JSON_TIMEOUT_MS;
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    try {
      let res: HttpResponse;
      try {
        res = await expoFetch(this.baseUrl + path, {
          method: options.method ?? "GET",
          headers: { accept: "application/json", ...(options.body === undefined ? {} : { "content-type": "application/json" }), ...headers },
          body: options.body === undefined ? undefined : JSON.stringify(options.body),
          credentials: "include",
          signal: controller.signal,
        });
      } catch {
        throw this.unreachable(timedOut, timeoutMs);
      }
      try {
        return await consume(res);
      } catch (cause) {
        if (cause instanceof ZenithError) throw cause;
        // The headers arrived and the body did not: the connection dropped mid-answer.
        throw this.unreachable(timedOut, timeoutMs);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  /** Decode a JSON answer; anything not OK, or carrying the error envelope, throws. */
  private async decode<T>(res: HttpResponse): Promise<T> {
    const text = await res.text();
    let body: unknown;
    let parsed = true;
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      parsed = false;
    }
    if (!res.ok || (isRecord(body) && isRecord(body.error))) throw errorFromBody(res.status, body);
    if (!parsed)
      throw new ZenithError(`${this.host} answered with something that is not JSON.`, 502, "Check that the address points at a Zenith server, then reconnect.");
    return body as T;
  }

  private unreachable(timedOut: boolean, timeoutMs: number): ZenithError {
    return timedOut
      ? new ZenithError(`${this.host} did not answer within ${Math.round(timeoutMs / 1000)} seconds.`, TIMED_OUT, "Check that the server is still running and reachable from this device, then retry.")
      : new ZenithError(`Could not reach ${this.host}.`, 0, "Check your connection and that the server is still running, then retry.");
  }
}
