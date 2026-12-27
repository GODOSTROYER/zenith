/** One connection never keeps another from being read. The product database, the broker decision and AWS are stand-ins. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Sql } from "@/lib/controlplane/types";

/** The product database, the broker decision and AWS are stand-ins here. The SQL itself is proven in tests/db/contract. */
type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, recorded: [] as Record<string, unknown>[], failTable: "", failRecord: "", decision: "allow", resolved: undefined as unknown }));
vi.mock("@/lib/db/postgres-store", async (original) => ({ ...await original<object>(), pgClient: () => ({
  from(table: string) {
    let rows: Row[] = [...(h.tables[table] ?? [])];
    const query = {
      select: () => query, order: () => query,
      eq: (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); return query; },
      in: (k: string, v: unknown[]) => { rows = rows.filter((r) => v.includes(r[k])); return query; },
      range: async (from: number, to: number) => h.failTable === table ? { data: null, error: { message: "down" } } : { data: rows.slice(from, to + 1), error: null },
    };
    return query;
  },
  rpc: async (_name: string, args: { p_reading: Row }) => { if (args.p_reading.connectionId === h.failRecord) return { data: null, error: { message: "refused" } }; h.recorded.push(args.p_reading); return { data: true, error: null }; },
}) }));
vi.mock("@/lib/db/store", async (original) => ({ ...await original<object>(), isPostgres: () => true }));
vi.mock("@/lib/execution", async (original) => ({ ...await original<object>(), workerStoreScope: (fn: () => unknown) => fn() }));
vi.mock("@/lib/execution/platform", async (original) => ({ ...await original<object>(), createConnectionsPort: () => ({ resolve: async () => h.resolved }) }));
vi.mock("@/lib/capabilities/platform", async (original) => ({ ...await original<object>(), platformBroker: async () => ({ authorizeRead: async () => ({ decision: { outcome: h.decision }, claims: h.decision === "allow" ? { ws: "ws" } : undefined }) }) }));
const { inventoryHousekeeping } = await import("@/lib/env-lifetime/inventory-job");

const sql = { query: async () => [] } as unknown as Sql;
const NOW = new Date("2026-12-20T08:00:00.000Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const seen: { connectionId: string; regions: string[] }[] = [];
const ports = { withObserveSession: async (t: { connectionId: string; regions: string[] }) => { seen.push(t); return { found: [], accountId: "1" } as never; }, records: async () => ({ environments: new Map(), resources: new Map() }) };
const connection = (id: string) => ({ id, workspace_id: "ws", provider: "aws", data: {} });
const environment = (id: string, connectionId: string) => ({ id, workspace_id: "ws", project_id: "p", connection_id: connectionId, data: { region: "eu-west-1" } });

beforeEach(() => {
  vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
  Object.assign(h, { recorded: [], failTable: "", failRecord: "", decision: "allow", tables: { connections: [], environments: [], aws_inventory_readings: [] } });
  h.resolved = { id: "pc", workspaceId: "ws", status: "verified", config: { provider: "aws", accountId: "123456789012" } };
  seen.length = 0;
});
afterEach(() => vi.unstubAllEnvs());


describe("the inventory pass", () => {
  it("reaches a used connection when many connections have no environment", async () => {
    // Ten connections nobody uses never get a reading, so they stay first in every pass.
    h.tables = {
      connections: [...Array.from({ length: 10 }, (_, i) => ({ ...connection(`unused-${i}`), workspace_id: "other" })), connection("used")],
      environments: [environment("e", "used")],
      aws_inventory_readings: [{ workspace_id: "ws", connection_id: "used", outcome: "complete", observed_at: ago(50) }],
    };
    expect(await inventoryHousekeeping(sql, { ports, now: () => NOW })).toEqual({ read: 1, unreadable: 0 });
    expect(seen.map((t) => t.connectionId)).toEqual(["used"]);
  });
  it("control: one unused connection does not matter", async () => {
    h.tables = { connections: [connection("unused"), connection("used")], environments: [environment("e", "used")], aws_inventory_readings: [] };
    expect(await inventoryHousekeeping(sql, { ports, now: () => NOW })).toEqual({ read: 1, unreadable: 0 });
  });
  it("keeps going when one reading cannot be stored", async () => {
    h.failRecord = "bad";
    h.tables = { connections: [connection("bad"), connection("good")], environments: [environment("e1", "bad"), environment("e2", "good")], aws_inventory_readings: [] };
    await inventoryHousekeeping(sql, { ports, now: () => NOW }).catch(() => undefined);
    expect(h.recorded.map((r) => r.connectionId)).toContain("good");
  });
  it("reports a reading it could not store, and puts that connection behind the others in the next pass", async () => {
    h.failRecord = "a-bad";
    h.tables = { connections: [connection("a-bad"), connection("b-good")], environments: [environment("e1", "a-bad"), environment("e2", "b-good")], aws_inventory_readings: [] };
    await expect(inventoryHousekeeping(sql, { ports, now: () => NOW, limit: 1 })).rejects.toThrow("1 inventory reading(s) could not be stored");
    expect(await inventoryHousekeeping(sql, { ports, now: () => NOW, limit: 1 })).toEqual({ read: 1, unreadable: 0 });
    expect(h.recorded.map((r) => r.connectionId)).toEqual(["b-good"]);
  });
  it("reads again at once when an environment uses a region the last reading did not cover", async () => {
    const reading = { workspace_id: "ws", connection_id: "used", outcome: "complete", observed_at: ago(1) };
    h.tables = { connections: [connection("used")], environments: [environment("e", "used")], aws_inventory_readings: [{ ...reading, regions: ["eu-west-1", "us-east-1"] }] };
    expect(await inventoryHousekeeping(sql, { ports, now: () => NOW })).toEqual({ read: 0, unreadable: 0 });
    h.tables.aws_inventory_readings = [{ ...reading, regions: ["ap-south-1", "us-east-1"] }];
    expect(await inventoryHousekeeping(sql, { ports, now: () => NOW })).toEqual({ read: 1, unreadable: 0 });
    expect(seen[0].regions).toEqual(["eu-west-1"]);
  });
});
