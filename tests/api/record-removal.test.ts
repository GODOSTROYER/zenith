/** Actual HTTP actions, an admitted admin and offline product/platform stores.
 * Auth is a fixture; no GitHub, cloud or teardown client is configured. */
import { NextRequest } from "next/server";
import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { tempDataDir } from "../_support/data-dir";
import type { Environment } from "@/lib/domain/types";

tempDataDir("zenith-record-retention-", { fast: true });
// Use the local simulator activity and broker. The independent durable resource
// inventory below is still real PGlite, not a mocked query.
process.env.ZENITH_PLATFORM_BROKER_MEMORY = "1";
const auth = vi.hoisted(() => ({ id: "" }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: {
  getClaims: async () => ({ data: { claims: { sub: auth.id, aal: "aal2", exp: Date.now()/1000+600 } } }),
  getUser: async () => ({ data: { user: { id: auth.id, email_confirmed_at: new Date().toISOString(), factors: [{ factor_type: "totp", status: "verified" }] } } }),
} }) }));
vi.mock("@/lib/supabase/env", () => ({ SUPABASE_URL: "http://auth.test", SUPABASE_PUBLIC_KEY: "", isSupabaseConfigured: () => true }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => ({ id: auth.id, name: "Operator", email: "operator@example.test" }) }));
vi.mock("@/lib/server/boot", () => ({ ensureBoot: async () => undefined }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductRequestAccess: async () => undefined }));
vi.mock("@/lib/controlplane/db/repos/workspace-mfa-controls", () => ({ getWorkspaceMfaControls: async () => ({ privilegedActionsRequireAal2: true, requireForAllMutations: false, maxAgeSeconds: null }) }));
const { db, q, resetDb } = await import("@/lib/db/store");
const { POST } = await import("@/app/api/actions/[actionId]/route");
const { recordRemovalReview } = await import("@/lib/server/record-removal");
await import("@/lib/actions/defs/project");
await import("@/lib/actions/defs/env");
const now = "2026-09-01T00:00:00Z";

// Installing the full platform schema into a fresh local database can take
// tens of seconds on small CI runners. Do that in fixture setup, not inside an
// assertion about the responsiveness of an actual request.
beforeAll(async () => {
  const { platformDb } = await import("@/lib/controlplane/db");
  await platformDb();
}, 120_000);

let projectId: string, envId: string;
beforeEach(() => {
  vi.stubEnv("ZENITH_PLATFORM_ORIGIN", "https://zenith.test");
  auth.id = randomUUID(); projectId = randomUUID(); envId = randomUUID();
  const environment: Environment = { id: envId, projectId, name: "dev", class: "sandbox", connectionId: "conn-local", region: "local",
    baseDomain: "dev.example.test", createdAt: now, policies: { approvalRequired: false, allowStatefulDeletion: false } };
  resetDb({
    workspaces: [{ id: "ws-r", name: "Workspace", slug: "records", createdAt: now }],
    members: [{ id: auth.id, workspaceId: "ws-r", name: "Operator", email: "operator@example.test", role: "admin" }],
    projects: [{ id: projectId, workspaceId: "ws-r", name: "Project", slug: "project", origin: { type: "blank" }, workingManifest: { version: 1, services: [], resources: [], routes: [], bindings: [] }, createdAt: now }],
    environments: [environment, { ...environment, id: randomUUID(), name: "second" }],
    connections: [{ id: "conn-local", workspaceId: "ws-r", provider: "sandbox", label: "Sandbox", status: "healthy", region: "local", grantedPermissions: [], createdAt: now }],
  });
});
afterEach(() => vi.unstubAllEnvs());

async function action(actionId: "project.delete" | "env.delete", mode: "plan" | "execute") {
  const request = new NextRequest("https://zenith.test/api/actions/" + actionId, {
    method: "POST", headers: { origin: "https://zenith.test", cookie: "zenith-workspace=ws-r", "content-type": "application/json" },
    body: JSON.stringify({ mode, input: { projectId, environmentId: envId }, scope: { projectId, environmentId: envId } }),
  });
  const response = await POST(request, { params: Promise.resolve({ actionId }) });
  expect(response.status).toEqual(200);
  return response.json();
}

describe("HTTP record removal", () => {
  it("refuses both direct actions without a preview and keeps project history on an AWS installation", async () => {
    vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
    const review = recordRemovalReview(q.project(projectId)!, q.environmentsOf(projectId));
    expect(review.project).toBe(false);
    expect(review.environments[envId]).toBe(false);
    for (const name of ["project.delete", "env.delete"] as const) {
      expect(await action(name, "execute")).toMatchObject({ result: { ok: false, error: expect.stringContaining("does not stop resources or charges") } });
    }
    expect(db().projects.map(p => p.id)).toEqual([projectId]);
    expect(q.environmentsOf(projectId)).toHaveLength(2);
  });

  it("retains recorded provider resources in the local ledger even when the current connection is Sandbox", async () => {
    const originalPlan = await action("project.delete", "plan");
    expect(originalPlan.plan.blocked).toBeUndefined();
    const { platformDb, repos } = await import("@/lib/controlplane/db");
    const ledger = await platformDb();
    const node = { address: "container_service/site", kind: "container_service" as const, provider: "aws" as const,
      region: "ap-south-1", nativeType: "aws:ecs_service", ownership: "managed" as const, spec: { replicas: 1 },
      specDigest: "a".repeat(64), origin: ["fixture"], dependsOn: [], labels: {} };
    await repos.resources.upsertDesired(ledger, { workspaceId: "ws-r", projectId, environmentId: envId, node, status: "active" });
    for (const name of ["project.delete", "env.delete"] as const) {
      expect(await action(name, "plan")).toMatchObject({ plan: { blocked: expect.stringContaining("must reconcile") } });
      expect(await action(name, "execute")).toMatchObject({ result: { ok: false, error: expect.stringContaining("must reconcile") } });
    }
    expect(q.project(projectId)).toBeDefined(); expect(q.environment(envId)).toBeDefined();
  }, 90_000);
});
