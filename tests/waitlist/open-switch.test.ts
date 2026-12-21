import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/server/errors";
import { FileWaitlistRepository } from "@/lib/waitlist/file";

const mocks = vi.hoisted(() => ({ operator: vi.fn(), repository: vi.fn(), getUserById: vi.fn() }));
vi.mock("@/lib/waitlist/http", async (original) => ({ ...await original<typeof import("@/lib/waitlist/http")>(), requireWaitlistOperator: mocks.operator }));
vi.mock("@/lib/waitlist/repository", () => ({ waitlistRepository: mocks.repository }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ auth: { admin: { getUserById: mocks.getUserById } } }) }));

const { GET, PUT } = await import("@/app/api/admin/waitlist/settings/route");
const { getWaitlistAccess, waitlistRequired } = await import("@/lib/waitlist/access");
const ORIGIN = "https://zenith.test";
const USER = { id: "10000000-0000-4000-8000-000000000001", email: "new@example.test" };
const put = (body: unknown, origin = ORIGIN) => new NextRequest(`${ORIGIN}/api/admin/waitlist/settings`, {
  method: "PUT", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body),
});
let repository: FileWaitlistRepository;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("ZENITH_BETA_PROFILE", undefined);
  vi.stubEnv("ZENITH_WAITLIST_ADMIN_IDS", undefined);
  vi.stubEnv("ZENITH_WAITLIST_GATE_ENABLED", "1");
  vi.stubEnv("ZENITH_WAITLIST_EXISTING_USERS_BEFORE", "2026-01-01T00:00:00Z");
  repository = new FileWaitlistRepository(":memory:");
  mocks.repository.mockResolvedValue(repository);
  mocks.operator.mockResolvedValue({ id: "operator", email: "op@example.test" });
  mocks.getUserById.mockResolvedValue({ error: null, data: { user: { id: USER.id, email: USER.email, email_confirmed_at: "2026-12-01T00:00:00Z", created_at: "2026-12-01T00:00:00Z" } } });
});
afterEach(() => { repository.close(); vi.unstubAllEnvs(); });

describe("global waitlist switch", () => {
  it("is on by default, admits everyone while off, and restores the queue rules when back on", async () => {
    expect(await waitlistRequired()).toBe(true);
    expect(await getWaitlistAccess(USER)).toEqual({ allowed: false, reason: "waiting" });
    expect(await (await PUT(put({ open: true }))).json()).toMatchObject({ waitlistOn: false, configurable: true });
    expect(await repository.settings()).toMatchObject({ open: true, updatedBy: "operator" });
    expect(await waitlistRequired()).toBe(false);
    expect(await getWaitlistAccess(USER)).toEqual({ allowed: true, reason: "open" });
    await PUT(put({ open: false }));
    expect(await getWaitlistAccess(USER)).toEqual({ allowed: false, reason: "waiting" });
    expect(await (await GET(new NextRequest(`${ORIGIN}/api/admin/waitlist/settings`))).json()).toMatchObject({ waitlistOn: true });
  });

  it("knows who joined without treating them as approved", async () => {
    const { hasJoinedWaitlist } = await import("@/lib/waitlist/access");
    expect(await hasJoinedWaitlist(USER)).toBe(false);
    await repository.join({ email: USER.email });
    expect(await hasJoinedWaitlist({ email: " NEW@example.test " })).toBe(true);
    expect(await getWaitlistAccess(USER)).toEqual({ allowed: false, reason: "waiting" });
    vi.spyOn(repository, "joined").mockRejectedValue(new Error("offline"));
    expect(await hasJoinedWaitlist(USER)).toBe(false);
  });

  it("keeps the waitlist on when the setting cannot be read", async () => {
    vi.spyOn(repository, "settings").mockRejectedValue(new Error("offline"));
    expect(await waitlistRequired()).toBe(true);
    expect(await getWaitlistAccess(USER)).toEqual({ allowed: false, reason: "waiting" });
  });

  it("refuses non-operators, other origins, bad input and servers whose gate is off", async () => {
    mocks.operator.mockRejectedValueOnce(new ApiError("Waitlist operator access is required.", 403));
    expect((await PUT(put({ open: true }))).status).toBe(403);
    expect((await PUT(put({ open: true }, "https://other.test"))).status).toBe(403);
    for (const body of [{}, { open: "true" }, { open: true, extra: 1 }]) expect((await PUT(put(body))).status).toBe(400);
    vi.stubEnv("ZENITH_WAITLIST_GATE_ENABLED", "0");
    expect((await PUT(put({ open: true }))).status).toBe(409);
    expect((await repository.settings()).open).toBe(false);
  });
});

describe("0033 on PostgreSQL", () => {
  const db = new PGlite();
  beforeAll(async () => {
    await db.exec(`create role anon; create role authenticated; create role service_role; create role supabase_auth_admin;
      create table public.waitlist_entries (email text primary key, status text not null);
      grant usage on schema public to supabase_auth_admin, service_role;
      grant select(email,status) on public.waitlist_entries to supabase_auth_admin;`);
    await db.exec(await readFile(new URL("../../supabase/migrations/0033_waitlist_open_access.sql", import.meta.url), "utf8"));
    await db.exec("alter table public.waitlist_settings force row level security; alter role service_role bypassrls;");
  });
  afterAll(async () => db.close());
  const as = (role: string, sql: string) => db.transaction(async (tx) => {
    await tx.exec(`set local role ${role}`);
    return (await tx.query<{ r: unknown }>(sql)).rows[0]!.r;
  });
  const signup = (provider: string) => as("supabase_auth_admin", `select public.zenith_before_user_created('{"user":{"email":"new@example.test","app_metadata":{"provider":"${provider}"}}}'::jsonb) as r`);

  it("lets the Auth hook follow the switch in both directions", async () => {
    expect(await signup("email")).toHaveProperty("error.http_code", 403);
    expect(await signup("github")).toEqual({});
    expect(await as("service_role", "select public.zenith_waitlist_set_open(true, 'operator') as r")).toMatchObject({ open: true, updatedBy: "operator" });
    expect(await signup("email")).toEqual({});
    await as("service_role", "select public.zenith_waitlist_set_open(false, 'operator') as r");
    expect(await signup("email")).toHaveProperty("error.http_code", 403);
  });

  it("gives browser roles and the Auth role no way to change it", async () => {
    for (const role of ["anon", "authenticated", "supabase_auth_admin"])
      await expect(as(role, "select public.zenith_waitlist_set_open(true, 'x') as r")).rejects.toThrow(/permission denied/);
    for (const role of ["anon", "authenticated"])
      await expect(as(role, "select open as r from public.waitlist_settings")).rejects.toThrow(/permission denied/);
  });
});
