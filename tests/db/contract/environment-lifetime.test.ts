/**
 * Migration 0035 against in-memory PGlite: outcomes and idempotency. PGlite serializes statements, so two workers racing on
 * separate sessions is proven by scripts/ops/beta-lifetime-postgres.mjs on real PostgreSQL instead.
 */
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sweepEnvironmentLifetimes, SWEEP_LIFETIMES_RPC } from "@/lib/env-lifetime/sweep";

const file = (name: string) => readFileSync(new URL(`../../../supabase/migrations/${name}`, import.meta.url), "utf8");
let pg: PGlite;
const rows = async <T>(text: string, params: unknown[] = []): Promise<T[]> => (await pg.query<T>(text, params)).rows;
const sweep = (limit?: number) => sweepEnvironmentLifetimes(async (request) =>
  (await rows<{ r: unknown }>(`select public.${SWEEP_LIFETIMES_RPC}($1::jsonb) as r`, [JSON.stringify(request)]))[0].r, limit);
const inHours = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
const NOTHING = { assigned: 0, warned: 0, expired: 0, reviewsOpened: 0, reviewsClosed: 0 };

async function environment(id: string, data: Record<string, unknown>, connection = "aws", deployed = false) {
  await pg.query("insert into public.environments (id,workspace_id,project_id,class,connection_id,data) values ($1,'w','p','staging',$2,$3::jsonb)", [id, connection, JSON.stringify({ name: id, ...data })]);
  if (!deployed) return;
  await pg.query("insert into public.revisions (id,workspace_id,project_id,number) values ($1,'w','p',(select count(*)+1 from public.revisions))", [`r-${id}`]);
  await pg.query("insert into public.deployments (id,workspace_id,project_id,environment_id,revision_id,status) values ($1,'w','p',$2,$3,'failed')", [`d-${id}`, id, `r-${id}`]);
}
const stages = async () => (await rows<{ environment_id: string; stage: string }>("select environment_id, stage from public.environment_lifetime_events order by 1, 2")).map((r) => `${r.environment_id}:${r.stage}`);

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("create role anon nologin; create role authenticated nologin; create role service_role nologin;");
  for (const name of ["0001_system_of_record.sql", "0027_product_flush_atomic.sql", "0032_reviewed_deployment_outbox.sql", "0035_environment_lifetime_and_inventory.sql"]) await pg.exec(file(name));
  await pg.exec(file("0035_environment_lifetime_and_inventory.sql"));
});
afterAll(async () => { await pg?.close(); });
beforeEach(async () => {
  await pg.exec(`truncate public.workspaces, public.connections, public.projects, public.environments, public.revisions, public.deployments, public.audit_events, public.workspace_versions cascade;
    insert into public.workspaces (id,workspace_id,slug,name) values ('w','w','w','W');
    insert into public.connections (id,workspace_id,provider,status) values ('aws','w','aws','healthy'),('sandbox','w','sandbox','healthy');
    insert into public.projects (id,workspace_id,slug,name) values ('p','w','p','P');`);
});

describe("environment lifetime sweep", () => {
  it("warns once per stage, expires once, and leaves far-away and sandbox environments alone", async () => {
    await environment("far", { expiresAt: inHours(100) });
    await environment("soon", { expiresAt: inHours(47) });
    await environment("sooner", { expiresAt: inHours(11) });
    await environment("passed", { expiresAt: inHours(-1) }, "aws", true);
    await environment("empty", { expiresAt: inHours(-1) });
    await environment("simulated", {}, "sandbox");
    expect(await sweep()).toEqual({ assigned: 0, warned: 2, expired: 2, reviewsOpened: 1, reviewsClosed: 0 });
    expect(await stages()).toEqual(["empty:expired", "passed:expired", "soon:warning_48h", "sooner:warning_12h"]);
    expect(await sweep()).toEqual(NOTHING);
    const audits = await rows<{ action_id: string; actor_type: string; summary: string }>("select action_id, actor_type, data->>'summary' as summary from public.audit_events where environment_id = 'passed'");
    expect(audits).toEqual([{ action_id: "env.lifetime.expired", actor_type: "system", summary: '"passed" has expired. New deployments are refused and a teardown review is open for an admin. Nothing was deleted.' }]);
    expect((await rows("select 1 from public.environments")).length).toBe(6);
  });

  it("gives an AWS environment without an expiry the default, as a server-written instant, once", async () => {
    await environment("old", {}, "aws", true);
    expect(await sweep()).toMatchObject({ assigned: 1 });
    const [row] = await rows<{ at: string; version: number }>("select data->>'expiresAt' as at, version::int as version from public.environments");
    expect(new Date(Date.parse(row.at)).toISOString()).toBe(row.at);
    expect(Date.parse(row.at) - Date.now()).toBeGreaterThan(167.9 * 3_600_000);
    expect(row.version).toBe(2);
    expect(await sweep()).toEqual(NOTHING);
  });

  it.each(["2026-13-45T00:00:00.000Z", "soon", "infinity", 5, {}])("treats the unreadable expiry %j as passed", async (value) => {
    await environment("bad", { expiresAt: value }, "aws", true);
    expect(await sweep()).toMatchObject({ expired: 1, reviewsOpened: 1 });
    expect(await sweep()).toEqual(NOTHING);
    expect(await rows("select public.zenith_environment_start_block('w','bad') as r")).toEqual([{ r: "environment_expired" }]);
  });

  it("closes the review when an admin extends, and opens a new one at the next expiry", async () => {
    await environment("e", { expiresAt: inHours(-1) }, "aws", true);
    await sweep();
    await pg.query("update public.environments set data = jsonb_set(data, '{expiresAt}', to_jsonb($1::text))", [inHours(100)]);
    expect(await sweep()).toEqual({ ...NOTHING, reviewsClosed: 1 });
    await pg.query("update public.environments set data = jsonb_set(data, '{expiresAt}', to_jsonb($1::text))", [inHours(-0.5)]);
    expect(await sweep()).toMatchObject({ expired: 1, reviewsOpened: 1 });
  });

  it("does bounded work per pass and refuses an unbounded request", async () => {
    for (const id of ["a", "b", "c"]) await environment(id, { expiresAt: inHours(-1) });
    expect(await sweep(2)).toMatchObject({ expired: 2 });
    expect(await sweep(2)).toMatchObject({ expired: 1 });
    await expect(sweep(0)).rejects.toThrow();
  });
});

describe("inventory readings", () => {
  const record = (over: Record<string, unknown> = {}) => rows<{ r: boolean }>("select public.zenith_record_aws_inventory($1::jsonb) as r",
    [JSON.stringify({ workspaceId: "w", connectionId: "aws", outcome: "complete", observedAt: new Date().toISOString(), counts: { owned: 1 }, regions: ["ap-south-1"], ...over })]).then((r) => r[0].r);
  it("keeps the newest reading and refuses another workspace's, a non-AWS and a future one", async () => {
    expect(await record({ observedAt: inHours(-0.1) })).toBe(true);
    expect(await record({ observedAt: inHours(-0.2), outcome: "unreadable" })).toBe(false);
    expect(await record({ workspaceId: "other" })).toBe(false);
    expect(await record({ connectionId: "sandbox" })).toBe(false);
    await expect(record({ observedAt: inHours(1) })).rejects.toThrow("current observation time");
    expect(await rows("select outcome, owned from public.aws_inventory_readings")).toEqual([{ outcome: "complete", owned: 1 }]);
  });
});
