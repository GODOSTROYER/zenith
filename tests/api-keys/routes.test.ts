/**
 * Workspace API keys end to end through the real `route()` wrapper, the real platform v1 routes, the real product store
 * (file store in a temp dir) and the real platform control store (PGlite) — create → use → scope/role/expiry/revoke →
 * 401, tenant isolation and the audit trail. Faked: the session cookie's user and the identity provider's live answer.
 */
import { createHash } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest as RequestType } from "next/server";
import type { SessionUser } from "@/lib/auth/session";
import type { CloudConnection, Environment, Manifest, Member, Project, Workspace } from "@/lib/domain/types";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-api-keys-", { fast: true });
process.env.ZENITH_STORE = "file";
process.env.ZENITH_PLATFORM_BROKER_MEMORY = "1";
process.env.ZENITH_PLATFORM_DB = "pglite";
process.env.ZENITH_PLATFORM_ORIGIN = "https://zenith.test";
delete process.env.ZENITH_AGENT_ORIGIN;

const state = vi.hoisted(() => ({ user: null as SessionUser | null, aal: "aal2" }));

vi.mock("@/lib/server/boot", () => ({ ensureBoot: async () => undefined }));
vi.mock("@/lib/supabase/env", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/supabase/env")>()), isSupabaseConfigured: () => true }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => state.user }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductRequestAccess: async () => undefined }));
vi.mock("@/lib/auth/mfa-policy", () => ({ workspaceMfaControl: async () => ({ privilegedActionsRequireAal2: true, requireForAllMutations: false, maxAgeSeconds: null }) }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: {
  getClaims: async () => ({ data: { claims: { sub: state.user?.id, aal: state.aal, exp: Date.now() / 1000 + 600 } }, error: null }),
  getUser: async () => ({ data: { user: state.user ? { id: state.user.id, email_confirmed_at: new Date().toISOString(), factors: [{ factor_type: "totp", status: "verified" }] } : null }, error: null }),
} }) }));
vi.mock("@/lib/hosted/access/identity", async () => {
  const { HostedError } = await import("@/lib/hosted/contracts");
  return {
    verifyRequestIdentity: async () => {
      if (!state.user) throw new HostedError("sign_in_required", "signed out");
      return { subject: state.user.id, email: state.user.email, emailVerified: true };
    },
  };
});

const { resetDb, db, readAudit } = await import("@/lib/db/store");
const { WORKSPACE_COOKIE } = await import("@/lib/server/workspace");
const { NextRequest } = await import("next/server");
const { platformDb } = await import("@/lib/controlplane/db");
const { resetPlatformBrokerForTests } = await import("@/lib/capabilities/platform");
const { resetApiKeyAuthStateForTests } = await import("@/lib/api-keys/auth");
const { apiKeyGrant } = await import("@/lib/api-keys/grant");
const keys = await import("@/app/api/platform/v1/api-keys/route");
const revoke = await import("@/app/api/platform/v1/api-keys/[id]/revoke/route");
const operations = await import("@/app/api/platform/v1/operations/route");
const propose = await import("@/app/api/platform/v1/capabilities/propose/route");

const ORIGIN = "https://zenith.test";
const AT = "2026-01-01T00:00:00.000Z";
const ws = (id: string): Workspace => ({ id, name: id, slug: id, createdAt: AT }) as Workspace;
const member = (id: string, workspaceId: string, role: Member["role"]): Member => ({ id, workspaceId, role, name: id, email: `${id}@zenith.test` });
const manifest = (): Manifest => ({ version: 1, services: [{ id: "svc-web", name: "web", kind: "web", source: { type: "image", image: "nginx" }, size: "small", replicas: 1, env: [], ownership: "managed" }], resources: [], routes: [], bindings: [] });
const project = (id: string, workspaceId: string): Project => ({ id, workspaceId, name: id, slug: id, workingManifest: manifest(), createdAt: AT, origin: { type: "blank" } }) as Project;
const env = (id: string, projectId: string, connectionId: string): Environment =>
  ({ id, projectId, name: id, class: "sandbox", connectionId, region: "us-east-1", policies: { approvalRequired: false, allowStatefulDeletion: false }, baseDomain: "test", createdAt: AT }) as unknown as Environment;
const connection = (id: string, workspaceId: string): CloudConnection => ({ id, workspaceId, provider: "aws", label: id, region: "us-east-1", status: "healthy", grantedPermissions: [], createdAt: AT }) as unknown as CloudConnection;

function seed() {
  resetDb({
    workspaces: [ws("ws-a"), ws("ws-b")],
    members: [member("ada", "ws-a", "admin"), member("eve", "ws-a", "editor"), member("vic", "ws-a", "viewer"), member("bo", "ws-b", "admin")],
    projects: [project("pa", "ws-a"), project("pb", "ws-b")],
    environments: [env("env-a", "pa", "conn-a"), env("env-b", "pb", "conn-b")],
    connections: [connection("conn-a", "ws-a"), connection("conn-b", "ws-b")],
  });
}
const signIn = (id: string | null) => { state.user = id ? { id, email: `${id}@zenith.test`, name: id } : null; };
const setRole = (id: string, role: Member["role"] | null) => {
  const d = db();
  const row = d.members.find((m) => m.id === id && m.workspaceId === "ws-a")!;
  if (role === null) d.members.splice(d.members.indexOf(row), 1);
  else row.role = role;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>;
type Handler = (req: RequestType, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
interface Opts { body?: unknown; bearer?: string; workspace?: string; headers?: Record<string, string>; params?: Record<string, string>; query?: string }

async function call(handler: Handler, method: string, path: string, opts: Opts = {}): Promise<{ status: number; body: Json; text: string }> {
  const headers: Record<string, string> = { "content-type": "application/json", ...opts.headers };
  if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
  else headers.cookie = `${WORKSPACE_COOKIE}=${opts.workspace ?? "ws-a"}`;
  if (method !== "GET" && !opts.bearer) headers.origin = ORIGIN;
  const req = new NextRequest(`${ORIGIN}/api/platform/v1/${path}${opts.query ?? ""}`, { method, headers, ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}) });
  const res = await handler(req, { params: Promise.resolve(opts.params ?? {}) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : {}, text };
}

async function create(who: string, scopes: string[], expiresInDays: number | null = 30, name = `${who} key`) {
  signIn(who);
  return call(keys.POST as Handler, "POST", "api-keys", { body: { name, scopes, expiresInDays } });
}
const listOps = (bearer: string, opts: Opts = {}) => call(operations.GET as Handler, "GET", "operations", { bearer, ...opts });
const restart = { capability: "service.restart", scope: { workspaceId: "ws-a", projectId: "pa", environmentId: "env-a", resourceId: "svc-web" } };
const auditOf = (actionId: string) => readAudit({ workspaceId: "ws-a" }).filter((e) => e.actionId === actionId);

beforeAll(async () => { await platformDb(); }, 60_000);
beforeEach(() => {
  vi.unstubAllEnvs();
  state.aal = "aal2";
  seed();
  resetPlatformBrokerForTests();
  resetApiKeyAuthStateForTests();
});

describe("API keys: create, list, use", () => {
  it("shows the secret exactly once and stores only its sha256", async () => {
    const created = await create("eve", ["read", "write", "deploy"]);
    expect(created.status).toBe(201);
    const { key, secret } = created.body;
    expect(secret).toMatch(new RegExp(`^${key.id}_[A-Za-z0-9_-]{43}$`));
    expect(key).toMatchObject({ prefix: key.id, scopes: ["read", "write", "deploy"], effectiveScopes: ["read", "write", "deploy"], status: "active", ownerId: "eve" });
    expect(key).not.toHaveProperty("secretHash");
    const listed = await call(keys.GET as Handler, "GET", "api-keys");
    expect(listed.status).toBe(200);
    expect(listed.body.keys.map((k: Json) => k.id)).toContain(key.id);
    expect(listed.text).not.toContain(secret.slice(20));
    const [row] = await (await platformDb()).query<{ secret_hash: string }>("select secret_hash from platform.api_keys where id = $1", [key.id]);
    expect(row!.secret_hash).toBe(createHash("sha256").update(secret).digest("hex"));
    const dump = JSON.stringify(await (await platformDb()).query("select * from platform.api_keys"));
    expect(dump).not.toContain(secret.slice(20));
    expect(auditOf("api_key.create").some((e) => e.result === "ok" && JSON.stringify(e.input).includes(key.id))).toBe(true);
    expect(JSON.stringify(readAudit({ workspaceId: "ws-a" }))).not.toContain(secret.slice(20));
  });

  it("authenticates REST calls and records last_used_at / last_used_ip", async () => {
    const { body } = await create("eve", ["read"]);
    const res = await listOps(body.secret, { headers: { "x-forwarded-for": "203.0.113.9" } });
    expect(res.status).toBe(200);
    signIn("eve");
    const [listed] = (await call(keys.GET as Handler, "GET", "api-keys")).body.keys.filter((k: Json) => k.id === body.key.id);
    expect(listed.lastUsedAt).toEqual(expect.any(String));
    expect(listed.lastUsedIp).toBe("203.0.113.9");
  });

  it("refuses wrong secrets, malformed tokens and the wrong host with 401", async () => {
    const { body } = await create("eve", ["read"]);
    const wrong = `${body.key.id}_${"A".repeat(43)}`;
    expect((await listOps(wrong)).status).toBe(401);
    expect((await listOps(`${body.key.id}`)).status).toBe(401);
    expect((await listOps("zk_garbage")).status).toBe(401);
    const res = await listOps(body.secret, { headers: { host: "evil.test" } });
    expect(res.status).toBe(401);
  });

  it("creating and revoking keys needs MFA step-up (AAL2)", async () => {
    const { body } = await create("eve", ["read"]);
    state.aal = "aal1";
    const refused = await create("eve", ["read"]);
    expect(refused.status).toBe(403);
    signIn("eve");
    expect((await call(revoke.POST as Handler, "POST", `api-keys/${body.key.id}/revoke`, { params: { id: body.key.id } })).status).toBe(403);
    expect((await listOps(body.secret)).status).toBe(200);
  });

  it("a key cannot manage keys", async () => {
    const { body } = await create("ada", ["read", "write", "deploy"]);
    signIn(null);
    expect((await call(keys.POST as Handler, "POST", "api-keys", { bearer: body.secret, body: { name: "x", scopes: ["read"], expiresInDays: 1 } })).status).toBe(403);
    expect((await call(keys.GET as Handler, "GET", "api-keys", { bearer: body.secret })).status).toBe(403);
  });
});

describe("API keys: scopes and the creator's role", () => {
  it("a viewer cannot create a key beyond their role; the refusal is audited", async () => {
    const res = await create("vic", ["read", "deploy"]);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("role_insufficient");
    expect(auditOf("api_key.create").some((e) => e.result === "denied" && e.actor.id === "vic")).toBe(true);
    expect((await create("vic", ["read"])).status).toBe(201);
  });

  it("read keys cannot propose changes; deploy keys can", async () => {
    const read = (await create("eve", ["read"])).body.secret;
    const write = (await create("eve", ["read", "write"])).body.secret;
    const deploy = (await create("eve", ["read", "deploy"])).body.secret;
    signIn(null);
    const denied = await call(propose.POST as Handler, "POST", "capabilities/propose", { bearer: read, body: restart });
    expect(denied.body.decision.outcome).toBe("deny");
    expect(denied.body.decision.reasons.map((r: Json) => r.code)).toContain("integration_scope_missing");
    expect(denied.body.operation.status).toBe("denied");
    const deniedWrite = await call(propose.POST as Handler, "POST", "capabilities/propose", { bearer: write, body: restart });
    expect(deniedWrite.body.decision.reasons.map((r: Json) => r.code)).toContain("integration_scope_missing");
    const allowed = await call(propose.POST as Handler, "POST", "capabilities/propose", { bearer: deploy, body: restart });
    expect([200, 201, 202]).toContain(allowed.status);
    expect(allowed.body.decision.outcome).not.toBe("deny");
    expect(allowed.body.operation.status).not.toBe("denied");
    expect(allowed.body.operation.principal).toMatchObject({ kind: "integration", onBehalfOf: "eve" });
    expect(allowed.text).not.toContain(deploy.slice(20));
  });

  it("downgrading the creator's role shrinks the key; removal kills it", async () => {
    const { body } = await create("eve", ["read", "write", "deploy"]);
    signIn(null);
    const before = await call(propose.POST as Handler, "POST", "capabilities/propose", { bearer: body.secret, body: restart });
    expect(before.body.decision.outcome).not.toBe("deny");
    setRole("eve", "viewer");
    const after = await call(propose.POST as Handler, "POST", "capabilities/propose", { bearer: body.secret, body: restart });
    expect(after.body.decision.outcome).toBe("deny");
    expect((await listOps(body.secret)).status).toBe(200);
    signIn("eve");
    const listed = (await call(keys.GET as Handler, "GET", "api-keys")).body;
    expect(listed.keys.find((k: Json) => k.id === body.key.id).effectiveScopes).toEqual(["read"]);
    expect(listed.allowedScopes).toEqual(["read"]);
    setRole("eve", null);
    expect((await listOps(body.secret)).status).toBe(401);
    expect(auditOf("api_key.use_denied").some((e) => (e.input as Json).reason === "owner is no longer a member")).toBe(true);
  });
});

describe("API keys: revocation and expiry", () => {
  it("revoke → the very next request is 401, and both are audited", async () => {
    const { body } = await create("eve", ["read"]);
    expect((await listOps(body.secret)).status).toBe(200);
    signIn("eve");
    const res = await call(revoke.POST as Handler, "POST", `api-keys/${body.key.id}/revoke`, { params: { id: body.key.id } });
    expect(res.status).toBe(200);
    expect(res.body.key).toMatchObject({ status: "revoked", effectiveScopes: [] });
    expect((await listOps(body.secret)).status).toBe(401);
    expect(auditOf("api_key.revoke")).toHaveLength(1);
    expect(auditOf("api_key.use_denied").some((e) => (e.input as Json).reason === "revoked" && e.result === "denied")).toBe(true);
    // The grant the broker reads is gone too, not only the bearer check.
    expect(await apiKeyGrant({ kind: "integration", id: body.key.id, integrationId: body.key.id, onBehalfOf: "eve", name: "k" }, "ws-a")).toBeNull();
  });

  it("only the owner or a workspace admin can revoke", async () => {
    const { body } = await create("eve", ["read"]);
    signIn("vic");
    expect((await call(revoke.POST as Handler, "POST", `api-keys/${body.key.id}/revoke`, { params: { id: body.key.id } })).status).toBe(404);
    signIn("ada");
    expect((await call(revoke.POST as Handler, "POST", `api-keys/${body.key.id}/revoke`, { params: { id: body.key.id } })).status).toBe(200);
    expect((await listOps(body.secret)).status).toBe(401);
  });

  it("an expired key is refused with 401 and audited", async () => {
    const { body } = await create("eve", ["read"], 1);
    await (await platformDb()).query("update platform.api_keys set created_at = now() - interval '3 days', expires_at = now() - interval '1 second' where id = $1", [body.key.id]);
    expect((await listOps(body.secret)).status).toBe(401);
    expect(auditOf("api_key.use_denied").some((e) => (e.input as Json).reason === "expired")).toBe(true);
    signIn("eve");
    const listed = (await call(keys.GET as Handler, "GET", "api-keys")).body.keys.find((k: Json) => k.id === body.key.id);
    expect(listed.status).toBe("expired");
  });

  it("rate-limits per key with 429", async () => {
    vi.stubEnv("ZENITH_API_KEY_RATE_LIMIT", "3");
    const a = (await create("eve", ["read"])).body.secret;
    const b = (await create("eve", ["read"])).body.secret;
    for (let i = 0; i < 3; i++) expect((await listOps(a)).status).toBe(200);
    expect((await listOps(a)).status).toBe(429);
    expect((await listOps(b)).status).toBe(200);
    expect(auditOf("api_key.use_denied").some((e) => (e.input as Json).reason === "rate limited")).toBe(true);
  });
});

describe("API keys: workspace isolation and the admin inventory", () => {
  it("a key for workspace A cannot touch workspace B", async () => {
    const { body } = await create("eve", ["read", "deploy"]);
    expect((await listOps(body.secret, { headers: { "x-zenith-workspace": "ws-b" } })).status).toBe(404);
    expect((await listOps(body.secret, { query: "?workspace=ws-b" })).status).toBe(404);
    const foreign = { capability: "service.restart", scope: { workspaceId: "ws-b", projectId: "pb", environmentId: "env-b", resourceId: "svc-web" } };
    signIn(null);
    const res = await call(propose.POST as Handler, "POST", "capabilities/propose", { bearer: body.secret, body: foreign });
    expect([403, 404]).toContain(res.status);
    expect(await apiKeyGrant({ kind: "integration", id: body.key.id, integrationId: body.key.id, onBehalfOf: "eve", name: "k" }, "ws-b")).toBeNull();
    // ws-b's admin can neither see nor revoke it.
    signIn("bo");
    const inventory = await call(keys.GET as Handler, "GET", "api-keys", { workspace: "ws-b", query: "?all=1" });
    expect(inventory.status).toBe(200);
    expect(inventory.body.keys.map((k: Json) => k.id)).not.toContain(body.key.id);
    expect((await call(revoke.POST as Handler, "POST", `api-keys/${body.key.id}/revoke`, { workspace: "ws-b", params: { id: body.key.id } })).status).toBe(404);
    expect((await listOps(body.secret)).status).toBe(200);
  });

  it("admins see every member's keys; others get 403", async () => {
    const eve = (await create("eve", ["read"])).body.key;
    const vic = (await create("vic", ["read"])).body.key;
    signIn("eve");
    expect((await call(keys.GET as Handler, "GET", "api-keys", { query: "?all=1" })).status).toBe(403);
    signIn("ada");
    const all = await call(keys.GET as Handler, "GET", "api-keys", { query: "?all=1" });
    expect(all.status).toBe(200);
    const ids = all.body.keys.map((k: Json) => k.id);
    expect(ids).toEqual(expect.arrayContaining([eve.id, vic.id]));
    expect(all.body.keys.find((k: Json) => k.id === vic.id)).toMatchObject({ ownerId: "vic", ownerEmail: "vic@zenith.test" });
    expect(all.text).not.toMatch(/secret_?hash/i);
  });
});
