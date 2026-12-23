/**
 * Private-repository entry, after sign-in. The real shipped waitlist migrations,
 * PostgreSQL repository and request guard run against one disposable PGlite DB.
 * Only the external Auth/PostgREST transports are fixtures: not hosted OAuth,
 * an installation grant, remote GitHub, or a live Supabase migration check.
 */
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const io = vi.hoisted(() => ({ session: vi.fn(), canonical: vi.fn(), rpc: vi.fn(), boot: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: io.session }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ auth: { admin: { getUserById: io.canonical } }, rpc: io.rpc }) }));
vi.mock("@/lib/server/boot", () => ({ ensureBoot: io.boot }));

import { GET as discover } from "@/app/api/platform/v1/github/discovery/route";
import { requireProductRequestAccess } from "@/lib/waitlist/enforcement";

const id = "10000000-0000-4000-8000-000000000021";
const email = "reviewer@fixture.invalid";
const req = () => new NextRequest("https://zenith.test/api/platform/v1/github/discovery");
const http = () => discover(req(), { params: Promise.resolve({}) });

describe("private-beta admission before GitHub import", () => {
  const db = new PGlite();
  beforeAll(async () => {
    await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create role supabase_auth_admin;");
    for (const file of ["0009_waitlist", "0010_waitlist_profile", "0011_waitlist_signup_hook", "0012_waitlist_admin", "0013_google_waitlist_identity", "0028_github_waitlist_identity", "0033_waitlist_open_access"]) {
      await db.exec(await readFile(new URL(`../../supabase/migrations/${file}.sql`, import.meta.url), "utf8"));
    }
  });
  afterAll(async () => db.close());

  beforeEach(async () => {
    vi.resetAllMocks();
    vi.stubEnv("ZENITH_STORE", "postgres");
    vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
    vi.stubEnv("ZENITH_WAITLIST_GATE_ENABLED", undefined); // private profile must enforce this without an extra toggle
    vi.stubEnv("ZENITH_WAITLIST_ADMIN_IDS", undefined);
    vi.stubEnv("ZENITH_WAITLIST_EXISTING_USERS_BEFORE", "2025-01-01T00:00:00Z");
    io.session.mockResolvedValue({ id, name: "Reviewer", email });
    io.canonical.mockResolvedValue({ data: { user: { id, email, email_confirmed_at: "2024-01-01T00:00:00Z", created_at: "2024-01-01T00:00:00Z" } }, error: null });
    io.rpc.mockImplementation(async (name: string, input: { p_email: string }) => {
      if (name !== "zenith_waitlist_admitted") throw new Error("Unexpected fixture RPC");
      const result = await db.transaction(async tx => {
        await tx.exec("set local role service_role");
        return tx.query<{ data: boolean }>("select public.zenith_waitlist_admitted($1) as data", [input.p_email]);
      });
      return { data: result.rows[0]!.data, error: null };
    });
    io.boot.mockRejectedValue(new Error("Denied requests must not boot the runtime"));
    vi.stubGlobal("fetch", io.fetch.mockRejectedValue(new Error("No network in this fixture")));
    await db.exec("delete from public.waitlist_entries; select public.zenith_waitlist_set_open(true, 'fixture-operator')");
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("establishes a waiting GitHub identity; a protected repo request stays denied until explicitly admitted, and withdrawal applies on the next request", async () => {
    const auth = await db.transaction(async tx => {
      await tx.exec("set local role supabase_auth_admin");
      return tx.query<{ result: unknown }>("select public.zenith_before_user_created($1::jsonb) as result",
        [JSON.stringify({ user: { email, app_metadata: { provider: "github" } } })]);
    });
    expect(auth.rows[0]!.result).toEqual({});
    expect((await db.query("select 1 from public.waitlist_entries")).rows).toHaveLength(0);

    // Neither an established session, a pre-cutoff account, nor a global open switch is a private-beta invitation.
    expect((await http()).status).toBe(403);
    await db.query("insert into public.waitlist_entries(email,occupation,use_case) values ($1,'engineer','beta')", [email]);
    expect((await http()).status).toBe(403);
    await db.query("update public.waitlist_entries set status='admitted',admitted_at=now(),admitted_by='fixture-operator' where email=$1", [email]);
    await expect(requireProductRequestAccess(req())).resolves.toBeUndefined(); // admission only, not a repository grant
    await db.query("update public.waitlist_entries set status='queued',admitted_at=null,admitted_by=null where email=$1", [email]);
    expect((await http()).status).toBe(403);
    expect(io.canonical).toHaveBeenCalledWith(id);
    expect(io.boot).not.toHaveBeenCalled();
    expect(io.fetch).not.toHaveBeenCalled();
  });

  it("stops repo discovery when canonical identity or authoritative admission storage cannot be read", async () => {
    io.canonical.mockResolvedValueOnce({ data: { user: null }, error: { message: "private Auth detail" } });
    const identityOut = await http();
    expect(identityOut.status).toBe(503);
    expect(await identityOut.text()).not.toContain("private Auth detail");
    expect(io.rpc).not.toHaveBeenCalled();
    io.rpc.mockResolvedValueOnce({ data: null, error: { code: "XX000", message: "private database detail" } });
    const admissionOut = await http();
    expect(admissionOut.status).toBe(500);
    expect(await admissionOut.text()).not.toContain("private database detail");
    expect(io.boot).not.toHaveBeenCalled();
    expect(io.fetch).not.toHaveBeenCalled();
  });
});
