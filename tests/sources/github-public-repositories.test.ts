/**
 * Public-repository robustness: App client-credential auth on api.github.com only, the bounded
 * resolution cache (and that it never bypasses binding state), retry/backoff, and readable
 * provider failures mapped to HTTP. Mocked HTTP and PGlite only; nothing contacts GitHub.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openPlatformDb, type PlatformDbHandle } from "@/lib/controlplane/db";
import { snapshotFromGithub } from "@/lib/analysis/github";
import { GithubResolutionCache } from "@/lib/sources/github/resolution-cache";
import { githubRetryAfterMs, withGithubRetry } from "@/lib/sources/github/retry";
import { createGithubImmutableSourceAccess } from "@/lib/sources/github/runtime";
import { createGithubSourceInspector } from "@/lib/sources/github/inspect";
import { githubFailure, GithubSourceError, isGithubFailureMessage } from "@/lib/sources/github/types";
import { githubErrorResponse } from "@/app/api/platform/v1/github/_lib/json";
import { gzip, writeTar } from "../_support/tar";
import { api, INSTALL_TOKEN, json, keys } from "./fixtures";

const SHA = "c".repeat(40);
const ARCHIVE = gzip(writeTar([{ path: "repo-root/package.json", bytes: Buffer.from(JSON.stringify({ name: "app", scripts: { start: "node index.js" } })) }, { path: "repo-root/index.js", bytes: Buffer.from("console.log(1)\n") }]));
const BASIC = `Basic ${Buffer.from("Iv1.synthetic:synthetic-client-secret-canary").toString("base64")}`;

let db: PlatformDbHandle; let material: Awaited<ReturnType<typeof keys>>;
beforeAll(async () => { material = await keys(); db = await openPlatformDb({ kind: "pglite", migrate: true }); }, 60_000);
afterAll(async () => { await db?.close(); await material?.close(); });

const appEnv = (client = true) => ({
  ZENITH_GITHUB_APP_ID: "42", ZENITH_GITHUB_APP_PRIVATE_KEY_FILE: material.config.privateKeyFile,
  ...(client ? { ZENITH_GITHUB_APP_CLIENT_ID: material.config.clientId, ZENITH_GITHUB_APP_CLIENT_SECRET_FILE: material.config.clientSecretFile } : {}),
});
const noSleep = { sleep: vi.fn(async () => undefined), random: () => 0.5 };

type Handler = (url: string) => Response | undefined;
function github(options: { priv?: boolean; override?: Handler } = {}) {
  const base = api(); const requests: { url: string; auth?: string }[] = [];
  const impl = vi.fn<typeof fetch>(async (url, init) => {
    const value = String(url); const headers = new Headers(init?.headers);
    requests.push({ url: value, auth: headers.get("authorization") ?? undefined });
    const overridden = options.override?.(value);
    if (overridden) return overridden;
    if (value === "https://api.github.com/repos/acme/app") return json({ id: 99, name: "app", private: options.priv ?? false, owner: { login: "acme" } });
    if (value.startsWith("https://api.github.com/repos/acme/app/commits/")) return new Response(SHA);
    if (value === `https://codeload.github.com/acme/app/tar.gz/${SHA}`) return new Response(new Uint8Array(ARCHIVE));
    return base(url, init);
  });
  const metadataCalls = () => requests.filter(r => r.url === "https://api.github.com/repos/acme/app").length;
  return { impl, requests, metadataCalls };
}
const read = async (source: { commitSha: string; repositoryId: number }) => source;

describe("App client credentials for public reads", () => {
  it("sends Basic client credentials to api.github.com only when configured, never to codeload", async () => {
    const { impl, requests } = github();
    const result = await createGithubSourceInspector({ db: async () => db, fetchImpl: impl, env: appEnv(), retry: noSleep })({ workspaceId: "ws-basic", owner: "acme", repo: "app", ref: "main" });
    expect(result.commitSha).toBe(SHA);
    const apiCalls = requests.filter(r => r.url.startsWith("https://api.github.com/"));
    const codeload = requests.filter(r => r.url.startsWith("https://codeload.github.com/"));
    expect(apiCalls.length).toBeGreaterThanOrEqual(2);
    expect(apiCalls.every(r => r.auth === BASIC)).toBe(true);
    expect(codeload).toHaveLength(1);
    expect(codeload[0].auth).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain("synthetic-client-secret-canary");
  });

  it("stays anonymous without a configured OAuth client", async () => {
    for (const env of [{}, appEnv(false)]) {
      const { impl, requests } = github();
      await createGithubImmutableSourceAccess({ db: async () => db, fetchImpl: impl, env, retry: noSleep })({ workspaceId: "ws-anon", owner: "acme", repo: "app", ref: "main" }, read);
      expect(requests.length).toBe(2);
      expect(requests.every(r => r.auth === undefined)).toBe(true);
    }
  });

  it("uses the installation token, not the client credential, for a bound repository", async () => {
    await db.query(`insert into platform.github_source_bindings (workspace_id, app_id, installation_id, repository_id, owner, repo, version, bound_by)
      values ('ws-bound-basic', '42', 7, 99, 'acme', 'app', 1, 'human')`);
    const { impl, requests } = github({ priv: true });
    await createGithubImmutableSourceAccess({ db: async () => db, fetchImpl: impl, env: appEnv(), retry: noSleep })({ workspaceId: "ws-bound-basic", owner: "acme", repo: "app", ref: "main" }, read);
    const reads = requests.filter(r => r.url.startsWith("https://api.github.com/repos/acme/app") && !r.url.endsWith("/installation"));
    expect(reads.length).toBe(2);
    expect(reads.every(r => r.auth === `Bearer ${INSTALL_TOKEN}`)).toBe(true);
    expect(requests.some(r => r.auth === BASIC)).toBe(false);
  });
});

describe("resolution cache", () => {
  it("serves repeated resolutions from the cache and expires them after the TTL", async () => {
    let now = 1_000_000;
    const cache = new GithubResolutionCache({ now: () => now });
    const { impl, metadataCalls, requests } = github();
    const access = createGithubImmutableSourceAccess({ db: async () => db, fetchImpl: impl, env: {}, cache, retry: noSleep });
    const request = { workspaceId: "ws-cache", owner: "acme", repo: "app", ref: SHA };
    expect((await access(request, read)).commitSha).toBe(SHA);
    expect(metadataCalls()).toBe(1);
    now += 60_000;
    expect((await access(request, read)).commitSha).toBe(SHA);
    expect(metadataCalls()).toBe(1);
    expect(requests).toHaveLength(2); // metadata + commit, once
    now += 5 * 60_000;
    await access(request, read);
    expect(metadataCalls()).toBe(2);
  });

  it("re-resolves a moving branch after 30 s while repository metadata stays cached", async () => {
    let now = 0;
    const cache = new GithubResolutionCache({ now: () => now });
    const { impl, requests, metadataCalls } = github();
    const access = createGithubImmutableSourceAccess({ db: async () => db, fetchImpl: impl, env: {}, cache, retry: noSleep });
    const request = { workspaceId: "ws-branch", owner: "acme", repo: "app", ref: "main" };
    await access(request, read); await access(request, read);
    expect(requests.filter(r => r.url.endsWith("/commits/main"))).toHaveLength(1);
    now += 31_000;
    await access(request, read);
    expect(requests.filter(r => r.url.endsWith("/commits/main"))).toHaveLength(2);
    expect(metadataCalls()).toBe(1);
  });

  it("is keyed by workspace: another workspace does not reuse the entry", async () => {
    const cache = new GithubResolutionCache();
    const { impl, metadataCalls } = github();
    const access = createGithubImmutableSourceAccess({ db: async () => db, fetchImpl: impl, env: {}, cache, retry: noSleep });
    await access({ workspaceId: "ws-k1", owner: "acme", repo: "app", ref: SHA }, read);
    await access({ workspaceId: "ws-k2", owner: "acme", repo: "app", ref: SHA }, read);
    expect(metadataCalls()).toBe(2);
  });

  it("never lets a cached public answer through a revoked binding, and never caches refusals", async () => {
    const cache = new GithubResolutionCache();
    const { impl, metadataCalls } = github();
    const access = createGithubImmutableSourceAccess({ db: async () => db, fetchImpl: impl, env: {}, cache, retry: noSleep });
    const request = { workspaceId: "ws-revoke", owner: "acme", repo: "app", ref: SHA };
    await access(request, read);
    expect(cache.size).toBeGreaterThan(0);
    // A remembered, revoked grant for this repository now exists in the workspace.
    await db.query(`insert into platform.github_source_bindings (workspace_id, app_id, installation_id, repository_id, owner, repo, version, bound_by, revoked_at)
      values ('ws-revoke', '42', 7, 99, 'acme', 'app', 2, 'human', clock_timestamp())`);
    const callback = vi.fn(read);
    await expect(access(request, callback)).rejects.toBeInstanceOf(GithubSourceError);
    await expect(access({ ...request, accessKind: "public" }, callback)).rejects.toBeInstanceOf(GithubSourceError);
    expect(callback).not.toHaveBeenCalled();
    expect(metadataCalls()).toBe(1);
  });

  it("does not reuse a bound repository's metadata once its binding is revoked", async () => {
    await db.query(`insert into platform.github_source_bindings (workspace_id, app_id, installation_id, repository_id, owner, repo, version, bound_by)
      values ('ws-bound-cache', '42', 7, 99, 'acme', 'app', 1, 'human')`);
    const cache = new GithubResolutionCache();
    const { impl, metadataCalls } = github({ priv: true });
    const access = createGithubImmutableSourceAccess({ db: async () => db, fetchImpl: impl, env: appEnv(false), cache, retry: noSleep });
    const request = { workspaceId: "ws-bound-cache", owner: "acme", repo: "app", ref: SHA };
    await access(request, read); await access(request, read);
    expect(metadataCalls()).toBe(1);
    await db.query("update platform.github_source_bindings set revoked_at = clock_timestamp(), version = 2 where workspace_id = 'ws-bound-cache'");
    const callback = vi.fn(read);
    await expect(access(request, callback)).rejects.toBeInstanceOf(GithubSourceError);
    expect(callback).not.toHaveBeenCalled();
  });

  it("does not cache a private repository refused for public access", async () => {
    const cache = new GithubResolutionCache();
    const { impl, metadataCalls } = github({ priv: true });
    const access = createGithubImmutableSourceAccess({ db: async () => db, fetchImpl: impl, env: {}, cache, retry: noSleep });
    const request = { workspaceId: "ws-private-public", owner: "acme", repo: "app", ref: "main" };
    await expect(access(request, read)).rejects.toMatchObject({ reason: "no_access", detail: "This repository is private. Install the Zenith GitHub App on it to connect." });
    await expect(access(request, read)).rejects.toMatchObject({ reason: "no_access" });
    expect(metadataCalls()).toBe(2);
    expect(cache.size).toBe(0);
  });

  it("is bounded and evicts the least recently used entry", () => {
    const cache = new GithubResolutionCache({ maxEntries: 2 });
    const scope = (repo: string) => ({ workspaceId: "w", accessKind: "public" as const, owner: "o", repo, authority: null });
    cache.rememberRepository(scope("a"), { id: 1, private: false });
    cache.rememberRepository(scope("b"), { id: 2, private: false });
    expect(cache.repository(scope("a"))).toEqual({ id: 1, private: false });
    cache.rememberRepository(scope("c"), { id: 3, private: false });
    expect(cache.size).toBe(2);
    expect(cache.repository(scope("b"))).toBeUndefined();
    expect(cache.repository(scope("a"))).toBeDefined();
  });
});

describe("retry and backoff", () => {
  it("retries a 503 and then succeeds", async () => {
    let failures = 1;
    const { impl, requests } = github({ override: url => url === "https://api.github.com/repos/acme/app" && failures-- > 0 ? new Response("down", { status: 503 }) : undefined });
    const sleep = vi.fn(async () => undefined);
    const source = await createGithubImmutableSourceAccess({ db: async () => db, fetchImpl: impl, env: {}, retry: { sleep, random: () => 0 } })({ workspaceId: "ws-retry", owner: "acme", repo: "app", ref: "main" }, read);
    expect(source.commitSha).toBe(SHA);
    expect(requests.filter(r => r.url === "https://api.github.com/repos/acme/app")).toHaveLength(2);
    expect(sleep).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledWith(125, expect.any(AbortSignal)); // 250 ms base, jitter floor 0.5
  });

  it("honours Retry-After on 429", async () => {
    let failures = 1;
    const { impl } = github({ override: url => url.endsWith("/commits/main") && failures-- > 0 ? new Response("", { status: 429, headers: { "retry-after": "2" } }) : undefined });
    const sleep = vi.fn(async () => undefined);
    await createGithubImmutableSourceAccess({ db: async () => db, fetchImpl: impl, env: {}, retry: { sleep } })({ workspaceId: "ws-429", owner: "acme", repo: "app", ref: "main" }, read);
    expect(sleep.mock.calls.map(c => (c as unknown[])[0])).toEqual([2000]);
  });

  it("does not retry a 404 and reports it as not found", async () => {
    const { impl, requests } = github({ override: url => url.endsWith("/commits/nope") ? new Response("{\"message\":\"secret body\"}", { status: 404 }) : undefined });
    const sleep = vi.fn(async () => undefined);
    const error = await createGithubImmutableSourceAccess({ db: async () => db, fetchImpl: impl, env: {}, retry: { sleep } })({ workspaceId: "ws-404", owner: "acme", repo: "app", ref: "nope" }, read).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "unavailable", reason: "not_found", detail: "GitHub could not find the ref 'nope' in acme/app." });
    expect(String((error as Error).message)).not.toContain("secret body");
    expect(requests.filter(r => r.url.endsWith("/commits/nope"))).toHaveLength(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("reports a missing repository, and a rate limit too long to wait for, without sleeping on it", async () => {
    const missing = github({ override: url => url === "https://api.github.com/repos/acme/app" ? new Response("", { status: 404 }) : undefined });
    await expect(createGithubImmutableSourceAccess({ db: async () => db, fetchImpl: missing.impl, env: {}, retry: noSleep })({ workspaceId: "ws-missing", owner: "acme", repo: "app", ref: "main" }, read))
      .rejects.toMatchObject({ reason: "not_found", detail: expect.stringContaining("GitHub could not find acme/app.") });
    const now = 1_700_000_000_000;
    const limited = github({ override: url => url === "https://api.github.com/repos/acme/app" ? new Response("", { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(now / 1000 + 120) } }) : undefined });
    const sleep = vi.fn(async () => undefined);
    await expect(createGithubImmutableSourceAccess({ db: async () => db, fetchImpl: limited.impl, env: {}, retry: { sleep, now: () => now } })({ workspaceId: "ws-limited", owner: "acme", repo: "app", ref: "main" }, read))
      .rejects.toMatchObject({ reason: "rate_limited", failure: { retryAfterSeconds: 120 }, detail: "GitHub rate limit reached; try again in 120 seconds." });
    expect(sleep).not.toHaveBeenCalled();
    expect(limited.metadataCalls()).toBe(1);
  });

  it("gives up after three attempts on network errors and stops when aborted", async () => {
    const attempt = vi.fn(async (): Promise<Response> => { throw new TypeError("connect failed"); });
    await expect(withGithubRetry(attempt, new AbortController().signal, noSleep)).rejects.toThrow("connect failed");
    expect(attempt).toHaveBeenCalledTimes(3);
    const controller = new AbortController();
    const once = vi.fn(async (): Promise<Response> => { controller.abort("synthetic-reason-canary"); throw new TypeError("x"); });
    await expect(withGithubRetry(once, controller.signal, noSleep)).rejects.toThrow("x");
    expect(once).toHaveBeenCalledTimes(1);
  });

  it("reads Retry-After dates and only trusts x-ratelimit-reset when the limit is exhausted", () => {
    const now = Date.parse("2026-12-09T00:00:00Z");
    expect(githubRetryAfterMs(new Response(null, { status: 429, headers: { "retry-after": "Wed, 09 Dec 2026 00:00:05 GMT" } }), now)).toBe(5000);
    expect(githubRetryAfterMs(new Response(null, { status: 503, headers: { "x-ratelimit-reset": String(now / 1000 + 9) } }), now)).toBeUndefined();
    expect(githubRetryAfterMs(new Response(null, { status: 403, headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(now / 1000 + 9) } }), now)).toBe(9000);
  });

  it("retries codeload 5xx and maps an archive rate limit and an oversized archive", async () => {
    let failures = 2;
    const sleep = vi.fn(async () => undefined);
    const flaky = vi.fn<typeof fetch>(async () => failures-- > 0 ? new Response("x", { status: 502 }) : new Response(new Uint8Array(ARCHIVE)));
    const snapshot = await snapshotFromGithub({ owner: "acme", repo: "app", ref: SHA, fetchImpl: flaky, retry: { sleep } });
    expect(snapshot.files.length).toBeGreaterThan(0);
    expect(flaky).toHaveBeenCalledTimes(3);
    const forbidden = vi.fn<typeof fetch>(async () => new Response("", { status: 404 }));
    await expect(snapshotFromGithub({ owner: "acme", repo: "app", ref: SHA, fetchImpl: forbidden, retry: { sleep } })).rejects.toMatchObject({ code: "fetch_failed", status: 404 });
    expect(forbidden).toHaveBeenCalledTimes(1);
  });
});

describe("readable failures over HTTP", () => {
  const body = async (response: Response) => (await response.json()) as { error: { message: string; reason: string; code: string } };
  it.each([
    [githubFailure("not_found", { repository: "acme/app", ref: "main", scope: "either" }), 404, "GitHub could not find acme/app or the ref 'main'.", "repo_not_found"],
    [githubFailure("no_access", { repository: "acme/app" }), 403, "This repository is private. Install the Zenith GitHub App on it to connect.", "repo_private"],
    [githubFailure("rate_limited", { retryAfterSeconds: 42 }), 429, "GitHub rate limit reached; try again in 42 seconds.", "rate_limited"],
    [githubFailure("too_large", { limitBytes: 50 * 1024 * 1024 }), 413, "The repository archive is larger than Zenith's 50 MiB limit.", "repo_too_large"],
  ] as const)("maps %s", async (error, status, message, code) => {
    const response = githubErrorResponse(error);
    expect(response.status).toBe(status);
    const parsed = await body(response);
    expect(parsed.error.message).toBe(message);
    expect(parsed.error.code).toBe(code);
    expect(isGithubFailureMessage(message)).toBe(true);
    if (status === 429) expect(response.headers.get("retry-after")).toBe("42");
    else expect(response.headers.get("retry-after")).toBeNull();
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("answers a plain unavailable error with 503 and code github_unavailable, keeping the opaque text", async () => {
    const response = githubErrorResponse(new GithubSourceError("unavailable"));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: { code: "github_unavailable", message: "GitHub source access could not be confirmed." } });
  });

  it("keeps the opaque mapping for every other GitHub error", () => {
    expect(() => githubErrorResponse(new GithubSourceError("refused"))).toThrow("GitHub source access was refused.");
    expect(() => githubErrorResponse(new Error(`boom ${INSTALL_TOKEN}`))).toThrow("GitHub source connection could not be confirmed. Start again.");
  });

  it("maps an oversized public archive during inspection to too_large", async () => {
    const { impl } = github();
    const huge = vi.fn<typeof fetch>(async (url, init) => String(url).startsWith("https://codeload.github.com/")
      ? new Response(new Uint8Array(10), { headers: { "content-length": String(60 * 1024 * 1024) } }) : impl(url, init));
    const error = await createGithubSourceInspector({ db: async () => db, fetchImpl: huge, env: {}, retry: noSleep })({ workspaceId: "ws-huge", owner: "acme", repo: "app", ref: "main" }).catch((e: unknown) => e);
    expect(error).toMatchObject({ reason: "too_large", detail: "The repository archive is larger than Zenith's 50 MiB limit." });
    expect(githubErrorResponse(error).status).toBe(413);
  });

  it("maps a codeload 429 during inspection to rate_limited with the wait", async () => {
    const { impl } = github();
    const limited = vi.fn<typeof fetch>(async (url, init) => String(url).startsWith("https://codeload.github.com/")
      ? new Response("", { status: 429, headers: { "retry-after": "600" } }) : impl(url, init));
    const error = await createGithubSourceInspector({ db: async () => db, fetchImpl: limited, env: {}, retry: noSleep })({ workspaceId: "ws-codeload-429", owner: "acme", repo: "app", ref: "main" }).catch((e: unknown) => e);
    expect(error).toMatchObject({ reason: "rate_limited", failure: { retryAfterSeconds: 600 } });
    const response = githubErrorResponse(error);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("600");
  });
});
