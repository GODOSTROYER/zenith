/**
 * Sign-out revokes the session for every instance (auth.md §3 H4).
 *
 * The audit replayed a pre-sign-out cookie and kept `signedIn: true`, because
 * `getClaims()` checks a signature and the token lives until `exp`. These
 * tests hold the three layers: sign-out records the revocation, the cheap
 * per-request identity read refuses it, and `route()` asks GoTrue before any
 * privileged call or mutation.
 */
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { AuthSessionMissingError } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tempDataDir } from "../_support/data-dir";

const DATA = tempDataDir("zenith-session-revocation-", { fast: true });

const mocks = vi.hoisted(() => ({
  configured: true,
  claims: vi.fn(),
  getUser: vi.fn(),
  signOut: vi.fn(),
  terminate: vi.fn(),
}));
vi.mock("@/lib/supabase/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/supabase/env")>()),
  SUPABASE_URL: "https://test.supabase.co",
  SUPABASE_PUBLIC_KEY: "test-public-key",
  isSupabaseConfigured: () => mocks.configured,
}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getClaims: mocks.claims, getUser: mocks.getUser } }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { signOut: mocks.signOut } }) }));
vi.mock("@/lib/hosted/access", () => ({ terminateAppSessionsForSubject: mocks.terminate }));
vi.mock("@/lib/server/boot", () => ({ ensureBoot: async () => undefined }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductRequestAccess: async () => undefined }));

const revocation = await import("@/lib/auth/session-revocation");
const { sessionUserFromRequest } = await import("@/lib/supabase/route");
const { POST: signout } = await import("@/app/auth/signout/route");
const { route } = await import("@/lib/server/request");
const { resetDb } = await import("@/lib/db/store");

const USER = "11111111-1111-4111-8111-111111111111";
const SESSION = "22222222-2222-4222-8222-222222222222";
const OTHER_SESSION = "33333333-3333-4333-8333-333333333333";
const now = () => Math.floor(Date.now() / 1000);
const claims = (over: Record<string, unknown> = {}) => ({
  sub: USER, email: "eve@example.test", session_id: SESSION, iat: now() - 60, exp: now() + 3540, aal: "aal1", ...over,
});
const at = (p: string, init: { method?: string } = {}) =>
  new NextRequest(`https://zenith.test${p}`, {
    ...init,
    headers: { cookie: "sb-test-auth-token=base64-x", origin: "https://zenith.test", "content-type": "application/json" },
  });

/** An in-memory stand-in for the store, shared like the real one would be. */
function memoryBackend() {
  const rows = new Map<string, import("@/lib/auth/session-revocation").RevocationRow>();
  return {
    rows,
    backend: {
      record: vi.fn(async (next: import("@/lib/auth/session-revocation").RevocationRow[]) => { for (const r of next) rows.set(r.id, r); }),
      lookup: vi.fn(async (ids: string[], nowSec: number) => ids.flatMap((id) => { const r = rows.get(id); return r && r.expiresAt > nowSec ? [r] : []; })),
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.configured = true;
  mocks.claims.mockResolvedValue({ data: { claims: claims() }, error: null });
  mocks.getUser.mockResolvedValue({ data: { user: { id: USER } }, error: null });
  mocks.signOut.mockResolvedValue({ error: null });
  mocks.terminate.mockResolvedValue(0);
  revocation.setRevocationBackendForTests(undefined);
  fs.rmSync(path.join(DATA, "revoked-sessions.json"), { force: true });
  resetDb({});
});
afterEach(() => revocation.setRevocationBackendForTests(undefined));

describe("the revocation store", () => {
  it("refuses the signed-out session, and with a global sign-out every older token of that user", async () => {
    const memory = memoryBackend();
    revocation.setRevocationBackendForTests(memory.backend);
    await revocation.recordSignOut(claims(), { everySession: true });
    // Another instance: same store, cold cache.
    revocation.setRevocationBackendForTests(memory.backend);
    expect(await revocation.isRevoked(claims())).toBe(true);
    expect(await revocation.isRevoked(claims({ session_id: OTHER_SESSION }))).toBe(true);
    // Signing in again afterwards mints a token issued after the cutoff.
    expect(await revocation.isRevoked(claims({ session_id: OTHER_SESSION, iat: now() + 5 }))).toBe(false);
    expect(memory.rows.get(`session:${SESSION}`)?.expiresAt).toBe(claims().exp);
  });

  it("a single-session revocation leaves the user's other sessions alone", async () => {
    revocation.setRevocationBackendForTests(memoryBackend().backend);
    await revocation.recordSignOut(claims(), { everySession: false });
    expect(await revocation.isRevoked(claims())).toBe(true);
    expect(await revocation.isRevoked(claims({ session_id: OTHER_SESSION }))).toBe(false);
  });

  it("persists in the file store's data directory and survives a cold cache", async () => {
    await revocation.recordSignOut(claims(), { everySession: false });
    const file = JSON.parse(fs.readFileSync(path.join(DATA, "revoked-sessions.json"), "utf8"));
    expect(file[`session:${SESSION}`]).toMatchObject({ notBefore: null, expiresAt: claims().exp });
    revocation.setRevocationBackendForTests(undefined); // drops the cache
    expect(await revocation.isRevoked(claims())).toBe(true);
    expect(await revocation.isRevoked(claims({ session_id: OTHER_SESSION }))).toBe(false);
  });

  it("ignores rows whose tokens have already expired", async () => {
    fs.writeFileSync(path.join(DATA, "revoked-sessions.json"), JSON.stringify({ [`session:${SESSION}`]: { notBefore: null, expiresAt: now() - 1 } }));
    expect(await revocation.isRevoked(claims())).toBe(false);
  });

  it("fails closed when the store cannot answer", async () => {
    revocation.setRevocationBackendForTests({ record: async () => undefined, lookup: async () => { throw new Error("down"); } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await revocation.isRevoked(claims())).toBe(true);
  });

  it("a store write failure never blocks sign-out, and this instance still refuses the token", async () => {
    revocation.setRevocationBackendForTests({ record: async () => { throw new Error("down"); }, lookup: async () => [] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(revocation.recordSignOut(claims(), { everySession: true })).resolves.toBeUndefined();
    expect(await revocation.isRevoked(claims())).toBe(true);
  });
});

describe("sessionUserFromRequest", () => {
  it("treats verified claims whose session_id was revoked as signed out", async () => {
    expect(await sessionUserFromRequest(at("/api/me"))).toMatchObject({ id: USER });
    revocation.setRevocationBackendForTests(memoryBackend().backend);
    await revocation.recordSignOut(claims(), { everySession: false });
    expect(await sessionUserFromRequest(at("/api/me"))).toBeNull();
  });
});

describe("POST /auth/signout", () => {
  it("deletes the session in GoTrue, then records it revoked, so the replayed cookie is signed out", async () => {
    const memory = memoryBackend();
    revocation.setRevocationBackendForTests(memory.backend);
    const order: string[] = [];
    mocks.signOut.mockImplementation(async () => { order.push("gotrue"); return { error: null }; });
    memory.backend.record.mockImplementation(async (rows) => { order.push("record"); for (const r of rows) memory.rows.set(r.id, r); });

    const response = await signout(at("/auth/signout", { method: "POST" }));
    expect(response.status).toBe(303);
    expect(mocks.signOut).toHaveBeenCalledWith(); // default = global scope
    expect(order).toEqual(["gotrue", "record"]);
    expect([...memory.rows.keys()].sort()).toEqual([`session:${SESSION}`, `user:${USER}`]);

    // The audit's replay: the same cookie, still signature-valid, on any instance.
    revocation.setRevocationBackendForTests(memory.backend);
    expect(await sessionUserFromRequest(at("/api/me"))).toBeNull();
  });

  it("still records the revocation when GoTrue refuses the sign-out", async () => {
    const memory = memoryBackend();
    revocation.setRevocationBackendForTests(memory.backend);
    mocks.signOut.mockResolvedValue({ error: { message: "upstream down", status: 502 } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await signout(at("/auth/signout", { method: "POST" }));
    expect(response.status).toBe(303);
    expect(memory.rows.has(`session:${SESSION}`)).toBe(true);
  });
});

describe("route() liveness", () => {
  const handler = vi.fn(async () => ({ ok: true }));
  const ctx = { params: Promise.resolve({}) };

  it("refuses a privileged call when GoTrue reports the session is gone, before the handler runs", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: new AuthSessionMissingError() });
    const response = await route(handler)(at("/api/settings", { method: "POST" }), ctx);
    expect(response.status).toBe(401);
    expect((await response.json()).error.message).toMatch(/session has ended/i);
    expect(handler).not.toHaveBeenCalled();
  });

  it("refuses an ordinary /api mutation the same way", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null }, error: new AuthSessionMissingError() });
    const response = await route(handler)(at("/api/projects", { method: "POST" }), ctx);
    expect(response.status).toBe(401);
    expect(handler).not.toHaveBeenCalled();
  });

  it("refuses (503) rather than waving through when GoTrue cannot be reached", async () => {
    mocks.getUser.mockRejectedValue(new Error("fetch failed"));
    const response = await route(handler)(at("/api/projects", { method: "POST" }), ctx);
    expect(response.status).toBe(503);
    expect(handler).not.toHaveBeenCalled();
  });

  it("lets a live session through, and does not ask GoTrue for an ordinary read", async () => {
    expect((await route(handler)(at("/api/projects", { method: "POST" }), ctx)).status).toBe(200);
    expect(mocks.getUser).toHaveBeenCalledTimes(1);
    mocks.getUser.mockClear();
    expect((await route(handler)(at("/api/projects"), ctx)).status).toBe(200);
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it("is skipped in demo mode, where there is no identity provider to ask", async () => {
    mocks.configured = false;
    expect((await route(handler)(at("/api/projects", { method: "POST" }), ctx)).status).toBe(200);
    expect(mocks.getUser).not.toHaveBeenCalled();
  });
});
