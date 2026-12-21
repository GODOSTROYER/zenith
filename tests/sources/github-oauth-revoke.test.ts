/** User OAuth token revocation and the D6 user-installation proof (mocked GitHub HTTP only). */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { writeFile } from "node:fs/promises";
import { createGithubApp } from "@/lib/sources/github/app";
import { binding, json, keys, USER_TOKEN } from "./fixtures";
import { BASIC, CLIENT_SECRET, githubApi, REVOKE_URL, revokeCalls } from "./github-d6-fixtures";

let material: Awaited<ReturnType<typeof keys>>;
beforeAll(async () => { material = await keys(); });
afterAll(async () => { await material.close(); });
const input = () => ({ ...binding, code: "synthetic-code", verifier: "synthetic-pkce", callbackUrl: "https://zenith.test/api/platform/v1/github/callback" });

function expectRevoked(fetchImpl: ReturnType<typeof githubApi>) {
  const calls = revokeCalls(fetchImpl);
  expect(calls).toHaveLength(1);
  const [url, init] = calls[0];
  expect(url).toBe(REVOKE_URL);
  expect(init).toMatchObject({ method: "DELETE", redirect: "error", headers: { Authorization: BASIC, "Content-Type": "application/json" } });
  expect(JSON.parse(String(init?.body))).toEqual({ access_token: USER_TOKEN });
  expect(fetchImpl.mock.calls.at(-1)?.[0]).toBe(REVOKE_URL);
}

describe("user OAuth token revocation", () => {
  it("revokes the user token after a successful repository verification", async () => {
    const fetchImpl = githubApi();
    expect(await createGithubApp(material.config, { fetchImpl }).verifyUserRepository(input())).toBe(99);
    expectRevoked(fetchImpl);
  });
  it.each([
    ["non-admin user", (f: ReturnType<typeof githubApi>) => { f.mockResolvedValueOnce(json({ access_token: USER_TOKEN, token_type: "bearer" })).mockResolvedValueOnce(json({ id: 99, full_name: "acme/app", permissions: { admin: false } })); }],
    ["foreign repository", (f: ReturnType<typeof githubApi>) => { f.mockResolvedValueOnce(json({ access_token: USER_TOKEN, token_type: "bearer" })).mockResolvedValueOnce(json({ id: 1, full_name: "foreign/app", permissions: { admin: true } })); }],
    ["provider failure", (f: ReturnType<typeof githubApi>) => { f.mockResolvedValueOnce(json({ access_token: USER_TOKEN, token_type: "bearer" })).mockResolvedValueOnce(new Response("nope", { status: 500 })); }],
  ] as const)("revokes the user token after a refused verification: %s", async (_name, arrange) => {
    const fetchImpl = githubApi(); arrange(fetchImpl);
    await expect(createGithubApp(material.config, { fetchImpl }).verifyUserRepository(input())).rejects.toBeDefined();
    expectRevoked(fetchImpl);
  });
  it("revokes the user token after repository discovery", async () => {
    const fetchImpl = githubApi();
    expect((await createGithubApp(material.config, { fetchImpl }).discoverUserRepositories(input())).repositories).toHaveLength(1);
    expectRevoked(fetchImpl);
  });
  it("sends nothing to revoke when the code exchange produced no token", async () => {
    const fetchImpl = githubApi(); fetchImpl.mockResolvedValueOnce(json({ error: "bad_verification_code" }));
    await expect(createGithubApp(material.config, { fetchImpl }).verifyUserRepository(input())).rejects.toMatchObject({ code: "refused" });
    expect(revokeCalls(fetchImpl)).toHaveLength(0);
  });
  it.each([
    ["HTTP 500", () => githubApi({ revokeStatus: () => 500 })],
    ["HTTP 404", () => githubApi({ revokeStatus: () => 404 })],
    ["transport error", () => { const f = githubApi(), d = f.getMockImplementation()!; f.mockImplementation(async (url, init) => String(url) === REVOKE_URL ? Promise.reject(new Error(USER_TOKEN)) : d(url, init)); return f; }],
  ] as const)("a failing revoke (%s) does not fail the bind and logs nothing", async (_name, make) => {
    const logs = [vi.spyOn(console, "log"), vi.spyOn(console, "warn"), vi.spyOn(console, "error")];
    try {
      const fetchImpl = make();
      expect(await createGithubApp(material.config, { fetchImpl }).verifyUserRepository(input())).toBe(99);
      expect(revokeCalls(fetchImpl)).toHaveLength(1);
      expect(logs.every(log => log.mock.calls.length === 0)).toBe(true);
    } finally { logs.forEach(log => log.mockRestore()); }
  });
  it("a hanging revoke is bounded by the caller's signal and does not fail the bind", async () => {
    const fetchImpl = githubApi(), delegate = fetchImpl.getMockImplementation()!;
    const controller = new AbortController();
    fetchImpl.mockImplementation(async (url, init) => {
      if (String(url) !== REVOKE_URL) return delegate(url, init);
      setTimeout(() => controller.abort(), 10);
      return new Promise<Response>(() => undefined);
    });
    expect(await createGithubApp(material.config, { fetchImpl }).verifyUserRepository(input(), controller.signal)).toBe(99);
    expect(revokeCalls(fetchImpl)).toHaveLength(1);
  });
  it("revocation strips only the trailing line ending from the client secret file", async () => {
    await writeFile(material.config.clientSecretFile!, `${CLIENT_SECRET}\n`);
    try {
      const fetchImpl = githubApi();
      expect(await createGithubApp(material.config, { fetchImpl }).verifyUserRepository(input())).toBe(99);
      expectRevoked(fetchImpl);
    } finally { await writeFile(material.config.clientSecretFile!, CLIENT_SECRET); }
  });
});

describe("D6: the signing-in GitHub user must have access to the installation", () => {
  it("refuses a repository administrator whose account cannot access the installation, minting nothing", async () => {
    const fetchImpl = githubApi({ installations: () => [8] });
    await expect(createGithubApp(material.config, { fetchImpl }).verifyUserRepository(input()))
      .rejects.toMatchObject({ code: "refused", detail: expect.stringContaining("cannot access this GitHub App installation") });
    const urls = fetchImpl.mock.calls.map(([url]) => String(url));
    expect(urls.some(url => url.endsWith("/access_tokens") || url.endsWith("/installation"))).toBe(false);
    expectRevoked(fetchImpl);
  });
  it("refuses an installation with the same ID that belongs to another App", async () => {
    const fetchImpl = githubApi(), delegate = fetchImpl.getMockImplementation()!;
    fetchImpl.mockImplementation(async (url, init) => String(url).startsWith("https://api.github.com/user/installations?")
      ? json({ total_count: 1, installations: [{ id: 7, app_id: 43 }] }) : delegate(url, init));
    await expect(createGithubApp(material.config, { fetchImpl }).verifyUserRepository(input())).rejects.toMatchObject({ code: "refused" });
  });
  it("pages user installations with fixed URLs and stops after 10 pages", async () => {
    const pages: number[] = [];
    const page = (ids: number[]) => json({ total_count: 2000, installations: ids.map(id => ({ id, app_id: 42 })) });
    const make = (found: number | undefined) => {
      const fetchImpl = githubApi(), delegate = fetchImpl.getMockImplementation()!;
      fetchImpl.mockImplementation(async (raw, init) => {
        const url = new URL(String(raw));
        if (url.pathname !== "/user/installations") return delegate(raw, init);
        const n = Number(url.searchParams.get("page")); pages.push(n);
        expect(url.href).toBe(`https://api.github.com/user/installations?per_page=100&page=${n}`);
        return page(Array.from({ length: 100 }, (_, i) => (n === found && i === 50 ? 7 : 1000 + n * 100 + i)));
      });
      return fetchImpl;
    };
    expect(await createGithubApp(material.config, { fetchImpl: make(3) }).verifyUserRepository(input())).toBe(99);
    expect(pages).toEqual([1, 2, 3]);
    pages.length = 0;
    await expect(createGithubApp(material.config, { fetchImpl: make(undefined) }).verifyUserRepository(input())).rejects.toMatchObject({ code: "refused" });
    expect(pages).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
  it("treats a malformed installation listing as unavailable", async () => {
    const fetchImpl = githubApi(), delegate = fetchImpl.getMockImplementation()!;
    fetchImpl.mockImplementation(async (url, init) => String(url).startsWith("https://api.github.com/user/installations?") ? json({ installations: "all" }) : delegate(url, init));
    await expect(createGithubApp(material.config, { fetchImpl }).verifyUserRepository(input())).rejects.toMatchObject({ code: "unavailable" });
    expectRevoked(fetchImpl);
  });
});
