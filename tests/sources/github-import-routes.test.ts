/**
 * The GitHub routes end to end inside the process: real request guards, real inspection, real PGlite records and real
 * draft actions. Only the identity provider and GitHub's HTTP answers are synthetic.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlatformDb } from "@/lib/controlplane/types";
import { Manifest } from "@/lib/domain/types";
import { tempDataDir } from "../_support/data-dir";
import { FIXTURE_COMMIT, githubRepository, type FixtureKind } from "./github-fixture-repos";
import { json, keys, USER_TOKEN, INSTALL_TOKEN } from "./fixtures";

tempDataDir("github-import-routes-", { fast: true });
process.env.ZENITH_STORE = "file";
const state = vi.hoisted(() => ({ identity: { id: "admin", name: "Admin", email: "admin@zenith.test" }, db: undefined as PlatformDb | undefined }));
vi.mock("@/lib/server/boot", () => ({ ensureBoot: async () => undefined }));
vi.mock("@/lib/supabase/env", async original => ({ ...await original<typeof import("@/lib/supabase/env")>(), SUPABASE_URL: "http://auth.test", SUPABASE_PUBLIC_KEY: "synthetic-key", isSupabaseConfigured: () => true }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: {
  getClaims: async () => ({ data: { claims: { sub: state.identity.id, aal: "aal2", exp: Date.now() / 1000 + 600, amr: [{ method: "totp", timestamp: Date.now() / 1000 }] } }, error: null }),
  getUser: async () => ({ data: { user: { id: state.identity.id, email_confirmed_at: new Date().toISOString(), factors: [{ factor_type: "totp", status: "verified" }] } }, error: null }),
} }) }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => state.identity }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductRequestAccess: async () => undefined }));
vi.mock("@/lib/hosted/access/identity", () => ({ verifyRequestIdentity: async () => ({ subject: state.identity.id, email: state.identity.email, emailVerified: true }) }));
vi.mock("@/lib/controlplane/db/open", async original => ({ ...await original<typeof import("@/lib/controlplane/db/open")>(), platformDb: async () => state.db! }));

const { db, resetDb } = await import("@/lib/db/store");
const { NextRequest } = await import("next/server");
const { openPlatformDb } = await import("@/lib/controlplane/db");
const { createGithubSourceStore } = await import("@/lib/sources/github/store");
const { captureGithubWebhookFence } = await import("@/lib/sources/github/webhook-store");
const { sourceDeployRefusal, SOURCE_CHECK_UNAVAILABLE } = await import("@/lib/sources/github/deploy-refusal");
const { importDeployBlock } = await import("@/lib/sources/github/import-review");
const { reconcileGithubBindings } = await import("@/lib/sources/github/reconcile");
const { runAction } = await import("@/lib/actions/core");
await import("@/lib/actions/defs");
const routes = {
  binding: await import("@/app/api/platform/v1/github/binding/route"), sync: await import("@/app/api/platform/v1/github/binding/sync/route"),
  branches: await import("@/app/api/platform/v1/github/branches/route"), inspect: await import("@/app/api/platform/v1/github/inspect/route"),
  draft: await import("@/app/api/platform/v1/github/build-draft/route"), source: await import("@/app/api/platform/v1/github/project-source/route"),
  callback: await import("@/app/api/platform/v1/github/callback/route"), discovery: await import("@/app/api/platform/v1/github/discovery/route"),
};
type Handler = (req: InstanceType<typeof NextRequest>, ctx: { params: Promise<Record<string, never>> }) => Promise<Response>;
const call = async (handler: Handler, path: string, options: { body?: object; workspace?: string; cookie?: string } = {}) => {
  const response = await handler(new NextRequest(`https://zenith.test/api/platform/v1/github/${path}`, {
    method: options.body ? "POST" : "GET", ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    headers: { "x-zenith-workspace": options.workspace ?? "team", origin: "https://zenith.test", ...(options.body ? { "content-type": "application/json" } : {}), ...(options.cookie ? { cookie: options.cookie } : {}) },
  }), { params: Promise.resolve({}) });
  const text = await response.text();
  expect(text).not.toContain(INSTALL_TOKEN); expect(text).not.toContain(USER_TOKEN);
  let body: Record<string, never> | undefined; try { body = JSON.parse(text); } catch { /* html */ }
  return { status: response.status, text, body: body as never as Record<string, never>, headers: response.headers };
};
let material: Awaited<ReturnType<typeof keys>>, bindingId: string, github: ReturnType<typeof githubRepository>;
const serve = (kind: FixtureKind, over: Record<string, () => Response> = {}) => {
  github = githubRepository(kind);
  vi.stubGlobal("fetch", vi.fn(async (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const value = String(url);
    for (const [end, answer] of Object.entries(over)) if (value === `https://api.github.com${end}`) return answer();
    if (value.startsWith("https://api.github.com/installation/repositories?")) return json({ total_count: 1, repositories: [{ id: 99 }] });
    return github.impl(url, init);
  }));
};
const project = (id = "shop") => db().projects.find(p => p.id === id)!;
/** The draft write the browser makes after an inspection, through the registered action. */
async function addService(seen: { buildSource: { ref: string; dockerfile: string; contextDir: string; contextDigest: string } }, extra: object = {}) {
  const { ref, dockerfile, contextDir, contextDigest } = seen.buildSource;
  const { result: out } = await runAction("system.addService", { workspaceId: "team", projectId: "shop", actor: { type: "user", id: "admin", name: "Admin" } },
    { projectId: "shop", name: "web", kind: "web", repo: "https://github.com/acme/app", ref, dockerfile, githubImport: { bindingId, branch: "main", root: "apps/web", proof: { contextDir, contextDigest } }, ...extra }, { mode: "execute" });
  return out as { ok: boolean; data?: { serviceId: string; updated?: boolean }; summary: string };
}
const inspectWeb = async (extra = "") => (await call(routes.inspect.GET, `inspect?repository=acme/app&accessKind=installed&ref=main&detail=1&root=apps/web${extra}`)).body as never;

beforeAll(async () => { material = await keys(); }, 60_000);
afterAll(async () => { await material.close(); });
beforeEach(async () => {
  state.identity = { id: "admin", name: "Admin", email: "admin@zenith.test" };
  vi.stubEnv("ZENITH_PLATFORM_ORIGIN", "https://zenith.test"); vi.stubEnv("ZENITH_HOSTED_MODE", "0");
  vi.stubEnv("ZENITH_GITHUB_APP_ID", "42"); vi.stubEnv("ZENITH_GITHUB_APP_PRIVATE_KEY_FILE", material.config.privateKeyFile);
  vi.stubEnv("ZENITH_GITHUB_APP_CLIENT_ID", "Iv1.synthetic"); vi.stubEnv("ZENITH_GITHUB_APP_CLIENT_SECRET_FILE", material.config.clientSecretFile!);
  state.db = await openPlatformDb({ kind: "pglite", migrate: true });
  const at = new Date(0).toISOString(), empty = Manifest.parse({ version: 1 });
  resetDb({
    workspaces: ["team", "rival"].map(id => ({ id, name: id, slug: id, createdAt: at })),
    members: [{ id: "admin", name: "Admin", email: "admin@zenith.test", workspaceId: "team", role: "admin" }, { id: "dev", name: "Dev", email: "dev@zenith.test", workspaceId: "team", role: "editor" },
      { id: "reader", name: "Reader", email: "reader@zenith.test", workspaceId: "team", role: "viewer" }, { id: "rival", name: "Rival", email: "rival@zenith.test", workspaceId: "rival", role: "admin" }],
    projects: [{ id: "shop", workspaceId: "team", name: "Shop", slug: "shop", workingManifest: structuredClone(empty), createdAt: at, origin: { type: "blank" } },
      { id: "other", workspaceId: "rival", name: "Other", slug: "other", workingManifest: structuredClone(empty), createdAt: at, origin: { type: "blank" } }],
  });
  const store = createGithubSourceStore(state.db), fence = await captureGithubWebhookFence(state.db, "42", 7);
  await store.bind({ workspaceId: "team", actorId: "admin", appId: "42", installationId: 7, repositoryId: 99, owner: "acme", repo: "app", expectedVersion: 0, installationGeneration: fence.generation });
  bindingId = (await store.getState("team"))!.bindingId;
  serve("monorepo");
}, 60_000);
afterEach(async () => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); await state.db?.close(); });
const as = (id: string) => { state.identity = { id, name: id, email: `${id}@zenith.test` }; };
type Review = { services: { serviceId: string; status: string; commitSha: string; branch: string; dockerfile: string; contextDir: string; port: number; acknowledgementDigest: string; acknowledged?: { actorId: string }; questions: { id: string; text: string; evidence: unknown[] }[]; access: { state: string; revokedReason?: string }; findings?: { envVars: { name: string }[] } }[] };
const review = async (extra: object = {}) => (await call(routes.draft.GET, "build-draft?projectId=shop", extra)).body as never as Review;

describe("import, review, confirm", () => {
  it("records the exact commit and every open question, and holds deployment until a person accepts them", async () => {
    const seen = await inspectWeb() as { buildSource: never; importFindings: { port: { value: number } } };
    const added = await addService(seen, { port: 8080, healthPath: "/healthz" });
    expect(added.ok).toBe(true);
    const serviceId = added.data!.serviceId;
    expect(project().workingManifest.services[0].source).toMatchObject({ ref: FIXTURE_COMMIT, dockerfile: "apps/web/Dockerfile", contextDir: "apps/web" });

    // Nothing was inspected for this exact source yet, and the review says so instead of looking clean.
    expect((await review()).services[0]).toMatchObject({ status: "missing", questions: [{ id: "not-inspected" }] });
    const kept = await call(routes.draft.POST, "build-draft?step=inspect", { body: { projectId: "shop", serviceId, branch: "main", root: "apps/web" } });
    expect(kept.status).toBe(200);
    const [service] = (await review()).services;
    expect(service).toMatchObject({ status: "inspected", commitSha: FIXTURE_COMMIT, branch: "main", dockerfile: "apps/web/Dockerfile", contextDir: "apps/web", port: 8080, access: { state: "connected" } });
    expect(service.findings!.envVars.map(v => v.name)).toEqual(["DATABASE_URL"]);
    expect(service.questions.map(q => q.id)).toEqual(["env", "data:postgres"]);
    expect(service.questions[0]).toMatchObject({ text: expect.stringContaining("DATABASE_URL"), evidence: [{ path: "apps/web/server.js", line: 4 }] });
    expect(await importDeployBlock(state.db!, project(), [serviceId])).toContain("unsure about in web");
    expect(await importDeployBlock(state.db!, project(), ["another"])).toBeUndefined();

    // A viewer can read but not accept; a developer can; a stale list is refused.
    as("reader");
    expect((await review()).services).toHaveLength(1);
    expect((await call(routes.draft.POST, "build-draft?step=acknowledge", { body: { projectId: "shop", serviceId, digest: service.acknowledgementDigest } })).status).toBe(403);
    as("dev");
    expect((await call(routes.draft.POST, "build-draft?step=inspect", { body: { projectId: "shop", serviceId } })).status).toBe(403);
    expect((await call(routes.draft.POST, "build-draft?step=acknowledge", { body: { projectId: "shop", serviceId, digest: "0".repeat(64) } })).status).toBe(409);
    expect((await call(routes.draft.POST, "build-draft?step=acknowledge", { body: { projectId: "shop", serviceId, digest: service.acknowledgementDigest } })).status).toBe(200);
    expect((await review()).services[0].acknowledged).toMatchObject({ actorId: "dev" });
    expect(await importDeployBlock(state.db!, project(), [serviceId])).toBeUndefined();

    // Another port is another set of facts, so the acceptance no longer counts.
    project().workingManifest.services[0].port = 3000;
    const moved = (await review()).services[0];
    expect(moved.acknowledged).toBeUndefined();
    expect(moved.questions.find(q => q.id === "port")).toMatchObject({ text: expect.stringContaining("points to port 8080"), evidence: expect.arrayContaining([{ path: "apps/web/Dockerfile", line: 4 }]) });
    expect(await importDeployBlock(state.db!, project(), [serviceId])).toBeTruthy();
    expect(db().deployments).toHaveLength(0);
  });

  it("gives deployment one refusal for open points, mixed repositories and an unreadable record", async () => {
    const seen = await inspectWeb() as { buildSource: never };
    const id = (await addService(seen)).data!.serviceId, manifest = project().workingManifest, web = manifest.services[0];
    const refusal = (over: Partial<Parameters<typeof sourceDeployRefusal>[1]> = {}, open = async () => state.db!) => sourceDeployRefusal(open, { project: project(), manifest, items: [{ nodeId: id, op: "create" }], ...over });
    expect(await refusal()).toContain("unsure about in web");
    // Nothing is built from a repository: the record isn't read at all.
    const closed = vi.fn(async () => { throw new Error("offline"); });
    expect(await refusal({ items: [{ nodeId: id, op: "delete" }] }, closed)).toBeUndefined();
    expect(await refusal({ items: [{ nodeId: "db", op: "update" }] }, closed)).toBeUndefined();
    expect(closed).not.toHaveBeenCalled();
    expect(await refusal({}, closed)).toBe(SOURCE_CHECK_UNAVAILABLE);
    const second = { ...web, id: "second", name: "second", source: { ...web.source, repo: "https://github.com/acme/other" } } as typeof web;
    expect(await refusal({ manifest: { ...manifest, services: [web, second] } as typeof manifest })).toContain("builds from 2 repositories");

    const [service] = (await review()).services;
    expect((await call(routes.draft.POST, "build-draft?step=acknowledge", { body: { projectId: "shop", serviceId: id, digest: service.acknowledgementDigest } })).status).toBe(200);
    expect(await refusal()).toBeUndefined();
  });

  it("builds two apps of one monorepo as two services, each with its own folder and refresh", async () => {
    const web = await inspectWeb() as { buildSource: never };
    const api = (await call(routes.inspect.GET, "inspect?repository=acme/app&accessKind=installed&ref=main&detail=1&root=apps/api")).body as never as { buildSource: never };
    const first = (await addService(web)).data!.serviceId;
    const second = (await addService(api, { name: "api", githubImport: { bindingId, branch: "release", root: "apps/api", proof: (({ contextDir, contextDigest }) => ({ contextDir, contextDigest }))(api.buildSource as { contextDir: string; contextDigest: string }) } })).data!.serviceId;
    expect(first).not.toBe(second);
    // The project's one attachment points at the last import; the first service still refreshes from its own folder.
    expect((await call(routes.source.POST, "project-source", { body: { projectId: "shop", expectedVersion: 0, bindingId, ref: "release", root: "apps/api", contextDir: "" } })).status).toBe(200);
    for (const [serviceId, branch, root] of [[first, "main", "apps/web"], [second, "release", "apps/api"]])
      expect((await call(routes.draft.POST, "build-draft?step=inspect", { body: { projectId: "shop", serviceId, branch, root } })).status).toBe(200);
    for (const [serviceId, branch, root] of [[first, "main", "apps/web"], [second, "release", "apps/api"]])
      expect((await call(routes.draft.GET, `build-draft?projectId=shop&serviceId=${serviceId}`)).body).toMatchObject({ kind: "current", trackedRef: branch, appRoot: root });
  });

  it("refuses a findings record when GitHub serves something else for the draft's commit", async () => {
    const added = await addService(await inspectWeb());
    const service = project().workingManifest.services[0];
    if (service.source.type === "git") service.source.contextDigest = "9".repeat(64);
    const out = await call(routes.draft.POST, "build-draft?step=inspect", { body: { projectId: "shop", serviceId: added.data!.serviceId } });
    expect(out.status).toBe(409); expect(out.text).toContain("does not match");
    expect((await review()).services[0].status).toBe("missing");
  });

  it("offers nothing to import without a Dockerfile, reports an empty repository and flags an archived one", async () => {
    serve("no-dockerfile");
    const plain = (await call(routes.inspect.GET, "inspect?repository=acme/app&accessKind=installed&ref=main&detail=1")).body;
    expect(plain).toMatchObject({ dockerfiles: [], selected: { strategy: "buildpack" } }); expect(plain).not.toHaveProperty("buildSource");
    serve("archived");
    expect((await call(routes.branches.GET, `branches?bindingId=${bindingId}&includeDefault=1`)).body).toMatchObject({ archived: true, defaultBranch: "main" });
    serve("empty");
    expect((await call(routes.branches.GET, `branches?bindingId=${bindingId}&includeDefault=1`)).body).toMatchObject({ branches: [] });
  });

  it("refuses to attach a second repository while the draft builds from another one", async () => {
    await addService(await inspectWeb());
    await state.db!.query(`insert into platform.github_source_bindings (workspace_id, app_id, installation_id, repository_id, owner, repo, version, bound_by) values ('team','42',7,100,'acme','blog',1,'admin')`);
    const other = (await createGithubSourceStore(state.db!).getState("team", { repositoryId: 100 }))!.bindingId;
    const out = await call(routes.source.POST, "project-source", { body: { projectId: "shop", expectedVersion: 0, bindingId: other, ref: "main" } });
    expect(out.status).toBe(409); expect(out.text).toContain("one source repository");
  });
});

describe("lost access", () => {
  it("stops deployments from the source once reconciliation finds the repository gone", async () => {
    const serviceId = (await addService(await inspectWeb(), { port: 8080, healthPath: "/healthz" })).data!.serviceId;
    await call(routes.draft.POST, "build-draft?step=inspect", { body: { projectId: "shop", serviceId } });
    const [ready] = (await review()).services;
    await call(routes.draft.POST, "build-draft?step=acknowledge", { body: { projectId: "shop", serviceId, digest: ready.acknowledgementDigest } });
    expect(await importDeployBlock(state.db!, project(), [serviceId])).toBeUndefined();
    serve("monorepo", { "/installation/repositories?per_page=100&page=1": () => json({ total_count: 0, repositories: [] }) });
    expect(await reconcileGithubBindings(state.db!, { olderThanMs: 0 })).toMatchObject({ revoked: 1 });
    expect((await review()).services[0].access).toMatchObject({ state: "revoked", revokedReason: "repositories_removed" });
    expect(await importDeployBlock(state.db!, project(), [serviceId])).toContain("can no longer read acme/app");
    expect((await call(routes.inspect.GET, "inspect?repository=acme/app&accessKind=installed&ref=main")).status).toBe(403);
  });
  it("a manual check that finds the App uninstalled reports and stores the loss", async () => {
    serve("monorepo", { "/app/installations/7": () => json({ message: "Not Found" }, 404) });
    const out = await call(routes.sync.POST, "binding/sync", { body: { bindingId, version: 1 } });
    expect(out.body).toMatchObject({ state: "revoked", revokedReason: "installation_deleted" });
    expect((await call(routes.binding.GET, "binding")).body).toMatchObject({ bindings: [{ state: "revoked", lastCheck: { outcome: "revoked" } }] });
  });
});

describe("another workspace", () => {
  it("can't use this workspace's connection, project or service on any GitHub route", async () => {
    const serviceId = (await addService(await inspectWeb())).data!.serviceId;
    as("rival"); github.requests.length = 0;
    const rival = { workspace: "rival" }, scope = { projectId: "shop", serviceId };
    const denied = [
      await call(routes.branches.GET, `branches?bindingId=${bindingId}`, rival),
      await call(routes.inspect.GET, "inspect?repository=acme/app&accessKind=installed&ref=main&detail=1", rival),
      await call(routes.draft.GET, `build-draft?projectId=shop&serviceId=${serviceId}`, rival),
      await call(routes.draft.GET, "build-draft?projectId=shop", rival),
      await call(routes.draft.POST, "build-draft", { ...rival, body: { ...scope, draftDigest: "0".repeat(64), reviewDigest: "0".repeat(64) } }),
      await call(routes.draft.POST, "build-draft?step=inspect", { ...rival, body: scope }),
      await call(routes.draft.POST, "build-draft?step=acknowledge", { ...rival, body: { ...scope, digest: "0".repeat(64) } }),
      await call(routes.source.GET, "project-source?projectId=shop", rival),
      await call(routes.source.POST, "project-source", { ...rival, body: { projectId: "shop", expectedVersion: 0, bindingId, ref: "main" } }),
      // Their own project can't borrow this workspace's connection either.
      await call(routes.source.POST, "project-source", { ...rival, body: { projectId: "other", expectedVersion: 0, bindingId, ref: "main" } }),
      await call(routes.sync.POST, "binding/sync", { ...rival, body: { bindingId, version: 1 } }),
    ];
    for (const [i, out] of denied.entries()) { expect([403, 404], `request ${i}: ${out.text}`).toContain(out.status); expect(out.text).not.toContain("apps/web"); }
    // Nobody reached GitHub with this workspace's installation, and nothing was stored.
    expect(github.requests).toEqual([]);
    expect((await call(routes.binding.GET, "binding", rival)).body).toMatchObject({ bindings: [] });
    expect(await state.db!.query("select 1 from platform.github_project_sources where workspace_id='rival'")).toEqual([]);
    // Naming the other workspace in the header is refused as well.
    expect([401, 403, 404]).toContain((await call(routes.branches.GET, `branches?bindingId=${bindingId}`, { workspace: "team" })).status);
  });
});

describe("waiting for an organization owner", () => {
  it("keeps the wait after a verified request, shows it, and lets an admin stop waiting", async () => {
    const begun = await call(routes.discovery.POST, "discovery", { body: {} });
    const installState = new URL((begun.body as unknown as { installUrl: string }).installUrl).searchParams.get("state")!, cookie = begun.headers.get("set-cookie")!.split(";")[0];
    const wrong = await call(routes.callback.GET, `callback?setup_action=request&state=${"x".repeat(43)}`, { cookie });
    expect(wrong.status).toBe(403);
    expect((await call(routes.binding.GET, "binding")).body).not.toHaveProperty("pendingApproval");
    const back = await call(routes.callback.GET, `callback?setup_action=request&state=${installState}`, { cookie });
    expect(back.status).toBe(200); expect(back.text).toContain("Waiting for your organization"); expect(back.text).not.toContain("connected</h1>");
    expect((await call(routes.binding.GET, "binding")).body).toMatchObject({ pendingApproval: { requestedAt: expect.any(String) } });
    // The attempt is used up: the same link can't be replayed into an authorization.
    expect((await call(routes.callback.GET, `callback?installation_id=7&setup_action=install&state=${installState}`, { cookie })).status).toBe(403);
    expect((await call(routes.discovery.POST, "discovery", { body: { dismissApproval: true } })).body).toEqual({ dismissed: true });
    expect((await call(routes.binding.GET, "binding")).body).not.toHaveProperty("pendingApproval");
  });
  it("explains the wait without a state, and stores nothing", async () => {
    const out = await call(routes.callback.GET, "callback?setup_action=request");
    expect(out.status).toBe(200); expect(out.text).toContain("No repository is connected yet");
    expect(await state.db!.query("select 1 from platform.github_install_requests")).toEqual([]);
    expect((await call(routes.callback.GET, "callback?setup_action=request&installation_id=7")).status).toBe(400);
  });
});
