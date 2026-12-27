/**
 * Re-checks repository connections with GitHub, so a missed webhook does not leave the app saying "connected".
 *
 * Level-triggered: each pass takes the connections checked longest ago, asks GitHub about their installation once,
 * and revokes only what GitHub explicitly reports as gone. An outage, a rate limit or a refused App identity is
 * recorded as "unconfirmed" and changes no access. Restoring access always needs a person and a fresh proof.
 */
import type { PlatformDb, Sql } from "@/lib/controlplane/types";
import { createGithubApp, githubAppConfig, type GithubInstallationAccess } from "./app";
import { GithubSourceError, identifier } from "./types";
import { revokeLostGithubBinding } from "./webhook-store";

export type GithubBindingCheckOutcome = "connected" | "revoked" | "unconfirmed";
export interface GithubBindingCheck { outcome: GithubBindingCheckOutcome; checkedAt: string; confirmedAt?: string }
export interface GithubReconcileResult { configured: number; checked: number; connected: number; revoked: number; unconfirmed: number }
export interface GithubReconcileDeps { fetchImpl?: typeof fetch; env?: Readonly<Record<string, string | undefined>>; signal?: AbortSignal }

/** A connection confirmed within this window is not asked about again by the periodic pass. */
export const RECHECK_AFTER_MS = 15 * 60_000;
/** A page that shows or uses one connection re-checks it after this long. */
export const RECHECK_ON_VIEW_MS = 5 * 60_000;

interface Row { workspace_id: string; binding_id: string; app_id: string; installation_id: number | string; repository_id: number | string; version: number }

function verdict(access: GithubInstallationAccess, repositoryId: number): { outcome: "connected" | "unconfirmed" } | { outcome: "revoked"; reason: "installation_deleted" | "installation_suspended" | "repositories_removed" } {
  if (access.state === "deleted") return { outcome: "revoked", reason: "installation_deleted" };
  if (access.state === "suspended") return { outcome: "revoked", reason: "installation_suspended" };
  if (!("repositoryIds" in access)) return { outcome: "unconfirmed" };
  if (access.repositoryIds.has(repositoryId)) return { outcome: "connected" };
  return access.complete ? { outcome: "revoked", reason: "repositories_removed" } : { outcome: "unconfirmed" };
}

async function record(db: Sql, workspaceId: string, bindingId: string, outcome: GithubBindingCheckOutcome): Promise<void> {
  await db.query(`insert into platform.github_binding_checks (workspace_id, binding_id, outcome, confirmed_at)
    values ($1, $2, $3::text, case when $3::text = 'connected' then clock_timestamp() end)
    on conflict (workspace_id, binding_id) do update set outcome = excluded.outcome, checked_at = clock_timestamp(),
      confirmed_at = coalesce(excluded.confirmed_at, platform.github_binding_checks.confirmed_at)`, [workspaceId, bindingId, outcome]);
}

async function reconcileRows(db: PlatformDb, rows: Row[], deps: GithubReconcileDeps): Promise<Omit<GithubReconcileResult, "configured">> {
  const out = { checked: 0, connected: 0, revoked: 0, unconfirmed: 0 };
  if (db.kind !== "postgres" && db.kind !== "pglite") throw new GithubSourceError("unavailable");
  const config = githubAppConfig(deps.env);
  if (!config) return out;
  const app = createGithubApp(config, { fetchImpl: deps.fetchImpl });
  const answers = new Map<number, GithubInstallationAccess>();
  for (const row of rows) {
    if (deps.signal?.aborted) break;
    const installationId = Number(row.installation_id);
    // A binding made by another App registration can't be asked about with this one's identity.
    let access: GithubInstallationAccess = { state: "unknown" };
    if (row.app_id === config.appId) {
      access = answers.get(installationId) ?? await app.installationAccess(installationId, deps.signal);
      answers.set(installationId, access);
    }
    const next = verdict(access, Number(row.repository_id));
    if (next.outcome === "revoked") {
      const changed = await revokeLostGithubBinding(db, db.kind, { workspaceId: row.workspace_id, bindingId: row.binding_id, appId: row.app_id, installationId, version: Number(row.version) }, next.reason);
      if (!changed) continue; // a person or a webhook changed it first; the next pass reads the newer state
    }
    await record(db, row.workspace_id, row.binding_id, next.outcome);
    out.checked++; out[next.outcome]++;
  }
  return out;
}

const COLUMNS = "b.workspace_id, b.binding_id, b.app_id, b.installation_id, b.repository_id, b.version";

/** One bounded system pass over every workspace, oldest check first. Counts only; never names or errors. */
export async function reconcileGithubBindings(db: PlatformDb, deps: GithubReconcileDeps & { limit?: number; olderThanMs?: number } = {}): Promise<GithubReconcileResult> {
  const limit = deps.limit ?? 50, olderThanMs = deps.olderThanMs ?? RECHECK_AFTER_MS;
  if (!Number.isInteger(limit) || limit < 1 || limit > 500 || !Number.isInteger(olderThanMs) || olderThanMs < 0) throw new GithubSourceError("invalid");
  let configured = false;
  try { configured = Boolean(githubAppConfig(deps.env)); } catch { configured = false; }
  if (!configured) return { configured: 0, checked: 0, connected: 0, revoked: 0, unconfirmed: 0 };
  // System maintenance across tenants, like webhook revocation: rows are selected by due time and acted on by their own keys.
  const rows = await db.query<Row>(`select ${COLUMNS} from platform.github_source_bindings b
    left join platform.github_binding_checks c on c.workspace_id = b.workspace_id and c.binding_id = b.binding_id
    where b.revoked_at is null and (c.checked_at is null or c.checked_at <= clock_timestamp() - ($1::int * interval '1 millisecond'))
    order by c.checked_at nulls first, b.workspace_id, b.binding_id limit $2`, [olderThanMs, limit]);
  return { configured: 1, ...await reconcileRows(db, rows, deps) };
}

/** Re-check the named connections of one workspace when their last check is older than `olderThanMs`. Never throws for GitHub's sake. */
export async function refreshGithubBindings(db: PlatformDb, workspaceId: string, bindingIds: readonly string[], deps: GithubReconcileDeps & { olderThanMs?: number } = {}): Promise<void> {
  const ids = [...new Set(bindingIds)].map(identifier).slice(0, 20);
  if (!ids.length) return;
  try { if (!githubAppConfig(deps.env)) return; } catch { return; }
  const rows = await db.query<Row>(`select ${COLUMNS} from platform.github_source_bindings b
    left join platform.github_binding_checks c on c.workspace_id = b.workspace_id and c.binding_id = b.binding_id
    where b.workspace_id = $1 and b.binding_id in (select jsonb_array_elements_text($2::text::jsonb)) and b.revoked_at is null
      and (c.checked_at is null or c.checked_at <= clock_timestamp() - ($3::int * interval '1 millisecond'))`,
  [identifier(workspaceId), JSON.stringify(ids), deps.olderThanMs ?? RECHECK_ON_VIEW_MS]);
  if (rows.length) await reconcileRows(db, rows, { ...deps, signal: AbortSignal.any([...(deps.signal ? [deps.signal] : []), AbortSignal.timeout(12_000)]) });
}

export async function readGithubBindingChecks(db: Sql, workspaceId: string, bindingIds: readonly string[]): Promise<Map<string, GithubBindingCheck>> {
  if (!bindingIds.length) return new Map();
  const rows = await db.query<{ binding_id: string; outcome: GithubBindingCheckOutcome; checked_at: Date | string; confirmed_at: Date | string | null }>(
    "select binding_id, outcome, checked_at, confirmed_at from platform.github_binding_checks where workspace_id = $1 and binding_id in (select jsonb_array_elements_text($2::text::jsonb))",
    [identifier(workspaceId), JSON.stringify([...new Set(bindingIds)].map(identifier))]);
  return new Map(rows.map(r => [r.binding_id, { outcome: r.outcome, checkedAt: new Date(r.checked_at).toISOString(), ...(r.confirmed_at ? { confirmedAt: new Date(r.confirmed_at).toISOString() } : {}) }]));
}
