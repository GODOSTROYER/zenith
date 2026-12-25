/** Runs the inventory for every AWS connection an environment uses, from housekeeping, and reads the stored results. */
import { platformBroker } from "@/lib/capabilities/platform";
import { awsPrivateBetaEnabled } from "@/lib/beta/profile";
import { repos } from "@/lib/controlplane/db";
import type { Sql } from "@/lib/controlplane/types";
import { CredentialDeniedError, type CredentialBroker } from "@/lib/credentials/types";
import { pgClient } from "@/lib/db/postgres-store";
import { isPostgres } from "@/lib/db/store";
import { workerStoreScope } from "@/lib/execution";
import { createConnectionsPort } from "@/lib/execution/platform";
import { platformCredentialBroker } from "@/lib/platform/credentials";
import { RECONCILER_PRINCIPAL } from "@/lib/reconcile/types";
import { takeInventory, type InventoryItem, type InventoryPorts, type InventoryReading, type InventoryRecords, type InventoryTarget } from "./inventory";

/** A complete reading is repeated after this long, well inside the hour after which new deployments are held. */
const REFRESH_MS = 15 * 60_000;
const RETRY_UNREADABLE_MS = 2 * 60_000;
const PAGE = 500;

export const inventoryDue = (last: { outcome: string; observedAt: string } | undefined, now: Date): boolean =>
  !last || !(now.getTime() - Date.parse(last.observedAt) < (last.outcome === "complete" ? REFRESH_MS : RETRY_UNREADABLE_MS));

interface EnvironmentRow { id: string; workspace_id: string; project_id: string; connection_id: string | null; data: { expiresAt?: string; region?: string; target?: { region?: string } } | null }

/** All rows, page by page: PostgREST cuts a long answer short without saying so. */
async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error || !Array.isArray(data)) throw new Error("Zenith's own records could not be read.");
    rows.push(...(data as T[]));
    if (data.length < PAGE) return rows;
  }
}

export function platformInventoryPorts(db: Sql, credentials: CredentialBroker, environment: { projectId: string; environmentId: string }): InventoryPorts {
  return {
    async withObserveSession(target, signal, fn) {
      const scope = { workspaceId: target.workspaceId, ...environment };
      const connection = await createConnectionsPort(db).resolve({ workspaceId: target.workspaceId, connectionId: target.connectionId });
      if (!connection || connection.workspaceId !== target.workspaceId || connection.status !== "verified" || connection.revokedAt || connection.config.provider !== "aws")
        throw new CredentialDeniedError("The inventory needs a verified AWS connection in this workspace.");
      const auth = await workerStoreScope(async () => (await platformBroker()).authorizeRead({ capability: "infrastructure.observe", scope, input: {} }, RECONCILER_PRINCIPAL, { audience: "worker", ctx: { origin: "reconciler", via: "reconciler" } }));
      if (auth.decision.outcome !== "allow" || !auth.claims) throw new CredentialDeniedError("Policy refused the inventory read.");
      signal.throwIfAborted();
      const { accountId } = connection.config;
      return credentials.withSession({ connectionId: connection.id, grant: auth.claims, purpose: "observe" }, async (session) => {
        if (session.provider !== "aws" || session.accountId !== accountId) throw new CredentialDeniedError("The inventory session is for a different account.");
        return fn(session);
      });
    },
    async records(target, environmentIds): Promise<InventoryRecords> {
      const environments = new Map<string, { id: string; connectionId?: string; expiresAt?: string }>();
      const resources = new Map<string, Map<string, string>>();
      for (let i = 0; i < environmentIds.length; i += 100) {
        const rows = await allRows<EnvironmentRow>((from, to) => pgClient().from("environments").select("id, workspace_id, project_id, connection_id, data")
          .eq("workspace_id", target.workspaceId).in("id", environmentIds.slice(i, i + 100)).order("id").range(from, to));
        for (const row of rows) environments.set(row.id, { id: row.id, connectionId: row.connection_id ?? undefined, expiresAt: row.data?.expiresAt });
      }
      for (const id of environments.keys())
        resources.set(id, new Map((await repos.resources.listByEnvironment(db, target.workspaceId, id, { includeDeleted: true })).map((r) => [r.address, r.status])));
      return { environments, resources };
    },
  };
}

export interface InventoryPass { read: number; unreadable: number }

/**
 * Bounded by time as well as count: the whole maintenance pass has 100 seconds. Two workers may both read the same account; the newer reading wins in SQL, so that costs
 * a few extra list calls and nothing else. Undefined when the beta profile is off or there is no shared database.
 */
export async function inventoryHousekeeping(db: Sql, options: { limit?: number; now?: () => Date; ports?: InventoryPorts; budgetMs?: number } = {}): Promise<InventoryPass | undefined> {
  if (!awsPrivateBetaEnabled() || !isPostgres()) return undefined;
  const now = options.now ?? (() => new Date());
  const deadline = Date.now() + (options.budgetMs ?? 10_000);
  const connections = await allRows<{ id: string; workspace_id: string; data: { region?: string } | null }>((from, to) => pgClient().from("connections").select("id, workspace_id, data").eq("provider", "aws").order("id").range(from, to));
  const readings = await allRows<{ workspace_id: string; connection_id: string; outcome: string; observed_at: string }>((from, to) => pgClient().from("aws_inventory_readings").select("workspace_id, connection_id, outcome, observed_at").order("workspace_id").order("connection_id").range(from, to));
  const last = new Map(readings.map((r) => [`${r.workspace_id}\n${r.connection_id}`, { outcome: r.outcome, observedAt: r.observed_at }]));
  const keyOf = (c: { workspace_id: string; id: string }) => `${c.workspace_id}\n${c.id}`;
  // The connection that has waited longest goes first, so a busy pass never starves one.
  const due = connections.filter((c) => inventoryDue(last.get(keyOf(c)), now())).sort((a, b) => (Date.parse(last.get(keyOf(a))?.observedAt ?? "") || 0) - (Date.parse(last.get(keyOf(b))?.observedAt ?? "") || 0));
  const pass: InventoryPass = { read: 0, unreadable: 0 };
  for (const connection of due.slice(0, options.limit ?? 10)) {
    if (Date.now() >= deadline) break;
    const environments = await allRows<EnvironmentRow>((from, to) => pgClient().from("environments").select("id, workspace_id, project_id, connection_id, data")
      .eq("workspace_id", connection.workspace_id).eq("connection_id", connection.id).order("id").range(from, to));
    if (!environments.length) continue; // nothing can be deployed through it, and an observe grant is always for one environment
    const ports = options.ports ?? platformInventoryPorts(db, platformCredentialBroker(db), { projectId: environments[0].project_id, environmentId: environments[0].id });
    const regions = [...new Set([connection.data?.region, ...environments.flatMap((e) => [e.data?.region, e.data?.target?.region])].filter((r): r is string => typeof r === "string" && r !== ""))];
    const reading = await takeInventory({ workspaceId: connection.workspace_id, connectionId: connection.id, regions }, ports, { now });
    await recordInventory(reading);
    pass.read++;
    if (reading.outcome === "unreadable") pass.unreadable++;
  }
  return pass;
}

export interface StoredInventory { connectionId: string; outcome: string; observedAt: string; accountId?: string; counts: InventoryReading["counts"]; reason?: string; items: InventoryItem[] }

/** The latest reading for each connection in one workspace. Throws when they cannot be read. */
export async function storedInventory(workspaceId: string): Promise<StoredInventory[]> {
  if (!isPostgres()) return [];
  const rows = await allRows<{ connection_id: string; outcome: string; observed_at: string; account_id: string | null; owned: number; expired: number; orphaned: number; unknown: number; reason: string | null; report: { items?: InventoryItem[] } | null }>((from, to) =>
    pgClient().from("aws_inventory_readings").select("connection_id, outcome, observed_at, account_id, owned, expired, orphaned, unknown, reason, report").eq("workspace_id", workspaceId).order("connection_id").range(from, to));
  return rows.map((r) => ({ connectionId: r.connection_id, outcome: r.outcome, observedAt: r.observed_at, accountId: r.account_id ?? undefined,
    counts: { owned: r.owned, expired: r.expired, orphaned: r.orphaned, unknown: r.unknown }, reason: r.reason ?? undefined, items: r.report?.items ?? [] }));
}

async function recordInventory(reading: InventoryReading): Promise<void> {
  const { error } = await pgClient().rpc("zenith_record_aws_inventory", { p_reading: reading });
  if (error) throw new Error("The inventory reading could not be stored.");
}
