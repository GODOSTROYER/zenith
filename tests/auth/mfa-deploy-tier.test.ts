/** D2 deploy step-up by environment tier, through the real action route wrapper with mocked Supabase claims. */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tempDataDir } from "../_support/data-dir";
import type { CloudConnection, Environment } from "@/lib/domain/types";

tempDataDir("zenith-mfa-tier-", { fast: true });
const mocks = vi.hoisted(() => ({ claims: vi.fn(), user: vi.fn(), approve: vi.fn(), signal: vi.fn(), action: vi.fn(), controls: vi.fn(), role: "admin", id: "operator", configured: true }));
vi.mock("@/lib/controlplane/db/open", async (original) => ({ ...await original<typeof import("@/lib/controlplane/db/open")>(), platformDb: async () => ({}) }));
vi.mock("@/lib/controlplane/db/repos/workspace-mfa-controls", () => ({ getWorkspaceMfaControls: mocks.controls, putWorkspaceMfaControls: vi.fn() }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getClaims: mocks.claims, getUser: mocks.user } }) }));
vi.mock("@/lib/supabase/env", () => ({ SUPABASE_URL: "http://auth.test", SUPABASE_PUBLIC_KEY: "", isSupabaseConfigured: () => mocks.configured }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => mocks.configured ? { id: mocks.id, email: `${mocks.id}@example.test`, name: mocks.id } : null }));
vi.mock("@/lib/server/boot", () => ({ ensureBoot: async () => undefined }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductRequestAccess: async () => undefined }));
vi.mock("@/lib/hosted/access/identity", () => ({ verifyRequestIdentity: async () => ({ subject: mocks.id, emailVerified: true }) }));
vi.mock("@/lib/capabilities/platform", () => ({ platformBroker: async () => ({ approve: mocks.approve }) }));
vi.mock("@/lib/bridge/lifecycle", () => ({ deliverPlanApproval: mocks.signal }));
vi.mock("@/lib/actions/core", async (original) => ({ ...await original<typeof import("@/lib/actions/core")>(), runAction: mocks.action }));

const { emptyManifest } = await import("@/lib/domain/types");
const { resetDb } = await import("@/lib/db/store");
const { defineAction } = await import("@/lib/actions/core");
const { z } = await import("zod");
const { POST: actionRoute } = await import("@/app/api/actions/[actionId]/route");

const now = new Date().toISOString();
const conn = (id: string, provider: CloudConnection["provider"]): CloudConnection => ({ id, workspaceId: "ws-a", provider, label: provider, region: "us-east-1", status: "healthy", grantedPermissions: [], createdAt: now });
const env = (id: string, connectionId: string, klass: "staging" | "production", approvalRequired: boolean): Environment => ({ id, projectId: "p-a", name: id, class: klass, connectionId, region: "us-east-1", baseDomain: "a.test", policies: { approvalRequired, allowStatefulDeletion: false }, createdAt: now });
const ctx = { params: Promise.resolve({ id: "op", actionId: "deploy.cancel" }) };
const request = (path: string, body: unknown = {}, method = "POST", headers: Record<string, string> = {}) => new NextRequest(`https://zenith.test${path}`, {
  method, headers: { origin: "https://zenith.test", "content-type": "application/json", cookie: "zenith-workspace=ws-a", ...headers }, ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
});
const answer = (...levels: unknown[]) => ({ data: { claims: { sub: mocks.id, aal: levels.length ? levels[0] : "aal2", exp: Date.now() / 1000 + 600 } }, error: null });

beforeEach(() => {
  vi.clearAllMocks(); mocks.configured = true; mocks.id = "operator"; mocks.role = "admin";
  vi.stubEnv("ZENITH_PLATFORM_ORIGIN", "https://zenith.test");
  mocks.claims.mockResolvedValue(answer());
  mocks.user.mockResolvedValue({ data: { user: { id: "operator", email_confirmed_at: new Date().toISOString(), factors: [{ factor_type: "totp", status: "verified" }] } }, error: null });
  mocks.approve.mockResolvedValue({ operation: { id: "op", workspaceId: "ws-a", status: "approved" } });
  mocks.signal.mockResolvedValue(null);
  mocks.action.mockResolvedValue({ result: { ok: true } });
  mocks.controls.mockImplementation((_sql, workspaceId) => ({ workspaceId, privilegedActionsRequireAal2: true, requireForAllMutations: false, maxAgeSeconds: null, version: 0, isDefault: true }));
  resetDb({ workspaces: [{ id: "ws-a", name: "A", slug: "a", createdAt: new Date().toISOString(), ownerId: "operator" }], members: [{ id: "operator", workspaceId: "ws-a", role: "admin", name: "Operator", email: "operator@example.test" }],
    projects: [{ id: "p-a", workspaceId: "ws-a", name: "A", slug: "a", workingManifest: emptyManifest(), createdAt: new Date().toISOString(), origin: { type: "blank" } } as never,
      { id: "p-b", workspaceId: "ws-b", name: "B", slug: "b", workingManifest: emptyManifest(), createdAt: new Date().toISOString(), origin: { type: "blank" } } as never],
    connections: [conn("c-sandbox", "sandbox"), conn("c-ls", "localstack"), conn("c-aws", "aws"), { ...conn("c-other", "sandbox"), workspaceId: "ws-b" }],
    environments: [env("e-sandbox-prod", "c-sandbox", "production", true), env("e-ls", "c-ls", "staging", false), env("e-aws-staging", "c-aws", "staging", false),
      env("e-aws-prod", "c-aws", "production", false), env("e-aws-approval", "c-aws", "staging", true), { ...env("e-foreign", "c-other", "staging", false), projectId: "p-b" }],
    // Integration: the D2 policy (step-up-policy.ts) resolves deploy.cancel's target from the STORED deployment,
    // never from the request scope, so each environment gets a real deployment record to cancel.
    deployments: ["e-sandbox-prod", "e-ls", "e-aws-staging", "e-aws-prod", "e-aws-approval"].map((environmentId) => ({ id: `dep-${environmentId}`, projectId: "p-a", environmentId, revisionId: "r1", status: "running", steps: [], outputs: [], changeSummary: "", estCostDeltaUsd: 0, actor: { type: "user", id: "operator", name: "Operator" }, createdAt: now })) as never });
  defineAction({ id: "deploy.cancel", category: "deploy", requiredRole: "editor", risk: "medium", mutates: true, title: "Cancel", input: z.object({}), plan: () => ({ summary: "", details: [], warnings: [], risk: "medium", costDeltaUsd: 0, requiresApproval: false }), execute: async () => ({ ok: true, summary: "cancelled" }) });
});

afterEach(() => { vi.unstubAllEnvs(); });

/**
 * D2: step-up is required only for production-tier deploys (production class
 * or approval-required environments on a real cloud). Sandbox and LocalStack
 * deploys, and non-production real-cloud deploys, need none.
 */
const deploy = (environmentId: string, extra: Record<string, unknown> = {}) =>
  actionRoute(request("/api/actions/deploy.cancel", { mode: "execute", input: { deploymentId: `dep-${environmentId}` }, scope: { projectId: "p-a", environmentId }, ...extra }), ctx);

describe("deploy step-up by environment tier (D2)", () => {
  beforeEach(() => { mocks.claims.mockResolvedValue(answer("aal1")); });

  it.each(["e-sandbox-prod", "e-ls", "e-aws-staging"])("%s deploys without step-up", async (id) => {
    expect((await deploy(id)).status).toBe(200);
    expect(mocks.action).toHaveBeenCalledOnce();
  });

  it.each(["e-aws-prod", "e-aws-approval"])("%s still requires step-up", async (id) => {
    expect((await deploy(id)).status).toBe(403);
    expect(mocks.action).not.toHaveBeenCalled();
  });

  it("keeps step-up when the scope is missing, unknown or in another workspace", async () => {
    for (const id of [undefined, "e-missing", "e-foreign"]) {
      const res = await actionRoute(request("/api/actions/deploy.cancel", { mode: "execute", input: {}, ...(id ? { scope: { environmentId: id } } : {}) }), ctx);
      expect(res.status).toBe(403);
    }
    expect(mocks.action).not.toHaveBeenCalled();
  });

  it("refuses an input environment that disagrees with the exempt scope", async () => {
    expect((await deploy("e-ls", { input: { environmentId: "e-aws-prod" } })).status).toBe(403);
  });

  it("decides from the stored deployment's environment, not the scope the body claims", async () => {
    // A production deployment cancelled under a LocalStack scope still steps up.
    const res = await actionRoute(request("/api/actions/deploy.cancel", { mode: "execute", input: { deploymentId: "dep-e-aws-prod" }, scope: { projectId: "p-a", environmentId: "e-ls" } }), ctx);
    expect(res.status).toBe(403);
    expect(mocks.action).not.toHaveBeenCalled();
  });

  it("still requires step-up when the workspace demands it for every mutation", async () => {
    mocks.controls.mockImplementation((_sql, workspaceId) => ({ workspaceId, privilegedActionsRequireAal2: true, requireForAllMutations: true, maxAgeSeconds: null, version: 0, isDefault: false }));
    expect((await deploy("e-ls")).status).toBe(403);
  });

  it("with no identity provider (demo), a sandbox deploy is not refused for MFA", async () => {
    mocks.configured = false;
    const res = await deploy("e-ls");
    expect(res.status).not.toBe(503);
  });
});

describe("environmentTier", () => {
  it("classifies by connection, class and approval policy", async () => {
    const { environmentTier, deployNeedsStepUp } = await import("@/lib/domain/environment-tier");
    const policies = (approvalRequired: boolean) => ({ approvalRequired, allowStatefulDeletion: false });
    expect(environmentTier({ class: "production", policies: policies(true) }, "sandbox")).toBe("simulated");
    expect(environmentTier({ class: "staging", policies: policies(false) }, "localstack")).toBe("simulated");
    expect(environmentTier({ class: "staging", policies: policies(false) }, undefined)).toBe("unverified");
    expect(environmentTier({ class: "production", policies: policies(false) }, "aws")).toBe("production");
    expect(environmentTier({ class: "staging", policies: policies(true) }, "gcp")).toBe("production");
    expect(environmentTier({ class: "staging", policies: policies(false) }, "aws")).toBe("standard");
    expect(deployNeedsStepUp("production")).toBe(true);
    expect(deployNeedsStepUp("standard")).toBe(false);
    expect(deployNeedsStepUp("simulated")).toBe(false);
    // Integration (one tier concept with step-up-policy.ts): an unprovable connection fails safe.
    expect(deployNeedsStepUp("unverified")).toBe(true);
    expect(environmentTier({ class: "production", policies: policies(false) }, undefined)).toBe("production");
    expect(environmentTier({ class: "staging", policies: { allowStatefulDeletion: false } as never }, "aws")).toBe("production");
  });

  it("step-up-policy.ts decides through environmentTier (one tier concept)", async () => {
    const { readFileSync } = await import("node:fs");
    const policy = readFileSync("src/lib/auth/step-up-policy.ts", "utf8");
    expect(policy).toContain("environmentTier(env, provider)");
    expect(policy).not.toMatch(/const SIMULATED_PROVIDERS|const NON_PRODUCTION_CLASSES/);
    expect(readFileSync("src/lib/auth/mfa-routes.ts", "utf8")).not.toContain("deployStepUpExempt");
  });
});
