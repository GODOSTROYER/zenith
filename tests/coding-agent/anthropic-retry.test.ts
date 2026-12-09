/**
 * Retry with exponential backoff and full jitter in the Anthropic adapter
 * (PROD-MACH-06, PROD-BLOCKER). The SDK client is a fake that throws the SDK's
 * own error classes; sleep and random are injected, so no test waits.
 */
import { describe, expect, it } from "vitest";
import { APIConnectionError, APIConnectionTimeoutError, APIError, APIUserAbortError } from "@anthropic-ai/sdk";
import { DEFAULT_RETRY, ModelRetryError, anthropicProvider, backoffMs, retryAfterMs, retryReason, sleep, type AnthropicProviderOptions } from "@/lib/coding-agent/anthropic";
import { runAgent, providerErrorDetail } from "@/lib/coding-agent/runner";
import { snapshotFromFiles } from "@/lib/analysis";
import type { ModelRequest } from "@/lib/coding-agent/types";
import { stopReasonText } from "@/app/(product)/platform/coding-agent/labels";

const OK = { id: "msg_1", type: "message", role: "assistant", model: "claude-sonnet-5-5", content: [{ type: "text", text: "done" }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 } };

const apiError = (status: number, headers: Record<string, string> = {}, type?: string): APIError =>
  APIError.generate(status, { type: "error", error: { type: type ?? (status === 429 ? "rate_limit_error" : status === 529 ? "overloaded_error" : "api_error"), message: "x" } }, "x", new Headers(headers));

type Step = (() => unknown) | Error;

function fakeClient(steps: Step[]) {
  const bodies: unknown[] = [];
  const options: unknown[] = [];
  const client = {
    messages: {
      create: async (body: unknown, opts: unknown) => {
        bodies.push(structuredClone(body));
        options.push(opts);
        const step = steps[bodies.length - 1];
        if (step === undefined) throw new Error("fake client ran out of steps");
        if (step instanceof Error) throw step;
        return step();
      },
    },
  };
  return { client, bodies, options };
}

function harness(steps: Step[], extra: Partial<AnthropicProviderOptions> = {}) {
  const fake = fakeClient(steps);
  const waits: number[] = [];
  const provider = anthropicProvider({
    client: fake.client as never,
    sleep: async (ms) => void waits.push(ms),
    random: () => 0.5,
    ...extra,
  });
  return { provider, waits, ...fake };
}

const request = (over: Partial<ModelRequest> = {}): ModelRequest => ({ model: "claude-sonnet-5-5", system: "s", messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }], tools: [], maxTokens: 1_000, ...over });

describe("which failures are retried", () => {
  it.each([
    [429, "rate_limited"],
    [500, "server_error"],
    [502, "server_error"],
    [503, "server_error"],
    [504, "server_error"],
    [529, "overloaded"],
  ])("HTTP %i is retried as %s", (status, reason) => {
    expect(retryReason(apiError(status))).toBe(reason);
  });

  it("an overloaded_error body is retried whatever the status, and connection failures and timeouts are retried", () => {
    expect(retryReason(apiError(500, {}, "overloaded_error"))).toBe("overloaded");
    expect(retryReason(new APIConnectionError({ message: "reset" }))).toBe("connection");
    expect(retryReason(new APIConnectionTimeoutError())).toBe("connection");
  });

  it.each([400, 401, 403, 404, 413, 422])("HTTP %i is never retried", (status) => {
    expect(retryReason(apiError(status))).toBeUndefined();
  });

  it("an abort and a non-SDK error are never retried", () => {
    expect(retryReason(new APIUserAbortError())).toBeUndefined();
    expect(retryReason(new Error("boom"))).toBeUndefined();
  });
});

describe("retry-after and jitter", () => {
  it("reads retry-after-ms, retry-after seconds and retry-after HTTP dates", () => {
    expect(retryAfterMs(new Headers({ "retry-after-ms": "250.5" }))).toBe(251);
    expect(retryAfterMs(new Headers({ "retry-after": "3" }))).toBe(3_000);
    expect(retryAfterMs(new Headers({ "retry-after": "1.5" }))).toBe(1_500);
    const now = Date.parse("2026-12-09T12:00:00Z");
    expect(retryAfterMs(new Headers({ "retry-after": "Wed, 09 Dec 2026 12:00:07 GMT" }), now)).toBe(7_000);
    expect(retryAfterMs(new Headers({ "retry-after": "Wed, 09 Dec 2026 11:59:00 GMT" }), now)).toBe(0);
    expect(retryAfterMs(new Headers({ "retry-after": "soon" }))).toBeUndefined();
    expect(retryAfterMs(new Headers())).toBeUndefined();
    // retry-after-ms wins over retry-after
    expect(retryAfterMs(new Headers({ "retry-after-ms": "100", "retry-after": "9" }))).toBe(100);
  });

  it("full jitter stays within [0, min(max, base * 2^(n-1))) for every attempt and random value", () => {
    for (let retry = 1; retry <= 8; retry++) {
      const cap = Math.min(DEFAULT_RETRY.maxDelayMs, DEFAULT_RETRY.baseDelayMs * 2 ** (retry - 1));
      for (const r of [0, 0.001, 0.25, 0.5, 0.75, 0.999999, 1, -1, 2]) {
        const ms = backoffMs(retry, DEFAULT_RETRY, () => r);
        expect(ms).toBeGreaterThanOrEqual(0);
        expect(ms).toBeLessThan(cap);
      }
    }
    expect(backoffMs(1, DEFAULT_RETRY, () => 0.5)).toBe(500);
    expect(backoffMs(3, DEFAULT_RETRY, () => 0.5)).toBe(2_000);
    expect(backoffMs(20, DEFAULT_RETRY, () => 0.999999)).toBeLessThan(DEFAULT_RETRY.maxDelayMs);
  });
});

describe("the adapter's retry loop", () => {
  it("retries a 429 and then succeeds, with backoff, sending the identical request each time", async () => {
    const events: unknown[] = [];
    const h = harness([apiError(429), apiError(529), () => OK], { onRetry: (e) => void events.push(e) });
    const out = await h.provider.complete(request());
    expect(out.content).toEqual([{ type: "text", text: "done" }]);
    expect(out.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
    expect(h.bodies).toHaveLength(3);
    expect(h.bodies[1]).toEqual(h.bodies[0]);
    expect(h.bodies[2]).toEqual(h.bodies[0]);
    expect((h.bodies[0] as { max_tokens: number }).max_tokens).toBe(1_000);
    expect(h.waits).toEqual([500, 1_000]);
    expect(events).toEqual([{ attempt: 1, reason: "rate_limited", waitMs: 500 }, { attempt: 2, reason: "overloaded", waitMs: 1_000 }]);
    // SDK retries are off for every call, so every attempt is ours and counted
    for (const o of h.options) expect(o).toMatchObject({ maxRetries: 0 });
  });

  it("honours retry-after and retry-after-ms, capped at maxRetryAfterMs", async () => {
    const h = harness([apiError(429, { "retry-after": "7" }), apiError(503, { "retry-after-ms": "1200" }), apiError(429, { "retry-after": "3600" }), () => OK]);
    await h.provider.complete(request());
    expect(h.waits).toEqual([7_000, 1_200, DEFAULT_RETRY.maxRetryAfterMs]);
  });

  it("gives up after maxAttempts with a typed error the runner maps to a stable stop reason", async () => {
    const h = harness([apiError(529), apiError(529), apiError(529), apiError(529), () => OK]);
    const error = await h.provider.complete(request()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ModelRetryError);
    expect(error).toMatchObject({ name: "ModelRetryError", reason: "overloaded", attempts: 4, status: 529 });
    expect(h.bodies).toHaveLength(DEFAULT_RETRY.maxAttempts);
    expect(h.waits).toHaveLength(DEFAULT_RETRY.maxAttempts - 1);
    expect(providerErrorDetail(error)).toBe("model_overloaded");
    expect(stopReasonText({ kind: "provider_error", detail: "model_overloaded" })).toMatch(/overloaded after several retries/);
  });

  it.each([400, 401, 403, 404, 413])("does not retry HTTP %i: the SDK error is rethrown after one attempt", async (status) => {
    const h = harness([apiError(status), () => OK]);
    await expect(h.provider.complete(request())).rejects.toBeInstanceOf(APIError);
    expect(h.bodies).toHaveLength(1);
    expect(h.waits).toEqual([]);
  });

  it("retries connection errors", async () => {
    const h = harness([new APIConnectionError({ message: "ECONNRESET" }), () => OK]);
    await expect(h.provider.complete(request())).resolves.toMatchObject({ stopReason: "end_turn" });
    expect(h.bodies).toHaveLength(2);
  });

  it("fails fast instead of waiting past the run's remaining wall time", async () => {
    const h = harness([apiError(429, { "retry-after": "20" }), () => OK]);
    const error = await h.provider.complete(request({ timeLeftMs: () => 5_000 })).catch((e: unknown) => e);
    expect(error).toMatchObject({ name: "ModelRetryError", reason: "deadline", attempts: 1 });
    expect(h.waits).toEqual([]);
    expect(h.bodies).toHaveLength(1);
    expect(providerErrorDetail(error)).toBe("model_deadline");
  });

  it("a wait that fits in the remaining time is taken", async () => {
    const h = harness([apiError(429, { "retry-after": "2" }), () => OK]);
    await h.provider.complete(request({ timeLeftMs: () => 5_000 }));
    expect(h.waits).toEqual([2_000]);
  });

  it("stops at once when the signal aborts during a wait, without another attempt", async () => {
    const controller = new AbortController();
    const fake = fakeClient([apiError(503), () => OK]);
    const provider = anthropicProvider({ client: fake.client as never, random: () => 0.5, sleep: (ms, signal) => { queueMicrotask(() => controller.abort(new Error("cancelled"))); return sleep(60_000, signal); } });
    const started = Date.now();
    await expect(provider.complete(request({ signal: controller.signal }))).rejects.toThrow("cancelled");
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(fake.bodies).toHaveLength(1);
  });

  it("an error raised after the signal aborted is rethrown as is, never retried", async () => {
    const controller = new AbortController();
    controller.abort();
    const h = harness([new APIUserAbortError(), () => OK]);
    await expect(h.provider.complete(request({ signal: controller.signal }))).rejects.toBeInstanceOf(APIUserAbortError);
    expect(h.bodies).toHaveLength(1);
  });

  it("the real sleep resolves after the delay and rejects on abort", async () => {
    await expect(sleep(1)).resolves.toBeUndefined();
    const c = new AbortController();
    c.abort(new Error("stop"));
    await expect(sleep(10_000, c.signal)).rejects.toThrow("stop");
  });
});

describe("budget ceilings stay intact under retries", () => {
  const snapshot = () => snapshotFromFiles({ "package.json": JSON.stringify({ name: "a", version: "1.0.0", dependencies: { express: "^4.0.0" } }) }, { source: { kind: "fixture" } });
  const source = { repository: "fixture/a", commit: "a".repeat(40) };

  it("failed attempts charge nothing; only the successful response's usage reaches the budget meter", async () => {
    const h = harness([apiError(429), apiError(500), () => OK]);
    const out = await runAgent({ task: "t", source, snapshot: snapshot(), provider: h.provider });
    expect(out.status).toBe("completed");
    expect(out.checkpoint.usage).toMatchObject({ inputTokens: 10, outputTokens: 5 });
    // every attempt carried the same admitted max_tokens
    const maxTokens = h.bodies.map((b) => (b as { max_tokens: number }).max_tokens);
    expect(new Set(maxTokens).size).toBe(1);
  });

  it("an exhausted retry leaves the run failed and resumable with a stable provider_error detail", async () => {
    const h = harness([apiError(429), apiError(429), apiError(429), apiError(429)]);
    const out = await runAgent({ task: "t", source, snapshot: snapshot(), provider: h.provider });
    expect(out.status).toBe("failed");
    expect(out.stopReason).toEqual({ kind: "provider_error", detail: "model_rate_limited" });
    expect(out.checkpoint.usage).toMatchObject({ inputTokens: 0, outputTokens: 0, spendMicroUsd: 0 });
  });

  it("the runner hands the provider its remaining wall time, and a retry wait beyond it fails the call immediately", async () => {
    let clock = 0;
    const h = harness([apiError(429, { "retry-after": "30" }), () => OK]);
    const out = await runAgent({ task: "t", source, snapshot: snapshot(), provider: h.provider, limits: { wallTimeMs: 20_000 }, now: () => clock });
    clock += 1;
    expect(out.status).toBe("failed");
    expect(out.stopReason).toEqual({ kind: "provider_error", detail: "model_deadline" });
    expect(h.waits).toEqual([]);
  });
});
