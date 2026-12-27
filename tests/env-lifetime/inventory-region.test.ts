/** A reading answers only for the regions and the account it read. In-memory PostgreSQL, migration 0035. */
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const file = (name: string) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");
let pg: PGlite;
const block = async () => (await pg.query<{ r: string | null }>("select public.zenith_environment_start_block('w','e') as r")).rows[0].r;
const reading = (regions: string[], ageMinutes = 1) => pg.query("select public.zenith_record_aws_inventory($1::jsonb)", [JSON.stringify({
  workspaceId: "w", connectionId: "aws", outcome: "complete", observedAt: new Date(Date.now() - ageMinutes * 60_000).toISOString(), accountId: "123456789012", regions,
  counts: { owned: 0, expired: 0, orphaned: 0, unknown: 0 }, report: { items: [], omitted: 0 } })]);

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("create role anon nologin; create role authenticated nologin; create role service_role nologin;");
  for (const name of ["0001_system_of_record.sql", "0027_product_flush_atomic.sql", "0032_reviewed_deployment_outbox.sql", "0035_environment_lifetime_and_inventory.sql"]) await pg.exec(file(name));
}, 60_000);
afterAll(async () => { await pg?.close(); });
beforeEach(async () => {
  await pg.exec(`truncate public.workspaces, public.connections, public.projects, public.environments, public.aws_inventory_readings cascade;
    insert into public.workspaces (id,workspace_id,slug,name) values ('w','w','w','W');
    insert into public.connections (id,workspace_id,provider,status) values ('aws','w','aws','healthy');
    insert into public.projects (id,workspace_id,slug,name) values ('p','w','p','P');`);
  await pg.query("insert into public.environments (id,workspace_id,project_id,class,connection_id,data) values ('e','w','p','staging','aws',$1::jsonb)",
    [JSON.stringify({ name: "e", region: "ap-south-1", expiresAt: new Date(Date.now() + 100 * 3_600_000).toISOString() })]);
});

describe("the inventory guard", () => {
  it("control: allows a start when the environment's region was read", async () => {
    await reading(["ap-south-1", "us-east-1"]);
    expect(await block()).toBeNull();
  });
  it("control: refuses a stale reading", async () => {
    await reading(["ap-south-1", "us-east-1"], 61);
    expect(await block()).toBe("inventory_stale");
  });
  it("refuses a start in a region the reading never covered", async () => {
    await reading(["eu-west-1", "us-east-1"]);
    expect(await block()).not.toBeNull();
  });
  it("refuses a start when nobody knows the environment's region", async () => {
    await pg.query("update public.environments set data = data - 'region' where id = 'e'");
    await reading(["ap-south-1", "us-east-1"]);
    expect(await block()).toBe("inventory_missing");
  });
  it("refuses a start when the deploy target's region was not covered", async () => {
    await pg.query("update public.environments set data = jsonb_set(data, '{target}', '{\"provider\":\"aws\",\"region\":\"eu-west-1\"}') where id = 'e'");
    await reading(["ap-south-1", "us-east-1"]);
    expect(await block()).not.toBeNull();
  });
});
