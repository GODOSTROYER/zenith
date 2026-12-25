/**
 * The check script against the real route(), admission gate and workspace
 * routes, served on loopback, with admission decided by the migrated functions
 * on a local PostgreSQL 16. Sessions, the Auth user lookup and the product store
 * (embedded file) are stand-ins: only a live run proves a deployed install.
 */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { NextRequest } from "next/server";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { main } from "../../scripts/ops/admission-check.mjs";
import { tempDataDir } from "../_support/data-dir";
import { postgresAvailable, startCluster, type Cluster } from "./_postgres16";

const state = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:1";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "stub-publishable-key";
  return { sql: null as unknown as import("postgres").Sql };
});

const users: Record<string, { id: string; email: string; name: string }> = {
  invited: { id: "44444444-4444-4444-8444-444444444444", email: "invited@example.test", name: "Invited" },
  uninvited: { id: "55555555-5555-4555-8555-555555555555", email: "uninvited@example.test", name: "Uninvited" },
};

vi.mock("@/lib/supabase/route", () => ({
  sessionUserFromRequest: async (req: NextRequest) => users[req.cookies.get("session")?.value ?? ""] ?? null,
}));
vi.mock("@/lib/auth/session-revocation", async (original) => ({
  ...await original<typeof import("@/lib/auth/session-revocation")>(),
  needsLiveSession: () => false, requireLiveSession: async () => {},
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    auth: { admin: { getUserById: async (id: string) => ({
      data: { user: { ...Object.values(users).find((user) => user.id === id), email_confirmed_at: "2026-01-01T00:00:00Z", created_at: "2026-01-01T00:00:00Z" } },
      error: null,
    }) } },
    // PostgREST stand-in: the same function, as the same database role.
    rpc: async (name: string, parameters: Record<string, string>) => {
      const keys = Object.keys(parameters);
      try {
        const data = await state.sql.begin(async (tx) => {
          await tx`set local role service_role`;
          const call = `select public.${name}(${keys.map((key, index) => `${key} => $${index + 1}`).join(", ")}) as result`;
          return (await tx.unsafe(call, keys.map((key) => parameters[key])))[0].result;
        });
        return { data, error: null };
      } catch (error) { return { data: null, error }; }
    },
  }),
}));
vi.mock("@/lib/waitlist/repository", async () => {
  const { postgresWaitlistRepository } = await import("@/lib/waitlist/postgres");
  return { waitlistRepository: async () => postgresWaitlistRepository() };
});

if (!postgresAvailable) console.log("[admission check] skipped: PostgreSQL 16 is not installed.");

describe.skipIf(!postgresAvailable)("admission-check against the real routes", () => {
  let cluster: Cluster;
  let server: Server;
  let origin: string;
  let directory: string;

  beforeAll(async () => {
    directory = tempDataDir("zenith-admission-check-", { fast: true });
    vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
    vi.stubEnv("ZENITH_WAITLIST_GATE_ENABLED", "1");
    vi.stubEnv("ZENITH_WAITLIST_ADMIN_IDS", "");
    cluster = await startCluster();
    cluster.createDatabase("product");
    state.sql = postgres(cluster.url("product"), { max: 3, onnotice: () => {} });
    await state.sql`select public.zenith_waitlist_set_access('admit', ${users.invited.email}, 'operator', ${randomUUID()})`;

    const routes: Record<string, () => Promise<object>> = {
      "/api/me": () => import("@/app/api/me/route"),
      "/api/workspace": () => import("@/app/api/workspace/route"),
      "/api/bootstrap": () => import("@/app/api/bootstrap/route"),
    };
    server = createServer(async (incoming, outgoing) => {
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of incoming) chunks.push(chunk as Buffer);
        const request = new NextRequest(origin + incoming.url, {
          method: incoming.method, headers: incoming.headers as Record<string, string>,
          ...(chunks.length ? { body: Buffer.concat(chunks).toString() } : {}),
        });
        const loaded = await routes[request.nextUrl.pathname]() as Record<string, (r: NextRequest, c: unknown) => Promise<Response>>;
        const response = await loaded[incoming.method!](request, { params: Promise.resolve({}) });
        outgoing.writeHead(response.status, { "content-type": "application/json" });
        outgoing.end(await response.text());
      } catch (error) { console.error(error); outgoing.writeHead(599).end(); }
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  }, 180_000);

  afterAll(async () => {
    await new Promise((resolve) => server?.close(resolve));
    await state.sql?.end();
    cluster?.stop();
    vi.unstubAllEnvs();
  });

  const run = async (invited: string, uninvited: string) => {
    const lines: string[] = [];
    const files = [invited, uninvited].map((value, index) => {
      const file = path.join(directory, `session-${index}.cookie`);
      writeFileSync(file, `Cookie: ${value}\n`, { mode: 0o600 });
      return file;
    });
    const code = await main(["--url", origin, "--invited", files[0], "--uninvited", files[1]],
      { log: (line: string) => lines.push(line), error: (line: string) => lines.push(line) });
    return { code, text: lines.join("\n") };
  };

  it("passes: the invited account creates a workspace, the uninvited one is refused", async () => {
    const result = await run("session=invited", "session=uninvited");
    expect(result.text).toContain("5 passed, 0 failed, 0 not run.");
    expect(result.code).toBe(0);
    expect(result.text).not.toContain("session=");
  });

  it("does not count a dead session as a refusal", async () => {
    const result = await run("session=invited", "session=expired");
    expect(result.code).toBe(3);
    expect(result.text).toContain("NOT RUN  Uninvited account cannot create a workspace");
    expect(result.text).not.toMatch(/PASSED {2}Uninvited/);
  });

  it("fails when the second account is in fact admitted", async () => {
    await state.sql`select public.zenith_waitlist_set_access('admit', ${users.uninvited.email}, 'operator', ${randomUUID()})`;
    const result = await run("session=invited", "session=uninvited");
    expect(result.code).toBe(1);
    expect(result.text).toContain("This account is admitted");
    // Revocation takes effect on the next request.
    await state.sql`select public.zenith_waitlist_set_access('revoke', ${users.uninvited.email}, 'operator', ${randomUUID()})`;
    expect((await run("session=invited", "session=uninvited")).code).toBe(0);
  });

  it("refuses a plain-http remote dashboard and one account used twice", async () => {
    const out = { log: () => {}, error: () => {} };
    const file = path.join(directory, "session-0.cookie");
    expect(await main(["--url", "http://zenith.example.com", "--invited", file, "--uninvited", file], out)).toBe(2);
    expect(await main(["--url", origin, "--invited", file, "--uninvited", file], out)).toBe(2);
  });
});
