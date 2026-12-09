/**
 * Anthropic adapter for the `ModelProvider` seam (PROD-MACH-06).
 *
 * Uses the repository's existing `@anthropic-ai/sdk` (the same client the
 * Navigator's language front-end uses), constructed lazily so importing this
 * module never needs a key. The key is read by the SDK from `ANTHROPIC_API_KEY`
 * (the only key source; only the execution worker needs it); this file never
 * sees, logs or stores it. Every request carries the output ceiling the budget
 * meter computed and an abort signal for the time left.
 *
 * Retries are ours, not the SDK's (`maxRetries: 0`), so each one is bounded and
 * counted: up to `maxAttempts` tries on 429, 500, 502, 503, 504, 529 /
 * `overloaded_error` and connection failures, with exponential backoff and full
 * jitter, honouring `retry-after-ms` / `retry-after` (seconds or HTTP date) up to
 * a cap. A wait that would not fit in the run's remaining wall time fails at once
 * (`ModelRetryError` with reason `deadline`), and an abort stops a wait
 * immediately. 400/401/403/404/413 and other client errors, and aborts, are never
 * retried. A retry re-sends the identical request (same `max_tokens`, already
 * capped by the budget); usage is only reported, and so only charged to the
 * budget, from a successful response.
 *
 * Adaptive thinking display is explicitly omitted. Opaque signed blocks are
 * carried back verbatim only in the protected, expiring protocol checkpoint;
 * they are never part of a run view or handoff. See the current contract:
 * https://platform.claude.com/docs/en/build-with-claude/thinking-tool-workflows
 * https://platform.claude.com/docs/en/build-with-claude/thinking
 */
import type Anthropic from "@anthropic-ai/sdk";
import { APIConnectionError, APIError, APIUserAbortError } from "@anthropic-ai/sdk";
import type { Block, ModelProvider, ModelRequest, ModelResponse, ModelStop } from "./types";

export type Effort = "low" | "medium" | "high";

export interface RetryPolicy {
  /** Total tries including the first. */
  maxAttempts: number;
  /** Backoff base: the cap before jitter for retry n is min(maxDelayMs, baseDelayMs * 2^(n-1)). */
  baseDelayMs: number;
  maxDelayMs: number;
  /** Ceiling for a server-requested `retry-after` wait. */
  maxRetryAfterMs: number;
}

export const DEFAULT_RETRY: RetryPolicy = { maxAttempts: 4, baseDelayMs: 1_000, maxDelayMs: 16_000, maxRetryAfterMs: 30_000 };

export interface AnthropicProviderOptions {
  effort?: Effort;
  /** Per-request client timeout; the abort signal from the budget meter still applies. */
  timeoutMs?: number;
  /** Injected for tests of the adapter itself. */
  client?: Pick<Anthropic, "messages">;
  retry?: Partial<RetryPolicy>;
  /** Injected for tests: wait `ms`, rejecting early when `signal` aborts. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Injected for tests: uniform in [0, 1). */
  random?: () => number;
  /** Clock for HTTP-date `retry-after` values. */
  now?: () => number;
  /** Called before each retry wait (counts only; never request or response content). */
  onRetry?: (event: { attempt: number; reason: RetryReason; waitMs: number }) => void;
}

export type RetryReason = "rate_limited" | "overloaded" | "server_error" | "connection";

/** The provider gave up. `reason` is a stable code; no provider message (which can echo request content) is kept. */
export class ModelRetryError extends Error {
  constructor(
    readonly reason: RetryReason | "deadline",
    readonly attempts: number,
    readonly status?: number
  ) {
    super(reason === "deadline" ? `The model provider asked to retry later than the run's remaining time allows (after ${attempts} attempt(s)).` : `The model provider failed after ${attempts} attempt(s) (${reason}).`);
    this.name = "ModelRetryError";
  }
}

/** True when a key is present in the environment (value never read into logs). */
export const anthropicKeyPresent = (env: Readonly<Record<string, string | undefined>> = process.env): boolean => Boolean(env.ANTHROPIC_API_KEY && env.ANTHROPIC_API_KEY.trim());

const STOP: Record<string, ModelStop> = { end_turn: "end_turn", tool_use: "tool_use", max_tokens: "max_tokens", refusal: "refusal", stop_sequence: "end_turn" };

const RETRY_STATUS: Readonly<Record<number, RetryReason>> = { 429: "rate_limited", 500: "server_error", 502: "server_error", 503: "server_error", 504: "server_error", 529: "overloaded" };

/** Why `error` may be retried, or undefined when it must not be. */
export function retryReason(error: unknown): RetryReason | undefined {
  if (error instanceof APIUserAbortError) return undefined;
  if (error instanceof APIConnectionError) return "connection"; // includes APIConnectionTimeoutError
  if (error instanceof APIError) {
    if (error.type === "overloaded_error") return "overloaded";
    return typeof error.status === "number" ? RETRY_STATUS[error.status] : undefined;
  }
  return undefined;
}

const header = (headers: unknown, name: string): string | undefined => {
  if (!headers) return undefined;
  if (typeof (headers as Headers).get === "function") return (headers as Headers).get(name) ?? undefined;
  const v = (headers as Record<string, unknown>)[name];
  return typeof v === "string" ? v : undefined;
};

/** Server-requested wait in ms from `retry-after-ms` or `retry-after` (seconds or HTTP date), if any. */
export function retryAfterMs(headers: unknown, now: number = Date.now()): number | undefined {
  const ms = header(headers, "retry-after-ms");
  if (ms !== undefined) {
    const n = Number.parseFloat(ms);
    if (Number.isFinite(n) && n >= 0) return Math.ceil(n);
  }
  const ra = header(headers, "retry-after");
  if (ra === undefined) return undefined;
  if (/^\s*\d+(\.\d+)?\s*$/.test(ra)) return Math.ceil(Number.parseFloat(ra) * 1000);
  const at = Date.parse(ra);
  return Number.isFinite(at) ? Math.max(0, at - now) : undefined;
}

/** Full-jitter backoff for retry number `retry` (1-based): uniform in [0, min(max, base * 2^(retry-1))]. */
export function backoffMs(retry: number, policy: RetryPolicy, random: () => number): number {
  const cap = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** Math.max(0, retry - 1));
  return Math.floor(Math.min(0.999999, Math.max(0, random())) * cap);
}

const abortError = (signal: AbortSignal): unknown => signal.reason ?? new DOMException("Aborted", "AbortError");

/** Abortable sleep. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError(signal));
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(abortError(signal!));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function anthropicProvider(options: AnthropicProviderOptions = {}): ModelProvider {
  const policy: RetryPolicy = { ...DEFAULT_RETRY, ...(options.retry ?? {}) };
  const wait = options.sleep ?? sleep;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  let cached: Pick<Anthropic, "messages"> | undefined = options.client;
  const client = async (): Promise<Pick<Anthropic, "messages">> => {
    if (cached) return cached;
    const { default: Sdk } = await import("@anthropic-ai/sdk");
    // logLevel is pinned so ANTHROPIC_LOG=debug cannot make the SDK print request bodies.
    cached = new Sdk({ timeout: options.timeoutMs ?? 120_000, maxRetries: 0, logLevel: "warn" });
    return cached;
  };
  return {
    id: "anthropic",
    async complete(request: ModelRequest): Promise<ModelResponse> {
      const c = await client();
      const body = {
        model: request.model,
        max_tokens: request.maxTokens,
        system: request.system,
        messages: request.messages,
        tools: request.tools,
        thinking: { type: "adaptive", display: "omitted" },
        output_config: { effort: options.effort ?? "low" },
      };
      let response: Anthropic.Message | undefined;
      for (let attempt = 1; ; attempt++) {
        try {
          response = (await c.messages.create(body as never, { maxRetries: 0, ...(request.signal ? { signal: request.signal } : {}) })) as Anthropic.Message;
          break;
        } catch (error) {
          if (request.signal?.aborted) throw error;
          const reason = retryReason(error);
          if (!reason) throw error;
          const status = error instanceof APIError && typeof error.status === "number" ? error.status : undefined;
          if (attempt >= policy.maxAttempts) throw new ModelRetryError(reason, attempt, status);
          const asked = error instanceof APIError ? retryAfterMs(error.headers, now()) : undefined;
          const waitMs = asked !== undefined ? Math.min(asked, policy.maxRetryAfterMs) : backoffMs(attempt, policy, random);
          // Never sleep into (or past) the end of the run's wall-time budget: fail now and leave the run resumable.
          if (request.timeLeftMs && waitMs >= request.timeLeftMs()) throw new ModelRetryError("deadline", attempt, status);
          options.onRetry?.({ attempt, reason, waitMs });
          await wait(waitMs, request.signal);
        }
      }
      const content: Block[] = [];
      for (const b of response.content as unknown as Record<string, unknown>[]) {
        if (b.type === "text" && typeof b.text === "string") content.push({ type: "text", text: b.text });
        else if (b.type === "tool_use" && typeof b.id === "string" && typeof b.name === "string") content.push({ type: "tool_use", id: b.id, name: b.name, input: b.input });
        else if (b.type === "thinking" || b.type === "redacted_thinking") content.push(b as Block);
      }
      return {
        content,
        stopReason: STOP[String(response.stop_reason)] ?? "other",
        usage: { inputTokens: response.usage.input_tokens + (response.usage.cache_creation_input_tokens ?? 0) + (response.usage.cache_read_input_tokens ?? 0), outputTokens: response.usage.output_tokens },
      };
    },
  };
}
