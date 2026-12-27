import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Sql } from "@/lib/controlplane/types";
import type { CredentialBroker } from "@/lib/credentials/types";

/** The product database, the broker decision and AWS are stand-ins here. The SQL itself is proven in tests/db/contract. */
type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, recorded: [] as Record<string, unknown>[], failTable: "", decision: "allow", resolved: undefined as unknown }));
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
  rpc: async (_name: string, args: { p_reading: Row }) => { h.recorded.push(args.p_reading); return { data: true, error: null }; },
}) }));
vi.mock("@/lib/db/store", async (original) => ({ ...await original<object>(), isPostgres: () => true }));
vi.mock("@/lib/execution", async (original) => ({ ...await original<object>(), workerStoreScope: (fn: () => unknown) => fn() }));
vi.mock("@/lib/execution/platform", async (original) => ({ ...await original<object>(), createConnectionsPort: () => ({ resolve: async () => h.resolved }) }));
vi.mock("@/lib/capabilities/platform", async (original) => ({ ...await original<object>(), platformBroker: async () => ({ authorizeRead: async () => ({ decision: { outcome: h.decision }, claims: h.decision === "allow" ? { ws: "ws" } : undefined }) }) }));
const { inventoryHousekeeping, platformInventoryPorts } = await import("@/lib/env-lifetime/inventory-job");

const sql = { query: async () => [] } as unknown as Sql;
const NOW = new Date("2026-12-20T08:00:00.000Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const seen: { connectionId: string; regions: string[] }[] = [];
const ports = { withObserveSession: async (t: { connectionId: string; regions: string[] }) => { seen.push(t); return { found: [], accountId: "1" } as never; }, records: async () => ({ environments: new Map(), resources: new Map() }) };
const connection = (id: string) => ({ id, workspace_id: "ws", provider: "aws", data: {} });
const environment = (id: string, connectionId: string) => ({ id, workspace_id: "ws", project_id: "p", connection_id: connectionId, data: { region: "eu-west-1" } });

beforeEach(() => {
  vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
  Object.assign(h, { recorded: [], failTable: "", decision: "allow", tables: { connections: [], environments: [], aws_inventory_readings: [] } });
  h.resolved = { id: "pc", workspaceId: "ws", status: "verified", config: { provider: "aws", accountId: "123456789012" } };
  seen.length = 0;
});
afterEach(() => vi.unstubAllEnvs());

describe("the inventory pass", () => {
  it("reads due connections, longest wait first, and skips fresh ones and ones without environments", async () => {
    h.tables = { connections: ["fresh", "late", "new", "unused"].map(connection), environments: ["fresh", "late", "new"].map((c) => environment(`e-${c}`, c)),
      aws_inventory_readings: [{ workspace_id: "ws", connection_id: "fresh", outcome: "complete", observed_at: ago(3), regions: ["eu-west-1"] }, { workspace_id: "ws", connection_id: "late", outcome: "complete", observed_at: ago(40) }] };
    expect(await inventoryHousekeeping(sql, { ports, now: () => NOW })).toEqual({ read: 2, unreadable: 0 });
    expect(seen.map((t) => t.connectionId)).toEqual(["new", "late"]);
    expect(seen[0].regions).toEqual(["eu-west-1"]);
    expect(h.recorded.map((r) => r.outcome)).toEqual(["complete", "complete"]);
  });
  it("reads every page of connections", async () => {
    h.tables.connections = Array.from({ length: 501 }, (_, i) => connection(`c${i}`));
    h.tables.environments = [environment("e", "c500")];
    expect(await inventoryHousekeeping(sql, { ports, now: () => NOW, limit: 600 })).toEqual({ read: 1, unreadable: 0 });
  });
  it("fails the job when Zenith's records cannot be read, and does nothing outside the beta", async () => {
    h.failTable = "connections";
    await expect(inventoryHousekeeping(sql, { ports })).rejects.toThrow("records could not be read");
    vi.stubEnv("ZENITH_BETA_PROFILE", "");
    expect(await inventoryHousekeeping(sql, { ports })).toBeUndefined();
  });
});

describe("the observe session", () => {
  const target = { workspaceId: "ws", connectionId: "c", regions: [] };
  const open = (accountId = "123456789012") => {
    const withSession = vi.fn(async (_r: unknown, fn: (s: unknown) => unknown) => fn({ provider: "aws", accountId }));
    return { withSession, run: () => platformInventoryPorts(sql, { withSession } as unknown as CredentialBroker, { projectId: "p", environmentId: "e" }).withObserveSession(target, new AbortController().signal, async (s) => s.accountId) };
  };
  it("asks for the observe role only", async () => {
    const o = open();
    expect(await o.run()).toBe("123456789012");
    expect(o.withSession.mock.calls[0][0]).toMatchObject({ connectionId: "pc", purpose: "observe" });
  });
  it("refuses an unverified or revoked connection, a policy denial and a session for another account", async () => {
    const saved = h.resolved as object;
    for (const bad of [null, { ...saved, status: "failed" }, { ...saved, revokedAt: "x" }, { ...saved, workspaceId: "other" }]) {
      h.resolved = bad;
      const o = open();
      await expect(o.run()).rejects.toMatchObject({ name: "CredentialDeniedError" });
      expect(o.withSession).not.toHaveBeenCalled();
    }
    h.resolved = saved;
    await expect(open("999999999999").run()).rejects.toMatchObject({ name: "CredentialDeniedError" });
    h.decision = "deny";
    await expect(open().run()).rejects.toMatchObject({ name: "CredentialDeniedError" });
  });
});
