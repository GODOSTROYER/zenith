/**
 * Migration 0039 and the operator scripts against a real local PostgreSQL 16
 * with stand-in Supabase roles. Proves SQL and privileges, not a live project.
 */
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { main as admitEmail } from "../../scripts/ops/admit-email.mjs";
import { main as verifyMain, verify } from "../../scripts/ops/supabase-verify.mjs";
import { postgresAvailable, startCluster, type Cluster } from "./_postgres16";

const OPERATOR = "11111111-1111-4111-8111-111111111111";
if (!postgresAvailable) console.log("[admission postgres] skipped: PostgreSQL 16 is not installed. Migration 0039 and the operator scripts were not verified.");

const output = () => {
  const lines: string[] = [];
  return { lines, log: (line: string) => lines.push(line), error: (line: string) => lines.push(line), text: () => lines.join("\n") };
};

describe.skipIf(!postgresAvailable)("admission on PostgreSQL 16", () => {
  let cluster: Cluster;
  let sql: postgres.Sql;

  beforeAll(async () => {
    cluster = await startCluster();
    cluster.createDatabase("product");
    sql = postgres(cluster.url("product"), { max: 4, onnotice: () => {} });
  }, 180_000);
  afterAll(async () => { await sql?.end(); cluster?.stop(); });

  const admitted = async (email: string) => (await sql`select public.zenith_waitlist_admitted(${email}) as ok`)[0].ok as boolean;
  const hook = async (email: string) => sql.begin(async (tx) => {
    await tx`set local role supabase_auth_admin`;
    return (await tx`select public.zenith_before_user_created(${tx.json({ user: { email, app_metadata: { provider: "email" } } })}) as r`)[0].r;
  });
  const script = async (...args: string[]) => {
    const out = output();
    const code = await admitEmail(args, { SUPABASE_DB_URL: cluster.url("product") }, out);
    return { code, text: out.text() };
  };

  it("admits, replays, revokes and re-admits through the script, with an append-only record", async () => {
    const requestId = randomUUID();
    const first = await script("--email", "  First.Person@Example.TEST ", "--operator", OPERATOR, "--request-id", requestId);
    expect(first).toMatchObject({ code: 0 });
    expect(first.text).toContain("first.person@example.test: admitted.");
    expect(await admitted("first.person@example.test")).toBe(true);
    expect(await hook("first.person@example.test")).toEqual({});

    expect((await script("--email", "first.person@example.test", "--operator", OPERATOR)).text).toContain("was already admitted");
    const revoked = await script("--email", "first.person@example.test", "--operator", OPERATOR, "--revoke");
    expect(revoked.text).toContain("access revoked");
    expect(await admitted("first.person@example.test")).toBe(false);
    expect(await hook("first.person@example.test")).toHaveProperty("error.http_code", 403);
    expect((await script("--email", "first.person@example.test", "--operator", OPERATOR, "--request-id", requestId)).text).toContain("already been applied");
    expect(await admitted("first.person@example.test")).toBe(false);
    await script("--email", "first.person@example.test", "--operator", OPERATOR);
    expect(await admitted("first.person@example.test")).toBe(true);

    const events = await sql`select action, changed, actor_id from public.waitlist_access_events order by id`;
    expect(events.map((row) => [row.action, row.changed])).toEqual([["admit", true], ["admit", false], ["revoke", true], ["admit", true]]);
    expect(events.every((row) => row.actor_id === OPERATOR)).toBe(true);
    await expect(sql.begin(async (tx) => { await tx`set local role service_role`; await tx`delete from public.waitlist_access_events`; })).rejects.toThrow(/permission denied/);
  });

  it("applies one request once under concurrency and refuses reuse for another change", async () => {
    const requestId = randomUUID();
    const call = (email: string) => sql.begin(async (tx) => {
      await tx`set local role service_role`;
      return (await tx`select public.zenith_waitlist_set_access('admit', ${email}, ${OPERATOR}, ${requestId}) as r`)[0].r as { replayed: boolean };
    });
    const answers = await Promise.all([call("race@example.test"), call("race@example.test"), call("race@example.test")]);
    expect(answers.filter((answer) => !answer.replayed)).toHaveLength(1);
    await expect(call("other@example.test")).rejects.toThrow(/already used/);
    expect(await admitted("other@example.test")).toBe(false);
  });

  it("is unavailable to browser roles", async () => {
    for (const role of ["anon", "authenticated", "supabase_auth_admin"]) {
      await expect(sql.begin(async (tx) => {
        await tx.unsafe(`set local role ${role}`);
        await tx`select public.zenith_waitlist_set_access('admit', 'x@example.test', ${OPERATOR}, ${randomUUID()})`;
      })).rejects.toThrow(/permission denied/);
      await expect(sql.begin(async (tx) => { await tx.unsafe(`set local role ${role}`); await tx`select * from public.waitlist_access_events`; })).rejects.toThrow(/permission denied/);
    }
  });

  it("rejects bad script arguments and never prints the connection string", async () => {
    expect((await script("--email", "a@example.test")).code).toBe(2);
    expect((await script("--email", "not-an-email", "--operator", OPERATOR)).code).toBe(2);
    const out = output();
    expect(await admitEmail(["--email", "a@example.test", "--operator", OPERATOR], {}, out)).toBe(2);
    const secret = "postgresql://postgres:hunter2secret@127.0.0.1:1/none";
    expect(await admitEmail(["--email", "a@example.test", "--operator", OPERATOR], { SUPABASE_DB_URL: secret }, out)).toBe(1);
    expect(await verifyMain({ SUPABASE_DB_URL: secret }, out)).toBe(2);
    expect(out.text()).not.toContain("hunter2secret");
    expect(out.text()).toContain("No check was performed");
  });

  describe("supabase-verify", () => {
    const statuses = async () => Object.fromEntries((await verify(sql)).map((check) => [check.id, check.status]));
    const clean = {
      "migrations.supabase": "passed", "migrations.platform": "passed", "waitlist.functions": "passed", "hook.function": "passed",
      "rls.enabled": "passed", "access.anon": "passed", "access.authenticated": "passed", "hook.registered": "not_run",
    };

    it("passes a migrated database and says what it cannot check", async () => {
      expect(await statuses()).toEqual(clean);
      const out = output();
      expect(await verifyMain({ SUPABASE_DB_URL: cluster.url("product") }, out)).toBe(0);
      expect(out.text()).toContain("7 passed, 0 failed, 1 not run.");
    });

    // Each defect is applied, observed, then undone.
    it.each([
      ["a table without row security", "alter table public.projects disable row level security", "alter table public.projects enable row level security", ["rls.enabled"]],
      ["a policy that opens a table", "grant select on public.projects to anon; create policy probe on public.projects for select using (true)", "drop policy probe on public.projects; revoke select on public.projects from anon", ["access.anon"]],
      ["a truncate grant", "grant truncate on public.members to authenticated", "revoke truncate on public.members from authenticated", ["access.authenticated"]],
      ["a view over a product table", "create view public.probe as select id from public.workspaces; grant select on public.probe to anon", "drop view public.probe", ["access.anon"]],
      ["a definer function anyone may run", "create function public.probe() returns int language sql security definer as 'select 1'", "drop function public.probe()", ["access.anon", "access.authenticated"]],
      ["a hook the server key may run", "grant execute on function public.zenith_before_user_created(jsonb) to service_role", "revoke execute on function public.zenith_before_user_created(jsonb) from service_role", ["hook.function"]],
      ["a waitlist function open to browsers", "grant execute on function public.zenith_waitlist_set_access(text,text,text,text) to anon", "revoke execute on function public.zenith_waitlist_set_access(text,text,text,text) from anon", ["waitlist.functions"]],
      ["a missing migration", "delete from supabase_migrations.schema_migrations where version = '0039'", "insert into supabase_migrations.schema_migrations values ('0039')", ["migrations.supabase"]],
    ])("fails %s", async (_label, apply, undo, ids) => {
      await sql.unsafe(apply);
      try {
        const result = await statuses();
        for (const id of ids) expect(result[id], id).toBe("failed");
      } finally { await sql.unsafe(undo); }
      expect(await statuses()).toEqual(clean);
    });

    it("changes nothing and reports an empty database as failed or not run", async () => {
      cluster.psql("postgres", "--command", "create database empty");
      const out = output();
      expect(await verifyMain({ SUPABASE_DB_URL: cluster.url("empty") }, out)).toBe(1);
      expect(out.text()).not.toMatch(/PASSED {2}(Row level|Anonymous|Signed-in|Sign-up)/);
      const [row] = await sql`select count(*)::int as n from pg_stat_user_tables`;
      await verify(sql);
      expect((await sql`select count(*)::int as n from pg_stat_user_tables`)[0].n).toBe(row.n);
    });
  });
});
