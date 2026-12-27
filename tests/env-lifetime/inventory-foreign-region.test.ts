/** One environment's settings never keep the others on its connection from being read. The product database and AWS are stand-ins. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Sql } from "@/lib/controlplane/types";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, recorded: [] as Record<string, unknown>[] }));
vi.mock("@/lib/db/postgres-store", async (original) => ({ ...await original<object>(), pgClient: () => ({
  from(table: string) {
    let rows: Row[] = [...(h.tables[table] ?? [])];
    const query = {
      select: () => query, order: () => query,
      eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return query; },
      in: (k: string, v: unknown[]) => { rows = rows.filter((r) => v.includes(r[k])); return query; },
      range: async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null }),
    };
    return query;
  },
  rpc: async (_name: string, args: { p_reading: Row }) => { h.recorded.push(args.p_reading); return { data: true, error: null }; },
}) }));
vi.mock("@/lib/db/store", async (original) => ({ ...await original<object>(), isPostgres: () => true }));
const { inventoryHousekeeping } = await import("@/lib/env-lifetime/inventory-job");

const sql = { query: async () => [] } as unknown as Sql;
/** AWS answers for its own regions only; any other name has no endpoint. */
const ports = {
  withObserveSession: async (_t: unknown, _s: AbortSignal, fn: (session: never) => Promise<unknown>) => fn({ accountId: "123456789012", client: (_c: unknown, { region }: { region: string }) => ({
    send: async () => { if (!/^[a-z]{2}-[a-z]+-\d$/.test(region)) throw Object.assign(new Error(`getaddrinfo ENOTFOUND tagging.${region}.amazonaws.com`), { code: "ENOTFOUND" }); return { ResourceTagMappingList: [] }; } }) } as never) as never,
  records: async () => ({ environments: new Map(), resources: new Map() }),
};
const environment = (id: string, data: Row) => ({ id, workspace_id: "ws", project_id: "p", connection_id: "aws", data });

beforeEach(() => {
  vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
  h.recorded = [];
  h.tables = { connections: [{ id: "aws", workspace_id: "ws", provider: "aws", data: { region: "eu-west-1" } }], environments: [environment("good", { region: "eu-west-1" })], aws_inventory_readings: [] };
});
afterEach(() => vi.unstubAllEnvs());

it("control: a connection whose environments use AWS regions is read", async () => {
  expect(await inventoryHousekeeping(sql, { ports })).toEqual({ read: 1, unreadable: 0 });
});
// `env.setConnection` keeps an environment's region, so one moved from the Sandbox still says "sim-a".
// `env.setTarget` stores any planning region, whatever connection the environment deploys through.
it.each([["moved from the Sandbox", { region: "sim-a" }], ["planned for the Sandbox", { region: "eu-west-1", target: { provider: "sandbox", region: "sim-a" } }]])
("an environment %s does not make the reading unreadable for the others", async (_name, data) => {
  h.tables.environments.push(environment("other", data));
  await inventoryHousekeeping(sql, { ports });
  expect(h.recorded[0]).toMatchObject({ outcome: "complete" });
});
it("lists only the regions that were read, so the odd environment stays without a reading, and does not read again for it", async () => {
  h.tables.environments.push(environment("other", { region: "sim-a" }));
  await inventoryHousekeeping(sql, { ports });
  expect(h.recorded[0].regions).toEqual(["eu-west-1", "us-east-1"]);
  h.tables.aws_inventory_readings = [{ workspace_id: "ws", connection_id: "aws", outcome: "complete", observed_at: new Date().toISOString(), regions: h.recorded[0].regions }];
  expect(await inventoryHousekeeping(sql, { ports })).toEqual({ read: 0, unreadable: 0 });
});
