/** Product request guards and draft persistence are real; GitHub inspection and identity are synthetic. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlatformDb } from "@/lib/controlplane/types";
import type { SourceInspection } from "@/lib/sources/github/inspect";
import { Manifest } from "@/lib/domain/types";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("github-build-draft-route-", { fast: true });
process.env.ZENITH_STORE = "file";
const state = vi.hoisted(() => ({
  identity: { id: "admin", name: "Admin", email: "admin@zenith.test" },
  db: undefined as PlatformDb | undefined, inspect: vi.fn<() => Promise<SourceInspection>>(),
}));
vi.mock("@/lib/server/boot", () => ({ ensureBoot: async () => undefined }));
vi.mock("@/lib/supabase/env", async original => ({ ...await original<typeof import("@/lib/supabase/env")>(),
  SUPABASE_URL: "http://auth.test", SUPABASE_PUBLIC_KEY: "synthetic-key", isSupabaseConfigured: () => true }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: {
  getClaims: async () => ({ data: { claims: { sub: state.identity.id, aal: "aal2", exp: Date.now() / 1000 + 600,
    amr: [{ method: "totp", timestamp: Date.now() / 1000 }] } }, error: null }),
  getUser: async () => ({ data: { user: { id: state.identity.id, email_confirmed_at: new Date().toISOString(),
    factors: [{ factor_type: "totp", status: "verified" }] } }, error: null }),
} }) }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => state.identity }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductRequestAccess: async () => undefined }));
vi.mock("@/lib/hosted/access/identity", () => ({ verifyRequestIdentity: async () => ({
  subject: state.identity.id, email: state.identity.email, emailVerified: true,
}) }));
vi.mock("@/lib/controlplane/db/open", async original => ({ ...await original<typeof import("@/lib/controlplane/db/open")>(), platformDb: async () => state.db! }));
vi.mock("@/lib/sources/github/inspect", async original => ({ ...await original<typeof import("@/lib/sources/github/inspect")>(),
  createGithubSourceInspector: () => state.inspect }));

const { db, resetDb } = await import("@/lib/db/store");
const { NextRequest } = await import("next/server");
const { openPlatformDb } = await import("@/lib/controlplane/db");
const { createGithubSourceStore } = await import("@/lib/sources/github/store");
const { changeProjectRepository } = await import("@/lib/sources/github/project-source");
const { captureGithubWebhookFence } = await import("@/lib/sources/github/webhook-store");
const { GET, POST } = await import("@/app/api/platform/v1/github/build-draft/route");

const workspaceId = "team", projectId = "portfolio", serviceId = "web";
const oldRef = "1".repeat(40), newRef = "2".repeat(40), proof = "d".repeat(64);
const root = "https://zenith.test/api/platform/v1/github/build-draft";
const routeContext = { params: Promise.resolve({}) };
const get = () => GET(new NextRequest(`${root}?projectId=${projectId}&serviceId=${serviceId}`, { headers: { "x-zenith-workspace": workspaceId } }), routeContext);
const post = (body: object) => POST(new NextRequest(root, {
  method: "POST", headers: { "x-zenith-workspace": workspaceId, origin: "https://zenith.test", "content-type": "application/json" },
  body: JSON.stringify({ projectId, serviceId, ...body }),
}), routeContext);
const source = () => db().projects[0].workingManifest.services[0].source;
const fixtureManifest = Manifest.parse({ version: 1, services: [
  { id: serviceId, name: "portfolio", kind: "web", port: 8080, source: { type: "git", repo: "https://github.com/acme/site", ref: oldRef, dockerfile: "Dockerfile" } },
] });

beforeAll(async () => { state.db = await openPlatformDb({ kind: "pglite" }); });
afterAll(async () => { await state.db?.close(); });
afterEach(() => { vi.unstubAllEnvs(); });
beforeEach(async () => {
  vi.stubEnv("ZENITH_PLATFORM_ORIGIN", "https://zenith.test");
  vi.stubEnv("ZENITH_HOSTED_MODE", "0");
  resetDb({
    workspaces: [{ id: workspaceId, name: "Team", slug: workspaceId, createdAt: new Date(0).toISOString() }],
    members: [{ ...state.identity, workspaceId, role: "admin" }],
    projects: [{ id: projectId, workspaceId, name: "Portfolio", slug: projectId, workingManifest: structuredClone(fixtureManifest),
      createdAt: new Date(0).toISOString(), origin: { type: "blank" } }],
  });
  const sql = state.db!;
  const store = createGithubSourceStore(sql);
  let binding = await store.getState(workspaceId, { owner: "acme", repo: "site" });
  if (!binding) {
    const fence = await captureGithubWebhookFence(sql, "42", 7);
    await store.bind({ workspaceId, actorId: state.identity.id, appId: "42", installationId: 7, repositoryId: 99,
      owner: "acme", repo: "site", expectedVersion: 0, installationGeneration: fence.generation });
    binding = (await store.getState(workspaceId, { owner: "acme", repo: "site" }))!;
    await changeProjectRepository(sql, workspaceId, state.identity.id, { projectId, bindingId: binding.bindingId, expectedVersion: 0, ref: "production" }, async () => {});
  }
  const selected = { root: "", strategy: "dockerfile", dockerfile: "Dockerfile", needsDockerfile: false, confidence: "high", note: "" } as const;
  state.inspect.mockReset().mockResolvedValue({
    owner: "acme", repo: "site", repositoryId: 99, commitSha: newRef, viaBinding: true, bindingId: binding.bindingId,
    bindingVersion: binding.binding.version, candidates: [selected], selected, monorepo: false, truncated: false, unknowns: [], execution: "static_only",
    buildSource: { repo: "acme/site", ref: newRef, dockerfile: "Dockerfile", contextDir: "", contextDigest: proof }, plan: {root:"",apps:[],multiApp:false,needsAppChoice:false,services:[{root:"",name:"web",kind:"web",confidence:"high",port:8080}],datastores:[],envVars:[],builds:[],migrations:[],risks:[],unknowns:[]},
  });
});

describe("GitHub build draft route", () => {
  it("only persists a source edit after the verified browser confirms the exact review", async () => {
    const checked = await get();
    expect(checked.status).toBe(200);
    const review = await checked.json();
    expect(review.kind).toBe("review");
    expect(source()).toMatchObject({ ref: oldRef });
    const out = await post({ draftDigest: review.draftDigest, reviewDigest: review.reviewDigest });
    expect(out.status).toBe(200);
    expect(await out.json()).toMatchObject({ status: "staged" });
    expect(source()).toMatchObject({ ref: newRef, contextDigest: proof });
    expect(db().deployments).toHaveLength(0);
  });

  it("re-attests the unchanged exact SHA only on explicit review; never lets the prior grant stand for a newer one",async()=>{
    const {readReviewedGithubSource}=await import("@/lib/sources/github/release-source-witness");
    const sql=state.db!;let preview=await(await get()).json();expect(preview.kind).toBe("review");
    expect((await post({draftDigest:preview.draftDigest,reviewDigest:preview.reviewDigest})).status).toBe(200);
    const staged=source();if(staged.type!=="git")throw Error("expected Git");const req={workspaceId,projectId,serviceId,source:staged};
    const first=await readReviewedGithubSource(sql,req);if(!first.ok)throw Error("missing witness");
    await sql.query("update platform.github_source_bindings set version=version+1 where workspace_id=$1 and repository_id=99",[workspaceId]);
    const observation=await state.inspect();state.inspect.mockResolvedValue({...observation,bindingVersion:first.witness.bindingVersion+1});
    expect((await readReviewedGithubSource(sql,req)).ok).toBe(false);
    preview=await(await get()).json();expect(preview.kind).toBe("review");expect((await readReviewedGithubSource(sql,req)).ok).toBe(false);
    expect((await post({draftDigest:preview.draftDigest,reviewDigest:preview.reviewDigest})).status).toBe(200);
    const refreshed=await readReviewedGithubSource(sql,req);expect(refreshed.ok&&refreshed.digest!==first.digest).toBe(true);
    expect((await readReviewedGithubSource(sql,req,{expectedDigest:first.digest})).ok).toBe(false);
    expect((await(await get()).json()).kind).toBe("current");expect(db().deployments).toHaveLength(0);
  });
  it("returns the admin requirement before reading GitHub, and rejects removal of the admin role during the check", async () => {
    db().members[0].role = "editor";
    expect((await get()).status).toBe(403);
    expect(state.inspect).not.toHaveBeenCalled();
    db().members[0].role = "admin";
    const review = await (await get()).json();
    const fixture = await state.inspect();
    state.inspect.mockImplementationOnce(async () => { db().members[0].role = "editor"; return fixture; });
    expect((await post({ draftDigest: review.draftDigest, reviewDigest: review.reviewDigest })).status).toBe(403);
    expect(source()).toMatchObject({ ref: oldRef });
    expect(db().deployments).toHaveLength(0);
  });
});
