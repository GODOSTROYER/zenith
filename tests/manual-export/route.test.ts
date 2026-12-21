/**
 * GET /api/environments/:id/workspace through the real request layer (real
 * workspace resolution and scoping; only the session cookie lookup, boot and
 * waitlist admission are stubbed, as in tests/adversarial/cross-tenant.test.ts).
 */
import { NextRequest } from "next/server";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth/session";
import type { Project } from "@/lib/domain/types";
import { buildRuntime, setOpsRuntimeForTests } from "@/lib/ops/runtime";
import { opsLimitsFromEnv } from "@/lib/ops/config";
import { tempDataDir } from "../_support/data-dir";
import { phantomId, twoTenantFixture } from "../_support/security";

tempDataDir("zenith-manual-route-", { fast: true });
process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";

const session = vi.hoisted(() => ({ user: null as SessionUser | null }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => session.user }));
vi.mock("@/lib/server/boot", () => ({ ensureBoot: async () => undefined }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductRequestAccess: async () => undefined }));

const fx = twoTenantFixture();
const { alpha, bravo } = fx;
const { resetDb } = await import("@/lib/db/store");

/** Alpha's project with image sources, so the AWS compile has nothing to refuse. */
const imageManifest = {
  version: 1,
  services: [{ id: "svc-web", name: "web", kind: "web", source: { type: "image", image: "ghcr.io/acme/web:1.0.0" }, size: "small", replicas: 1, port: 3000, healthPath: "/healthz", env: [], ownership: "managed" }],
  resources: [{ id: "res-db", name: "db", kind: "postgres", config: {}, size: "small", ownership: "managed" }],
  routes: [],
  bindings: [{ id: "b1", from: "svc-web", to: "res-db", capability: "sql" }],
};

type Handler = (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
let GET: Handler;

beforeAll(async () => {
  GET = (await import("@/app/api/environments/[id]/workspace/route")).GET as unknown as Handler;
  await (await import("@/lib/auth/mfa-policy")).workspaceMfaControl(bravo.workspaceId);
}, 60_000);

beforeEach(() => {
  const data = structuredClone(fx.data);
  data.projects = (data.projects ?? []).map((p: Project) => (p.id === alpha.projectId ? { ...p, workingManifest: imageManifest as unknown as Project["workingManifest"] } : p));
  resetDb(data);
  setOpsRuntimeForTests(buildRuntime(opsLimitsFromEnv({ ZENITH_OPS_API_RATE_PER_SEC: "1000", ZENITH_OPS_API_BURST: "1000" })));
});
afterAll(() => setOpsRuntimeForTests(undefined));

async function get(id: string): Promise<Response> {
  return GET(new NextRequest(`http://localhost/api/environments/${id}/workspace`, { headers: { origin: "http://localhost" } }), { params: Promise.resolve({ id }) });
}

describe("GET /api/environments/:id/workspace", () => {
  it("the owner downloads a tar.gz attachment of the working copy (staging was never deployed)", async () => {
    session.user = { id: alpha.memberId, email: "alpha@zenith.test", name: "Alice" };
    const res = await get(alpha.stagingEnvId);
    expect(res.status, await res.clone().text().catch(() => "")).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/gzip");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="zenith-atlas-staging.tar.gz"');
    const tar = gunzipSync(Buffer.from(await res.arrayBuffer())).toString("latin1");
    expect(tar).toContain("zenith-atlas-staging/README.md");
    expect(tar).toContain("zenith-atlas-staging/main.tf.json");
    expect(tar).toContain("**working copy**");
    expect(tar).toContain('"aws_db_instance"');
  });

  it("refuses with the reason and a fix when Zenith itself would refuse to apply (blueprint sources)", async () => {
    session.user = { id: alpha.memberId, email: "alpha@zenith.test", name: "Alice" };
    const data = structuredClone(fx.data);
    const blueprint = { ...imageManifest, services: imageManifest.services.map((svc) => ({ ...svc, source: { type: "blueprint", blueprint: "web" } })) };
    data.projects = (data.projects ?? []).map((p: Project) => (p.id === alpha.projectId ? { ...p, workingManifest: blueprint as unknown as Project["workingManifest"] } : p));
    resetDb(data);
    const res = await get(alpha.stagingEnvId);
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { message: string; fix?: string } };
    expect(body.error.message).toMatch(/blueprint/);
    expect(body.error.fix).toBeTruthy();
  });

  it("another workspace's environment is a 404, indistinguishable from one that does not exist, and leaks nothing", async () => {
    session.user = { id: bravo.memberId, email: "bravo@zenith.test", name: "Bob" };
    const foreign = await get(alpha.stagingEnvId);
    const ghost = await get(phantomId("env"));
    expect(foreign.status).toBe(404);
    expect(ghost.status).toBe(404);
    const text = await foreign.text();
    expect(text).not.toContain(alpha.workspaceId);
    for (const canary of alpha.canaries.all) expect(text).not.toContain(canary);
    // Bravo's own environment still works through the same route.
    expect((await get(bravo.stagingEnvId)).status).not.toBe(404);
  });

  it("an unauthenticated caller gets nothing", async () => {
    session.user = null;
    const res = await get(alpha.stagingEnvId);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.headers.get("content-type")).not.toBe("application/gzip");
  });
});
