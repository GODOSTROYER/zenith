/**
 * Bounded retry for idempotent GitHub GETs (api.github.com REST reads and codeload archives).
 *
 * Retries: network errors, HTTP 5xx, 429, and 403 with `x-ratelimit-remaining: 0` (GitHub's
 * primary rate limit). Never retries any other 4xx. At most `maxAttempts` (3) attempts with
 * exponential backoff and jitter; a `Retry-After` or `x-ratelimit-reset` hint is honoured up to
 * `maxDelayMs` (10 s). A longer hint is not slept on: the response is returned so the caller
 * can tell the person when to retry. Every wait ends early when `signal` aborts.
 *
 * Dependency-free on purpose: the analysis intake and the source runtime both use it.
 */
export interface GithubRetryOptions {
  /** Injectable for tests. Must reject (or resolve early) when `signal` aborts. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  random?: () => number;
  now?: () => number;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

export const GITHUB_RETRY_MAX_DELAY_MS = 10_000;

export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new Error("GitHub request cancelled.")); return; }
    const done = () => { signal.removeEventListener("abort", stop); resolve(); };
    const timer = setTimeout(done, Math.max(0, ms));
    (timer as { unref?: () => void }).unref?.();
    // The abort reason is never surfaced: callers may abort with diagnostic values.
    function stop() { clearTimeout(timer); signal.removeEventListener("abort", stop); reject(new Error("GitHub request cancelled.")); }
    signal.addEventListener("abort", stop, { once: true });
  });
}

export function isGithubRateLimited(response: Response): boolean {
  return response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining")?.trim() === "0");
}

/** Milliseconds GitHub asked us to wait, from `Retry-After` (seconds or HTTP date) or `x-ratelimit-reset`. */
export function githubRetryAfterMs(response: Response, now: number = Date.now()): number | undefined {
  const header = response.headers.get("retry-after")?.trim();
  if (header) {
    if (/^\d{1,9}$/.test(header)) return Number(header) * 1000;
    const at = Date.parse(header);
    if (Number.isFinite(at)) return Math.max(0, at - now);
  }
  const reset = response.headers.get("x-ratelimit-reset")?.trim();
  if (reset && /^\d{1,12}$/.test(reset) && (response.status === 429 || response.headers.get("x-ratelimit-remaining")?.trim() === "0")) return Math.max(0, Number(reset) * 1000 - now);
  return undefined;
}

const retryable = (response: Response) => isGithubRateLimited(response) || (response.status >= 500 && response.status <= 599);

/**
 * Run `attempt` until it yields a non-retryable response or the attempts run out. A thrown
 * error from the final attempt (or any attempt after `signal` aborted) is rethrown unchanged.
 */
export async function withGithubRetry(attempt: (attemptNumber: number) => Promise<Response>, signal: AbortSignal, options: GithubRetryOptions = {}): Promise<Response> {
  const maxAttempts = Math.max(1, Math.min(options.maxAttempts ?? 3, 5));
  const cap = Math.min(options.maxDelayMs ?? GITHUB_RETRY_MAX_DELAY_MS, GITHUB_RETRY_MAX_DELAY_MS);
  const base = options.baseDelayMs ?? 250;
  const sleep = options.sleep ?? abortableSleep;
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  const backoff = (n: number) => Math.min(cap, base * 2 ** (n - 1) * (0.5 + random() * 0.5));
  const pause = async (ms: number) => {
    await sleep(ms, signal);
    if (signal.aborted) throw new Error("GitHub request cancelled.");
  };
  for (let n = 1; ; n++) {
    let response: Response;
    try {
      response = await attempt(n);
    } catch (error) {
      if (n >= maxAttempts || signal.aborted) throw error;
      await pause(backoff(n));
      continue;
    }
    if (n >= maxAttempts || !retryable(response)) return response;
    const hinted = githubRetryAfterMs(response, now());
    if (hinted !== undefined && hinted > cap) return response;
    void response.body?.cancel().catch(() => undefined);
    await pause(hinted ?? backoff(n));
  }
}
