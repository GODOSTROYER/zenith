/**
 * D6: one GitHub repository may be connected by several workspaces, but each workspace
 * binding needs its own OAuth proof that the signing-in GitHub user can access the
 * App installation. Real route wrapper and PGlite SQL; GitHub HTTP is mocked.
 */
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { chmod, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/session";
import type { Member, Workspace } from "@/lib/domain/types";
import type { PlatformDb } from "@/lib/controlplane/types";
import { tempDataDir } from "../_support/data-dir";
import { keys, USER_TOKEN } from "./fixtures";
import { githubApi, revokeCalls } from "./github-d6-fixtures";

tempDataDir("zenith-github-d6-", { fast: true });
process.env.ZENITH_STORE = "file";
const state = vi.hoisted(() => ({ user: { id: "alice", email: "alice@zenith.test", name: "Alice" } as SessionUser | null, db: undefined as PlatformDb | undefined, mfaClaims: vi.fn(), mfaUser: vi.fn() }));
vi.mock("@/lib/server/boot", () => ({ ensureBoot: async () => undefined }));
vi.mock("@/lib/supabase/env", async (original) => ({ ...await original<typeof import("@/lib/supabase/env")>(),
  SUPABASE_URL: "http://auth.test", SUPABASE_PUBLIC_KEY: "synthetic-publishable-key", isSupabaseConfigured: () => true }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getClaims: state.mfaClaims, getUser: state.mfaUser } }) }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => state.user }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductRequestAccess: async () => undefined }));
vi.mock("@/lib/hosted/access/identity", () => ({ verifyRequestIdentity: async () => ({ subject: state.user?.id, email: state.user?.email, emailVerified: true }) }));
vi.mock("@/lib/controlplane/db/open", async (original) => ({ ...await original<typeof import("@/lib/controlplane/db/open")>(), platformDb: async () => state.db! }));

const { resetDb } = await import("@/lib/db/store");
const { NextRequest } = await import("next/server");
const { openPlatformDb } = await import("@/lib/controlplane/db");
const { createGithubSourceStore } = await import("@/lib/sources/github/store");
const { createGithubAccess, createGithubImmutableSourceAccess } = await import("@/lib/sources/github/runtime");
const { createGithubWebhookHandler } = await import("@/lib/sources/github/webhook");
const { GET, POST } = await import("@/app/api/platform/v1/github/callback/route");

const ROOT = "https://zenith.test/api/platform/v1/github/callback";
const A = "d6-ws-a", B = "d6-ws-b";
const USERS: Record<string, SessionUser> = {
  alice: { id: "alice", email: "alice@zenith.test", name: "Alice" },
  bob: { id: "bob", email: "bob@zenith.test", name: "Bob" },
  mallory: { id: "mallory", email: "mallory@zenith.test", name: "Mallory" },
};
let material: Awaited<ReturnType<typeof keys>>;
let fetchImpl: ReturnType<typeof githubApi>;
/** Installations the current GitHub user's token can see (`GET /user/installations`). */
let userInstallations: Record<string, number[]>;
let directory: string; let webhookSecretFile: string; let webhookSecret: Buffer;
const appEnv = () => ({ ZENITH_GITHUB_APP_ID: "42", ZENITH_GITHUB_APP_PRIVATE_KEY_FILE: material.config.privateKeyFile, ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE: webhookSecretFile });

beforeAll(async () => {
  material = await keys(); state.db = await openPlatformDb({ kind: "pglite" });
  directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "zenith-github-d6-")));
  await chmod(directory, 0o700); webhookSecretFile = path.join(directory, "secret");
  webhookSecret = Buffer.from(randomBytes(32).toString("hex"));
  // Written the way `echo "$SECRET" > file` would: with a trailing newline.
  await writeFile(webhookSecretFile, Buffer.concat([webhookSecret, Buffer.from("\n")]), { mode: 0o600 });
}, 60_000);
afterAll(async () => { await state.db?.close(); await material.close(); webhookSecret?.fill(0); if (directory) await rm(directory, { recursive: true, force: true }); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
beforeEach(async () => {
  vi.stubEnv("ZENITH_PLATFORM_ORIGIN", "https://zenith.test"); vi.stubEnv("ZENITH_HOSTED_MODE", "0");
  vi.stubEnv("ZENITH_GITHUB_APP_ID", "42"); vi.stubEnv("ZENITH_GITHUB_APP_PRIVATE_KEY_FILE", material.config.privateKeyFile);
  vi.stubEnv("ZENITH_GITHUB_APP_CLIENT_ID", "Iv1.synthetic"); vi.stubEnv("ZENITH_GITHUB_APP_CLIENT_SECRET_FILE", material.config.clientSecretFile!);
  userInstallations = { alice: [7], bob: [7], mallory: [] };
  fetchImpl = githubApi({ installations: () => userInstallations[state.user?.id ?? ""] ?? [] });
  vi.stubGlobal("fetch", fetchImpl);
  state.mfaClaims.mockImplementation(async () => ({ data: { claims: { sub: state.user?.id ?? "", aal: "aal2", exp: Date.now() / 1000 + 600,
    amr: [{ method: "totp", timestamp: Date.now() / 1000 }] } }, error: null }));
  state.mfaUser.mockImplementation(async () => ({ data: { user: { id: state.user?.id ?? "", email_confirmed_at: new Date().toISOString(),
    factors: [{ factor_type: "totp", status: "verified" }] } }, error: null }));
  resetDb({ workspaces: [A, B].map((id) => ({ id, name: id, slug: id, createdAt: new Date(0).toISOString() } as Workspace)), members: [
    { id: "alice", workspaceId: A, email: "alice@zenith.test", name: "Alice", role: "admin" },
    { id: "bob", workspaceId: B, email: "bob@zenith.test", name: "Bob", role: "admin" },
    { id: "mallory", workspaceId: B, email: "mallory@zenith.test", name: "Mallory", role: "admin" },
  ] as Member[] });
  for (const table of ["github_discovery_sessions", "github_binding_events", "github_install_intents", "github_source_bindings"])
    await state.db!.query(`delete from platform.${table} where workspace_id = any($1::text[])`, [`{${A},${B}}`]);
});

function as(user: keyof typeof USERS) { state.user = USERS[user]; }
async function call(workspace: string, method: "GET" | "POST", query = "", opts: { cookie?: string; body?: string } = {}) {
  return (method === "GET" ? GET : POST)(new NextRequest(ROOT + query, {
    method, headers: { cookie: `zenith-workspace=${workspace}${opts.cookie ? `; ${opts.cookie}` : ""}`, ...(method === "POST" ? { origin: "https://zenith.test", "content-type": "application/x-www-form-urlencoded" } : {}) },
    ...(method === "POST" ? { body: opts.body ?? "repository=acme%2Fapp" } : {}),
  }), { params: Promise.resolve({}) });
}
/** Full browser flow: install form, installation callback, OAuth callback. */
async function connect(workspace: string) {
  const started = await call(workspace, "POST"); expect(started.status).toBe(303);
  const installState = new URL(started.headers.get("location")!).searchParams.get("state")!;
  const cookie = started.headers.get("set-cookie")!.split(";")[0];
  expect((await call(workspace, "GET", `?installation_id=7&setup_action=install&state=${installState}`, { cookie })).status).toBe(303);
  return call(workspace, "GET", `?code=synthetic-code&state=${installState}`, { cookie });
}
function webhook(action: "deleted" | "suspend") {
  const bytes = Buffer.from(JSON.stringify({ action, installation: { id: 7, app_id: 42, suspended_at: action === "suspend" ? "2026-12-09T00:00:00Z" : null, suspended_by: action === "suspend" ? { id: 55 } : null }, sender: { id: 55 } }));
  return createGithubWebhookHandler({ db: async () => state.db!, env: appEnv() })(new Request("https://zenith.test/api/platform/v1/github/webhook", { method: "POST", body: new Uint8Array(bytes).buffer, headers: {
    "content-type": "application/json", "x-github-event": "installation", "x-github-delivery": randomUUID(),
    "x-hub-signature-256": `sha256=${createHmac("sha256", webhookSecret).update(bytes).digest("hex")}` } }));
}
const userInstallationCalls = () => fetchImpl.mock.calls.filter(([url]) => String(url).startsWith("https://api.github.com/user/installations?"));

describe("D6: same repository, several workspaces, one installation proof per binding", () => {
  it("two workspaces bind the same repository, each through its own OAuth installation proof", async () => {
    as("alice"); expect((await connect(A)).status).toBe(200);
    expect(userInstallationCalls()).toHaveLength(1); expect(revokeCalls(fetchImpl)).toHaveLength(1);
    as("bob"); expect((await connect(B)).status).toBe(200);
    // B did not reuse A's proof: a second user-installation check and a second token revocation.
    expect(userInstallationCalls()).toHaveLength(2); expect(revokeCalls(fetchImpl)).toHaveLength(2);
    const store = createGithubSourceStore(state.db!);
    const a = (await store.getState(A, { repositoryId: 99 }))!, b = (await store.getState(B, { repositoryId: 99 }))!;
    expect(a).toMatchObject({ revoked: false, binding: { workspaceId: A, installationId: 7, repositoryId: 99, version: 1 } });
    expect(b).toMatchObject({ revoked: false, binding: { workspaceId: B, installationId: 7, repositoryId: 99, version: 1 } });
    expect(a.bindingId).not.toBe(b.bindingId);
    const audit = await state.db!.query<{ workspace_id: string; actor_id: string }>("select workspace_id,actor_id from platform.github_binding_events where workspace_id=any($1::text[]) order by workspace_id", [`{${A},${B}}`]);
    expect(audit).toEqual([{ workspace_id: A, actor_id: "alice" }, { workspace_id: B, actor_id: "bob" }].map(row => expect.objectContaining(row)));
    expect(JSON.stringify(await state.db!.query("select * from platform.github_source_bindings where workspace_id=any($1::text[])", [`{${A},${B}}`]))).not.toContain(USER_TOKEN);
  });

  it("refuses a workspace whose GitHub user lacks access to the installation, even when another workspace has it bound", async () => {
    as("alice"); expect((await connect(A)).status).toBe(200);
    as("mallory");
    const refused = await connect(B);
    expect(refused.status).toBe(403);
    expect(JSON.stringify(await refused.json())).toContain("cannot access this GitHub App installation");
    expect(await createGithubSourceStore(state.db!).getState(B)).toBeUndefined();
    // No installation token was minted for the refused proof; its user token was still revoked.
    expect(fetchImpl.mock.calls.filter(([url]) => String(url).endsWith("/access_tokens"))).toHaveLength(1);
    expect(revokeCalls(fetchImpl)).toHaveLength(2);
    expect(await createGithubSourceStore(state.db!).getState(A, { repositoryId: 99 })).toMatchObject({ revoked: false });
  });

  it("workspace B without its own binding is refused installed access although A has one", async () => {
    as("alice"); expect((await connect(A)).status).toBe(200);
    fetchImpl.mockClear();
    const use = vi.fn(async () => "code");
    const access = createGithubAccess({ db: async () => state.db!, fetchImpl, env: appEnv() });
    await expect(access({ owner: "acme", repo: "app", workspaceId: B, accessKind: "installed" }, use)).rejects.toMatchObject({ code: "unavailable" });
    const immutable = createGithubImmutableSourceAccess({ db: async () => state.db!, fetchImpl, env: appEnv() });
    await expect(immutable({ owner: "acme", repo: "app", workspaceId: B, ref: "main", accessKind: "installed" }, use)).rejects.toMatchObject({ code: "unavailable" });
    expect(use).not.toHaveBeenCalled(); expect(fetchImpl).not.toHaveBeenCalled();
    // Store reads and writes are tenant scoped: B cannot see, select or revoke A's binding.
    const store = createGithubSourceStore(state.db!);
    const a = (await store.getState(A, { repositoryId: 99 }))!;
    expect(await store.getState(B, { bindingId: a.bindingId })).toBeUndefined();
    expect(await store.getBinding(B, { repositoryId: 99 })).toBeUndefined();
    await expect(store.revoke({ workspaceId: B, actorId: "bob", bindingId: a.bindingId, expectedVersion: 1 })).rejects.toMatchObject({ code: "conflict" });
    as("bob");
    expect((await call(B, "POST", "", { body: `action=revoke&bindingId=${a.bindingId}&version=1` })).status).toBe(409);
    expect(await store.getState(A, { repositoryId: 99 })).toMatchObject({ revoked: false, binding: { version: 1 } });
    // A's own installed access works.
    expect(await access({ owner: "acme", repo: "app", workspaceId: A, accessKind: "installed" }, use)).toBe("code");
  });

  it("revoking A's binding leaves B's binding intact", async () => {
    as("alice"); expect((await connect(A)).status).toBe(200);
    as("bob"); expect((await connect(B)).status).toBe(200);
    const store = createGithubSourceStore(state.db!);
    const a = (await store.getState(A, { repositoryId: 99 }))!;
    as("alice");
    expect((await call(A, "POST", "", { body: `action=revoke&bindingId=${a.bindingId}&version=1` })).status).toBe(200);
    expect(await store.getState(A, { repositoryId: 99 })).toMatchObject({ revoked: true, revokedReason: "user_unbind", binding: { version: 2 } });
    expect(await store.getState(B, { repositoryId: 99 })).toMatchObject({ revoked: false, binding: { version: 1 } });
    const use = vi.fn(async () => "code");
    const access = createGithubAccess({ db: async () => state.db!, fetchImpl, env: appEnv() });
    expect(await access({ owner: "acme", repo: "app", workspaceId: B, accessKind: "installed" }, use)).toBe("code");
    await expect(access({ owner: "acme", repo: "app", workspaceId: A, accessKind: "installed" }, use)).rejects.toMatchObject({ code: "unavailable" });
  });

  it("an installation-deleted webhook revokes both workspaces' bindings", async () => {
    as("alice"); expect((await connect(A)).status).toBe(200);
    as("bob"); expect((await connect(B)).status).toBe(200);
    expect((await webhook("deleted")).status).toBe(204);
    const store = createGithubSourceStore(state.db!);
    for (const workspace of [A, B]) {
      expect(await store.getState(workspace, { repositoryId: 99 })).toMatchObject({ revoked: true, revokedReason: "installation_deleted", binding: { version: 2 } });
      await expect(store.getBinding(workspace, { repositoryId: 99 })).rejects.toMatchObject({ code: "refused" });
    }
  });
});
