/** Reconciliation of repository connections against mocked GitHub answers and real PGlite platform SQL. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openPlatformDb, type PlatformDbHandle } from "@/lib/controlplane/db";
import { captureGithubWebhookFence } from "@/lib/sources/github/webhook-store";
import { readGithubBindingChecks, reconcileGithubBindings, refreshGithubBindings } from "@/lib/sources/github/reconcile";
import { createGithubSourceStore } from "@/lib/sources/github/store";
import { api, INSTALL_TOKEN, json, keys } from "./fixtures";

const WS = "ws-reconcile";
let db: PlatformDbHandle, material: Awaited<ReturnType<typeof keys>>;
const env = () => ({ ZENITH_GITHUB_APP_ID: "42", ZENITH_GITHUB_APP_PRIVATE_KEY_FILE: material.config.privateKeyFile });
/** GitHub's answers with overrides per URL; the default installation still grants repository 99. */
function github(over: Record<string, () => Response | Promise<Response>> = {}) {
  const base = api(), impl = base.getMockImplementation()!;
  return vi.fn<typeof fetch>(async (url, init) => {
    const value = String(url);
    for (const [part, answer] of Object.entries(over)) if (value === `https://api.github.com${part}`) return answer();
    if (value.startsWith("https://api.github.com/installation/repositories?")) return json({ total_count: 1, repositories: [{ id: 99 }] });
    return impl(url, init);
  });
}
const bindingId = async (repo = "app") => (await createGithubSourceStore(db).getState(WS, { owner: "acme", repo }))!.bindingId;
const run = (fetchImpl: typeof fetch, extra: object = {}) => reconcileGithubBindings(db, { env: env(), fetchImpl, ...extra });

beforeEach(async () => {
  material = await keys(); db = await openPlatformDb({ kind: "pglite", migrate: true });
  await db.query(`insert into platform.github_source_bindings (workspace_id, app_id, installation_id, repository_id, owner, repo, version, bound_by) values ($1,'42',7,99,'acme','app',1,'human')`, [WS]);
}, 60_000);
afterEach(async () => { await db.close(); await material.close(); });

describe("GitHub connection reconciliation", () => {
  it("runs from the durable maintenance schedule", async () => {
    const { CRITICAL_JOBS, MAINTENANCE_JOBS, runCriticalJob } = await import("@/lib/platform/critical-jobs");
    expect(CRITICAL_JOBS["github-bindings"]).toMatchObject({ cadenceMs: 60_000, durableOnly: true });
    vi.stubEnv("ZENITH_GITHUB_APP_ID", "42"); vi.stubEnv("ZENITH_GITHUB_APP_PRIVATE_KEY_FILE", material.config.privateKeyFile);
    vi.stubGlobal("fetch", github({ "/app/installations/7": () => json({ message: "Not Found" }, 404) }));
    try {
      const ran = await runCriticalJob(db, "github-bindings", "temporal", () => MAINTENANCE_JOBS["github-bindings"](db));
      expect(ran).toMatchObject({ status: "ok", value: { configured: 1, checked: 1, revoked: 1 } });
      expect((await createGithubSourceStore(db).getState(WS))!.revoked).toBe(true);
    } finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); }
  });

  it("records a confirmed connection and leaves it alone", async () => {
    const fetchImpl = github();
    expect(await run(fetchImpl)).toEqual({ configured: 1, checked: 1, connected: 1, revoked: 0, unconfirmed: 0 });
    const check = (await readGithubBindingChecks(db, WS, [await bindingId()])).get(await bindingId())!;
    expect(check).toMatchObject({ outcome: "connected" }); expect(check.confirmedAt).toBeTruthy();
    expect(await createGithubSourceStore(db).getState(WS)).toMatchObject({ revoked: false, binding: { version: 1 } });
    // Confirmed moments ago: the next pass doesn't ask again, and the short-lived token was revoked.
    expect((await run(github())).checked).toBe(0);
    expect(fetchImpl.mock.calls.filter(([url, init]) => String(url).endsWith("/installation/token") && init?.method === "DELETE")).toHaveLength(1);
    expect(JSON.stringify(await db.query("select * from platform.github_binding_checks"))).not.toContain(INSTALL_TOKEN);
  });

  it.each([
    ["installation_deleted", { "/app/installations/7": () => json({ message: "Not Found" }, 404) }],
    ["installation_suspended", { "/app/installations/7": () => json({ id: 7, app_id: 42, suspended_at: "2026-10-03T00:00:00Z" }) }],
    ["repositories_removed", { "/installation/repositories?per_page=100&page=1": () => json({ total_count: 1, repositories: [{ id: 1 }] }) }],
  ] as const)("a missed webhook is caught: %s", async (reason, over) => {
    const before = await captureGithubWebhookFence(db, "42", 7);
    expect(await run(github(over))).toMatchObject({ checked: 1, revoked: 1 });
    expect(await createGithubSourceStore(db).getState(WS)).toMatchObject({ revoked: true, revokedReason: reason, binding: { version: 2 } });
    expect(await db.query("select action, actor_id, reason from platform.github_binding_events where workspace_id=$1", [WS])).toEqual([{ action: "revoked", actor_id: "github_reconcile", reason }]);
    // A callback verified before the loss can't restore the grant.
    expect((await captureGithubWebhookFence(db, "42", 7)).generation).not.toBe(before.generation);
    expect((await run(github(), { olderThanMs: 0 })).checked).toBe(0);
  });

  it.each([
    ["GitHub is down", { "/app/installations/7": () => json({}, 502) }],
    ["the network fails", { "/app/installations/7": () => { throw new TypeError("offline"); } }],
    ["the App identity is refused", { "/app": () => json({ message: "Bad credentials" }, 401) }],
    ["another App answers", { "/app": () => json({ id: 43, slug: "other" }) }],
    ["the App itself reads as missing", { "/app": () => json({ message: "Not Found" }, 404) }],
    ["the repository list is cut short", { "/installation/repositories?per_page=100&page=1": () => json({ total_count: 5, repositories: [{ id: 1 }] }) }],
    ["the suspension field is missing", { "/app/installations/7": () => json({ id: 7, app_id: 42 }) }],
  ] as const)("keeps access and says unconfirmed when %s", async (_name, over) => {
    expect(await run(github(over))).toMatchObject({ checked: 1, revoked: 0, unconfirmed: 1 });
    expect(await createGithubSourceStore(db).getState(WS)).toMatchObject({ revoked: false, binding: { version: 1 } });
    const check = [...(await readGithubBindingChecks(db, WS, [await bindingId()])).values()][0];
    expect(check.outcome).toBe("unconfirmed"); expect(check.confirmedAt).toBeUndefined();
  });

  it("does nothing without an App, and never judges another App's connection", async () => {
    const fetchImpl = github();
    expect(await reconcileGithubBindings(db, { env: {}, fetchImpl })).toMatchObject({ configured: 0, checked: 0 });
    await db.query("update platform.github_source_bindings set app_id='77' where workspace_id=$1", [WS]);
    expect(await run(fetchImpl)).toMatchObject({ unconfirmed: 1, revoked: 0 }); expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("a view re-check is limited to the caller's workspace", async () => {
    await db.query(`insert into platform.github_source_bindings (workspace_id, app_id, installation_id, repository_id, owner, repo, version, bound_by) values ('other','42',7,99,'acme','app',1,'human')`);
    const lost = github({ "/app/installations/7": () => json({}, 404) });
    await refreshGithubBindings(db, "other", [await bindingId()], { env: env(), fetchImpl: lost });
    expect(lost).not.toHaveBeenCalled();
    await refreshGithubBindings(db, WS, [await bindingId()], { env: env(), fetchImpl: lost });
    expect(await createGithubSourceStore(db).getState(WS)).toMatchObject({ revoked: true });
    expect(await createGithubSourceStore(db).getState("other")).toMatchObject({ revoked: false });
  });
});
