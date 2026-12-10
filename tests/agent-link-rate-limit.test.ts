/**
 * The link surface's rate limit, per client (auth audit C3).
 *
 * Before: `clientAddress()` returned `"shared"` everywhere but Vercel, so the
 * whole world shared one five-a-minute `/link/start` bucket and the audit's
 * repro — seven starts with seven different `x-forwarded-for` values — came
 * back `201×5, 429×2`. These tests run the real routes against the real
 * file-store limiter (`fileRateLimit`, SQLite in a private temp directory) and
 * a fake credential authority, with the clock pinned so no case straddles a
 * window boundary. The Postgres limiter is exercised on PGlite at the end.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The limiter captures `Date.now` when it is built, so the fake clock has to
// be in place before anything is imported.
vi.useFakeTimers({ toFake: ["Date"] });
const BASE = Date.UTC(2026, 11, 9, 10, 0, 1);
vi.setSystemTime(BASE);

const DATA = mkdtempSync(join(tmpdir(), "zenith-link-rl-"));
process.env.ZENITH_DATA = DATA;
process.env.ZENITH_SECRET_KEY ??= Buffer.alloc(32, 5).toString("base64");
process.env.ZENITH_AGENT_CONTROL = "1";
process.env.ZENITH_AGENT_ORIGIN = "https://zenith.test";
delete process.env.ZENITH_STORE;
delete process.env.VERCEL;
delete process.env.ZENITH_TRUSTED_IP_HEADER;
delete process.env.ZENITH_TRUSTED_PROXY_HOPS;

vi.mock("@/lib/agent-access/authority", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/lib/agent-access/authority")>();
  const authority = {
    kind: "file" as const,
    ready: async () => {},
    startLink: async () => {},
    exchange: async () => ({ status: "authorization_pending", interval: 5 }),
    verify: async () => {
      throw new Error("not a credential");
    },
    revokeCredential: async () => true,
  };
  // Only the authority is faked. `linkRateLimit` stays the real one, so every
  // count below went through the durable limiter.
  return { ...real, requireLinkAuthority: async () => authority, requireCredentialAuthority: async () => authority };
});

const { POST: start } = await import("../src/app/api/agent/link/start/route");
const { POST: token } = await import("../src/app/api/agent/link/token/route");
const { clientAddress } = await import("../src/lib/agent-access/link/protocol");
const { defaultRevokeDeps } = await import("../src/lib/agent-access/oauth/revoke-default");
const { pgRateLimit } = await import("../src/lib/agent-access/authority/pg");

afterAll(() => {
  vi.useRealTimers();
  rmSync(DATA, { recursive: true, force: true });
});

let epoch = 0;
beforeEach(() => {
  // Every test starts two hours after the last, one second into a minute, so
  // no bucket — minute or hour — carries over from another test.
  epoch += 1;
  vi.setSystemTime(BASE + epoch * 2 * 3_600_000);
  delete process.env.ZENITH_TRUSTED_IP_HEADER;
  delete process.env.ZENITH_TRUSTED_PROXY_HOPS;
  delete process.env.VERCEL;
});

const ORIGIN = "https://zenith.test";
const startRequest = (headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/agent/link/start`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ clientName: "Claude Code" }),
  });
const pollRequest = (deviceCode: string, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/agent/link/token`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ deviceCode }),
  });
const code = (fill: string) => `zl_${fill.repeat(43).slice(0, 43)}`;
const statuses = async (requests: (() => Promise<Response>)[]) => {
  const out: number[] = [];
  for (const send of requests) out.push((await send()).status);
  return out;
};
const times = <T>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));

describe("clientAddress — which address may be believed", () => {
  const req = (headers: Record<string, string>) => new Request("https://zenith.test/x", { headers });

  it("believes nothing with no trusted header configured off Vercel (it used to say 'shared')", () => {
    expect(clientAddress(req({ "x-forwarded-for": "203.0.113.7" }), {})).toBeUndefined();
  });

  it("keeps Vercel's own x-forwarded-for, read from the left", () => {
    expect(clientAddress(req({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }), { VERCEL: "1" })).toBe("203.0.113.7");
  });

  it("reads x-forwarded-for from the right, ZENITH_TRUSTED_PROXY_HOPS entries in", () => {
    const headers = { "x-forwarded-for": "6.6.6.6, 203.0.113.7, 10.0.0.2" };
    expect(clientAddress(req(headers), { ZENITH_TRUSTED_IP_HEADER: "x-forwarded-for" })).toBe("10.0.0.2");
    expect(
      clientAddress(req(headers), { ZENITH_TRUSTED_IP_HEADER: "x-forwarded-for", ZENITH_TRUSTED_PROXY_HOPS: "2" })
    ).toBe("203.0.113.7");
    // More hops than entries: the client wrote the whole header, believe none of it.
    expect(
      clientAddress(req({ "x-forwarded-for": "6.6.6.6" }), { ZENITH_TRUSTED_IP_HEADER: "x-forwarded-for", ZENITH_TRUSTED_PROXY_HOPS: "2" })
    ).toBeUndefined();
  });

  it("takes single-valued headers whole, and only literal IPs", () => {
    const config = { ZENITH_TRUSTED_IP_HEADER: "CF-Connecting-IP" };
    expect(clientAddress(req({ "cf-connecting-ip": "198.51.100.4" }), config)).toBe("198.51.100.4");
    expect(clientAddress(req({ "cf-connecting-ip": "198.51.100.4, 1.1.1.1" }), config)).toBeUndefined();
    expect(clientAddress(req({ "cf-connecting-ip": "not-an-ip" }), config)).toBeUndefined();
    expect(clientAddress(req({}), config)).toBeUndefined();
  });

  it("ignores a header name outside the allowlist instead of trusting it", () => {
    expect(clientAddress(req({ "x-client": "203.0.113.7" }), { ZENITH_TRUSTED_IP_HEADER: "x-client" })).toBeUndefined();
  });

  it("buckets IPv6 by /64 and unwraps IPv4-mapped addresses", () => {
    const config = { ZENITH_TRUSTED_IP_HEADER: "x-real-ip" };
    expect(clientAddress(req({ "x-real-ip": "2001:db8:1:2:aaaa::1" }), config)).toBe("2001:db8:1:2::/64");
    expect(clientAddress(req({ "x-real-ip": "2001:db8:1:2:ffff::9" }), config)).toBe("2001:db8:1:2::/64");
    expect(clientAddress(req({ "x-real-ip": "[2001:DB8::1]" }), config)).toBe("2001:db8:0:0::/64");
    expect(clientAddress(req({ "x-real-ip": "::ffff:192.0.2.1" }), config)).toBe("192.0.2.1");
  });
});

describe("POST /api/agent/link/start", () => {
  it("the audit repro: seven distinct trusted addresses are seven budgets, all 201", async () => {
    process.env.ZENITH_TRUSTED_IP_HEADER = "x-forwarded-for";
    const result = await statuses(times(7, (i) => () => start(startRequest({ "x-forwarded-for": `203.0.113.${i + 1}` }))));
    expect(result).toEqual(times(7, () => 201));
  });

  it("one address over budget is refused, and only that address", async () => {
    process.env.ZENITH_TRUSTED_IP_HEADER = "x-real-ip";
    const noisy = await statuses(times(6, () => () => start(startRequest({ "x-real-ip": "198.51.100.66" }))));
    expect(noisy).toEqual([201, 201, 201, 201, 201, 429]);
    const quiet = await statuses(times(5, (i) => () => start(startRequest({ "x-real-ip": `198.51.100.${i + 1}` }))));
    expect(quiet).toEqual(times(5, () => 201));
    const refused = await start(startRequest({ "x-real-ip": "198.51.100.66" }));
    expect(refused.headers.get("retry-after")).toBe("60");
  });

  it("a client cannot mint buckets by prepending to x-forwarded-for: the proxy's entry is the key", async () => {
    process.env.ZENITH_TRUSTED_IP_HEADER = "x-forwarded-for";
    const result = await statuses(
      times(6, (i) => () => start(startRequest({ "x-forwarded-for": `10.9.9.${i}, 203.0.113.50` })))
    );
    expect(result).toEqual([201, 201, 201, 201, 201, 429]);
  });

  it("with no trusted header, spoofed addresses all land on one anonymous ceiling — far above five", async () => {
    // The old behaviour locked everybody out on the sixth call.
    const result = await statuses(times(61, (i) => () => start(startRequest({ "x-forwarded-for": `192.0.2.${i}` }))));
    expect(result.slice(0, 60)).toEqual(times(60, () => 201));
    expect(result[60]).toBe(429);
  });

  it("holds the hourly window too, which a one-minute sweep used to delete", async () => {
    process.env.ZENITH_TRUSTED_IP_HEADER = "x-real-ip";
    const send = () => start(startRequest({ "x-real-ip": "203.0.113.200" }));
    for (let minute = 0; minute < 8; minute++) {
      vi.setSystemTime(BASE + epoch * 2 * 3_600_000 + minute * 60_000);
      expect(await statuses(times(5, () => send))).toEqual(times(5, () => 201));
    }
    vi.setSystemTime(BASE + epoch * 2 * 3_600_000 + 8 * 60_000);
    expect((await send()).status).toBe(429);
  });
});

describe("POST /api/agent/link/token", () => {
  it("limits each device code on its own, wherever it is polled from", async () => {
    process.env.ZENITH_TRUSTED_IP_HEADER = "x-real-ip";
    const hot = code("a");
    const result = await statuses(times(21, (i) => () => token(pollRequest(hot, { "x-real-ip": `203.0.113.${i + 1}` }))));
    expect(result.slice(0, 20)).toEqual(times(20, () => 200));
    expect(result[20]).toBe(429);
    // Another terminal's code, from an address the first one used, is untouched.
    expect((await token(pollRequest(code("b"), { "x-real-ip": "203.0.113.1" }))).status).toBe(200);
  });

  it("keeps the per-code bucket with no trusted address, and does not share it between codes", async () => {
    const first = await statuses(times(21, () => () => token(pollRequest(code("c")))));
    expect(first[20]).toBe(429);
    expect((await token(pollRequest(code("d")))).status).toBe(200);
  });

  it("still limits per trusted address across many codes", async () => {
    process.env.ZENITH_TRUSTED_IP_HEADER = "x-real-ip";
    const result = await statuses(
      times(121, (i) => () => token(pollRequest(code(String.fromCharCode(65 + (i % 26)) + i), { "x-real-ip": "198.51.100.200" })))
    );
    expect(result.slice(0, 120).every((s) => s === 200)).toBe(true);
    expect(result[120]).toBe(429);
  });
});

describe("OAuth revoke limiter", () => {
  const revoke = (tokenValue: string, headers: Record<string, string> = {}) =>
    new Request(`${ORIGIN}/api/agent/oauth/revoke`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
      body: new URLSearchParams({ token: tokenValue }).toString(),
    });
  const outcome = (p: Promise<void>) => p.then(() => 200, (e: { status?: number }) => e.status ?? 500);

  it("buckets per token as well as per address, and leaves the body readable", async () => {
    process.env.ZENITH_TRUSTED_IP_HEADER = "x-real-ip";
    const { limit } = defaultRevokeDeps();
    const tok = "za_" + "t".repeat(43);
    const result: number[] = [];
    for (let i = 0; i < 11; i++) result.push(await outcome(limit(revoke(tok, { "x-real-ip": `203.0.113.${i + 1}` }))));
    expect(result).toEqual([...times(10, () => 200), 429]);
    // A different token from the same addresses is unaffected.
    expect(await outcome(limit(revoke("za_" + "u".repeat(43), { "x-real-ip": "203.0.113.1" })))).toBe(200);
    // The limiter peeked at a clone: `revokeToken` still reads the form.
    const request = revoke(tok);
    await limit(request).catch(() => {});
    expect(new URLSearchParams(await request.text()).get("token")).toBe(tok);
  });

  it("with no trusted address, distinct tokens share the anonymous ceiling", async () => {
    const { limit } = defaultRevokeDeps();
    const result: number[] = [];
    for (let i = 0; i < 301; i++) result.push(await outcome(limit(revoke(`za_${String(i).padStart(43, "x")}`))));
    expect(result.slice(0, 300).every((s) => s === 200)).toBe(true);
    expect(result[300]).toBe(429);
  });
});

describe("pgRateLimit on the shared table", () => {
  it("keeps minute and hour windows apart, and out of reach of the control plane's unscoped sweep", async () => {
    const { PGlite } = await import("@electric-sql/pglite");
    const db = new PGlite();
    await db.exec(`create schema agent;
      create table agent.agent_rate_limits (scope text not null, key text not null, bucket bigint not null,
        count integer not null check (count >= 0), primary key (scope, key, bucket));`);
    // postgres.js-shaped tagged template over PGlite.
    const sql = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.reduce((acc, part, i) => acc + (i ? `$${i}` : "") + part, "");
      return db.query(text, values).then((r) => r.rows);
    };
    const now = Date.UTC(2026, 11, 9, 10, 0, 1);
    const hour = { limit: 3, windowMs: 3_600_000 };
    const minute = { limit: 100, windowMs: 60_000 };
    const check = (scope: string, options: typeof hour, at = now) =>
      pgRateLimit(scope, "k", options, sql as never, at).then(() => 200, (e: { status?: number }) => e.status);

    const result: (number | undefined)[] = [];
    for (let i = 0; i < 4; i++) {
      result.push(await check("link.start.hour", hour));
      // A minute check between each hourly one: the old index-based sweep deleted
      // the hourly row here every time, so the hourly count never passed 1.
      await check("link.start", minute);
      // And what `PgRateLimiter` in control/rate-limit.ts runs for v1/v2.
      await sql`delete from agent.agent_rate_limits where bucket < ${Math.floor(now / 60_000) - 1}`;
    }
    expect(result).toEqual([200, 200, 200, 429]);
    // The next hour is a fresh window, and the sweep retires the stale ones of that scope.
    expect(await check("link.start.hour", hour, now + 2 * 3_600_000)).toBe(200);
    const rows = (await sql`select scope, bucket from agent.agent_rate_limits where scope = ${"link.start.hour"}`) as { bucket: number }[];
    expect(rows).toHaveLength(1);
    await db.close();
  });
});
