/**
 * Shared pieces for GitHub REST reads made on behalf of a source: the optional App
 * client-credential (HTTP Basic) for anonymous public reads, and the mapping of provider
 * responses to readable failures.
 *
 * The Basic credential raises GitHub's anonymous rate limit for public data. It is only ever
 * attached to `https://api.github.com` requests, never to codeload or any redirect target, and it
 * never appears in an error, a log line or a return value.
 */
import { GithubDownloadError } from "@/lib/analysis/github";
import { AnalysisInputError, DEFAULT_SNAPSHOT_LIMITS } from "@/lib/analysis/types";
import { githubAppConfig, withGithubClientCredentials } from "./app";
import { githubRetryAfterMs, isGithubRateLimited } from "./retry";
import { githubFailure, type GithubSourceError } from "./types";

export const GITHUB_API_ORIGIN = "https://api.github.com";

/**
 * Run `fn` with `Basic client_id:client_secret` when the App's OAuth client is configured, and
 * with `undefined` (anonymous) otherwise. A missing or unreadable client secret degrades to an
 * anonymous read rather than failing a public read; errors from `fn` itself propagate.
 */
export async function withPublicGithubCredential<T>(env: Readonly<Record<string, string | undefined>> | undefined, fn: (authorization: string | undefined) => Promise<T>): Promise<T> {
  let config;
  try { config = githubAppConfig(env); } catch { config = undefined; }
  let entered = false;
  try {
    return await withGithubClientCredentials(config, authorization => { entered = true; return fn(authorization); });
  } catch (error) {
    if (entered) throw error;
    return fn(undefined);
  }
}

/** Only api.github.com may receive an Authorization header from these helpers. */
export function githubApiHeaders(url: string, accept: string, userAgent: string, authorization: string | undefined): Record<string, string> {
  const target = new URL(url);
  const allowed = target.origin === GITHUB_API_ORIGIN && !target.username && !target.password;
  return { Accept: accept, "User-Agent": userAgent, "X-GitHub-Api-Version": "2026-03-10", ...(authorization && allowed ? { Authorization: authorization } : {}) };
}

/**
 * The readable failure for a non-OK GitHub REST response, or undefined when the status is not
 * one a person can act on (5xx after retries, 401, malformed answers stay "unavailable").
 * `scope` says what a 404 means for this endpoint.
 */
export function githubResponseFailure(response: Response, context: { repository: string; ref?: string; scope: "repository" | "ref" | "either" }, now: number = Date.now()): GithubSourceError | undefined {
  if (isGithubRateLimited(response)) {
    const wait = githubRetryAfterMs(response, now);
    return githubFailure("rate_limited", { retryAfterSeconds: wait === undefined ? undefined : wait / 1000 });
  }
  if (response.status === 404 || (response.status === 422 && context.scope === "ref")) return githubFailure("not_found", context);
  if (response.status === 403) return githubFailure("no_access", context);
  // "Git Repository is empty": there is no commit to resolve the ref to.
  if (response.status === 409 && context.scope === "ref") return githubFailure("empty", context);
  return undefined;
}

/**
 * The readable failure for an archive download/intake error from `snapshotFromGithub`, or
 * undefined for anything a person cannot act on. Codes, not messages, drive the mapping.
 */
export function githubSnapshotFailure(error: unknown, context: { repository: string; ref?: string; limits?: { maxCompressedBytes?: number; maxUncompressedBytes?: number } }): GithubSourceError | undefined {
  if (!(error instanceof AnalysisInputError)) return undefined;
  if (error.code === "compressed_too_large") return githubFailure("too_large", { limitBytes: context.limits?.maxCompressedBytes ?? DEFAULT_SNAPSHOT_LIMITS.maxCompressedBytes });
  if (error.code === "uncompressed_too_large") return githubFailure("too_large", { expanded: true, limitBytes: context.limits?.maxUncompressedBytes ?? DEFAULT_SNAPSHOT_LIMITS.maxUncompressedBytes });
  if (error instanceof GithubDownloadError) {
    if (error.rateLimited) return githubFailure("rate_limited", { retryAfterSeconds: error.retryAfterMs === undefined ? undefined : error.retryAfterMs / 1000 });
    if (error.status === 404) return githubFailure("not_found", { repository: context.repository, ref: context.ref, scope: "either" });
    if (error.status === 403) return githubFailure("no_access", { repository: context.repository });
  }
  return undefined;
}
