/**
 * D2 through the real request wrapper and the real action definitions: a
 * sandbox / LocalStack / demo deploy needs no authenticator; a production-tier
 * or approval-required target, an unresolvable target, and every trust or
 * security change still answer 403 mfa_required without AAL2.
 * (Generic /api routes expose message + fix, not the platform code, so the
 * assertions match the MFA_REQUIRED sentence that requireStepUp raises.) Supabase claims
 * are mocked; the handler (runAction) is a spy so nothing is deployed.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-step-up-policy-", { fast: true });
const mocks = vi.hoisted(() => ({ claims: vi.fn(), user: vi.fn(), action: vi.fn(), controls: vi.fn(), configured: true, demo: false }));
vi.mock("@/lib/controlplane/db/open", async (original) => ({ ...await original<typeof import("@/lib/controlplane/db/open")>(), platformDb: async () => ({}) }));
vi.mock("@/lib/controlplane/db/repos/workspace-mfa-controls", () => ({ getWorkspaceMfaControls: mocks.controls, putWorkspaceMfaControls: vi.fn() }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: { getClaims: mocks.claims, getUser: mocks.user } }) }));
vi.mock("@/lib/supabase/env", () => ({ SUPABASE_URL: "http://auth.test", SUPABASE_PUBLIC_KEY: "", isSupabaseConfigured: () => mocks.configured, isDemoMode: () => mocks.demo }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => mocks.configured ? { id: "operator", email: "operator@example.test", name: "operator" } : null }));
vi.mock("@/lib/server/boot", () => ({ ensureBoot: async () => undefined }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductRequestAccess: async () => undefined }));
vi.mock("@/lib/actions/core", async (original) => ({ ...await original<typeof import("@/lib/actions/core")>(), runAction: mocks.action }));

await import("@/lib/actions/defs");
const { route } = await import("@/lib/server/request");
const { resetDb, db } = await import("@/lib/db/store");
const { actionRegistry } = await import("@/lib/actions/core");
const { stepUpRequirement } = await import("@/lib/auth/step-up-policy");
const { MFA_REQUIRED } = await import("@/lib/auth/mfa");
const { POST: actionRoute } = await import("@/app/api/actions/[actionId]/route");
const changed = vi.fn(async () => ({ changed: true }));
const mutation = route(changed);
const ctx = { params: Promise.resolve({ actionId: "deploy.apply" }) };
const request = (path: string, body: unknown = {}, method = "POST") => new NextRequest(`https://zenith.test${path}`, {
  method, headers: { origin: "https://zenith.test", "content-type": "application/json", cookie: "zenith-workspace=ws-a" }, body: JSON.stringify(body),
});
const aal = (level: string) => ({ data: { claims: { sub: "operator", aal: level, exp: Date.now() / 1000 + 600 } }, error: null });
const execute = (actionId: string, input: unknown, scope: unknown = {}) =>
  actionRoute(request(`/api/actions/${actionId}`, { mode: "execute", input, scope }), { params: Promise.resolve({ actionId }) });

const at = new Date().toISOString();
const env = (id: string, cls: string, connectionId: string, approvalRequired = false, projectId = "p-a") =>
  ({ id, projectId, name: id, class: cls, connectionId, region: "us-east-1", policies: { approvalRequired, allowStatefulDeletion: false }, baseDomain: `${id}.zenith.test`, createdAt: at });
const conn = (id: string, provider: string, workspaceId = "ws-a") => ({ id, workspaceId, provider, label: provider, region: "us-east-1", status: "healthy", grantedPermissions: [], createdAt: at });

beforeEach(() => {
  vi.clearAllMocks(); mocks.configured = true; mocks.demo = false;
  vi.stubEnv("ZENITH_PLATFORM_ORIGIN", "https://zenith.test");
  // Every case runs WITHOUT an authenticator step-up: the session is AAL1.
  mocks.claims.mockResolvedValue(aal("aal1"));
  mocks.user.mockResolvedValue({ data: { user: { id: "operator", email_confirmed_at: at, factors: [{ factor_type: "totp", status: "verified" }] } }, error: null });
  mocks.action.mockResolvedValue({ result: { ok: true } });
  mocks.controls.mockImplementation((_sql, workspaceId) => ({ workspaceId, privilegedActionsRequireAal2: true, requireForAllMutations: false, maxAgeSeconds: null, version: 0, isDefault: true }));
  resetDb({
    workspaces: [{ id: "ws-a", name: "A", slug: "a", createdAt: at, ownerId: "operator" }, { id: "ws-b", name: "B", slug: "b", createdAt: at }],
    members: [{ id: "operator", workspaceId: "ws-a", role: "admin", name: "Operator", email: "operator@example.test" }],
    connections: [conn("c-sandbox", "sandbox"), conn("c-localstack", "localstack"), conn("c-aws", "aws"), conn("c-foreign-sandbox", "sandbox", "ws-b")],
    projects: [
      { id: "p-a", workspaceId: "ws-a", name: "Atlas", slug: "atlas", workingManifest: { version: 1, services: [], resources: [], routes: [], bindings: [] }, createdAt: at, origin: { type: "blank" } },
      { id: "p-one", workspaceId: "ws-a", name: "Solo", slug: "solo", workingManifest: { version: 1, services: [], resources: [], routes: [], bindings: [] }, createdAt: at, origin: { type: "blank" } },
      { id: "p-b", workspaceId: "ws-b", name: "Other", slug: "other", workingManifest: { version: 1, services: [], resources: [], routes: [], bindings: [] }, createdAt: at, origin: { type: "blank" } },
    ],
    environments: [
      env("e-sandbox", "sandbox", "c-sandbox"),
      // A simulator stays a simulator even when someone named its class "production".
      env("e-sim-prod", "production", "c-sandbox", true),
      env("e-localstack", "staging", "c-localstack"),
      env("e-prod", "production", "c-aws"),
      env("e-approval", "staging", "c-aws", true),
      env("e-staging", "staging", "c-aws"),
      env("e-dangling", "staging", "c-missing"),
      env("e-foreign-conn", "staging", "c-foreign-sandbox"),
      env("e-only", "sandbox", "c-sandbox", false, "p-one"),
      env("e-other-ws", "sandbox", "c-sandbox", false, "p-b"),
    ],
    deployments: [
      { id: "d-sandbox", projectId: "p-a", environmentId: "e-sandbox", revisionId: "r", status: "running", steps: [], outputs: [], changeSummary: "", estCostDeltaUsd: 0, actor: { type: "user", id: "operator", name: "Operator" }, createdAt: at },
      { id: "d-prod", projectId: "p-a", environmentId: "e-prod", revisionId: "r", status: "running", steps: [], outputs: [], changeSummary: "", estCostDeltaUsd: 0, actor: { type: "user", id: "operator", name: "Operator" }, createdAt: at },
    ],
  } as never);
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("D2: deploys step up only for production-tier or approval-required targets", () => {
  it.each([
    ["sandbox", { environmentId: "e-sandbox" }, {}],
    ["LocalStack", { environmentId: "e-localstack" }, {}],
    ["a simulator whose class says production", { environmentId: "e-sim-prod" }, {}],
    ["the scope's environment", {}, { environmentId: "e-sandbox" }],
    ["the project's only environment", {}, { projectId: "p-one" }],
  ])("deploy.apply to %s executes at AAL1", async (_label, input, scope) => {
    const res = await execute("deploy.apply", input, scope);
    expect(res.status).toBe(200); expect(mocks.action).toHaveBeenCalledOnce();
  });

  it.each([
    ["a production-tier environment", "e-prod"],
    ["an approval-required environment", "e-approval"],
    ["an unknown environment id", "e-nope"],
    ["another workspace's sandbox", "e-other-ws"],
    ["an environment whose connection is missing", "e-dangling"],
    ["an environment whose connection belongs to another workspace", "e-foreign-conn"],
  ])("deploy.apply to %s answers 403 mfa_required", async (_label, environmentId) => {
    const res = await execute("deploy.apply", { environmentId });
    expect(res.status).toBe(403); expect((await res.json()).error.message).toBe(MFA_REQUIRED);
    expect(mocks.action).not.toHaveBeenCalled();
  });

  it("refuses when the target is ambiguous or malformed rather than guessing", async () => {
    // p-a has many environments: the handler would refuse, so the guard does not relax.
    expect((await execute("deploy.apply", {}, { projectId: "p-a" })).status).toBe(403);
    expect((await execute("deploy.apply", { environmentId: 7 }, { environmentId: "e-sandbox" })).status).toBe(403);
    expect((await execute("deploy.apply", "e-sandbox")).status).toBe(403);
    expect(mocks.action).not.toHaveBeenCalled();
  });

  it("decides from the stored environment, never from client claims in the body", async () => {
    const res = await execute("deploy.apply", { environmentId: "e-prod", class: "sandbox", provider: "sandbox" }, { environmentId: "e-sandbox" });
    expect(res.status).toBe(403); expect(mocks.action).not.toHaveBeenCalled();
  });

  it("non-production real-cloud targets do not step up (D2 names prod and approval only)", async () => {
    expect((await execute("deploy.apply", { environmentId: "e-staging" })).status).toBe(200);
  });

  it("applies the same rule to rollback, promote, restart and cancel", async () => {
    expect((await execute("deploy.rollback", { environmentId: "e-sandbox", toRevisionId: "r" })).status).toBe(200);
    expect((await execute("deploy.promote", { environmentId: "e-localstack", sourceEnvironmentId: "e-sandbox", revisionId: "r" })).status).toBe(200);
    expect((await execute("ops.restartService", { environmentId: "e-sandbox", serviceId: "api" })).status).toBe(200);
    expect((await execute("deploy.cancel", { deploymentId: "d-sandbox" })).status).toBe(200);
    expect(mocks.action).toHaveBeenCalledTimes(4); mocks.action.mockClear();
    expect((await execute("deploy.rollback", { environmentId: "e-prod", toRevisionId: "r" })).status).toBe(403);
    expect((await execute("deploy.promote", { environmentId: "e-prod", sourceEnvironmentId: "e-sandbox", revisionId: "r" })).status).toBe(403);
    expect((await execute("ops.restartService", { environmentId: "e-approval", serviceId: "api" })).status).toBe(403);
    expect((await execute("deploy.cancel", { deploymentId: "d-prod" })).status).toBe(403);
    expect((await execute("deploy.cancel", { deploymentId: "d-nope" })).status).toBe(403);
    expect(mocks.action).not.toHaveBeenCalled();
  });

  it("a production deploy completes once the session is AAL2", async () => {
    mocks.claims.mockResolvedValue(aal("aal2"));
    expect((await execute("deploy.apply", { environmentId: "e-prod" })).status).toBe(200);
  });

  it("the workspace 'every mutation' control still covers sandbox deploys", async () => {
    mocks.controls.mockImplementation((_sql, workspaceId) => ({ workspaceId, privilegedActionsRequireAal2: true, requireForAllMutations: true, maxAgeSeconds: null }));
    expect((await execute("deploy.apply", { environmentId: "e-sandbox" })).status).toBe(403);
  });
});

describe("D2: trust and security changes always step up", () => {
  it.each([
    ["deploy.approve", { deploymentId: "d-sandbox" }],
    ["system.rotateSecret", { projectId: "p-a", secretRef: "s", key: "k" }],
    ["connection.create", { provider: "sandbox", label: "x", region: "us-east-1" }],
    ["connection.check", { connectionId: "c-sandbox" }],
    ["env.updatePolicies", { environmentId: "e-sandbox", approvalRequired: false }],
    ["env.setConnection", { environmentId: "e-sandbox", connectionId: "c-aws" }],
  ])("%s at AAL1 answers 403 mfa_required, even against a sandbox", async (actionId, input) => {
    const res = await execute(actionId, input, { environmentId: "e-sandbox" });
    expect(res.status).toBe(403); expect((await res.json()).error.message).toBe(MFA_REQUIRED);
    expect(mocks.action).not.toHaveBeenCalled();
  });

  it.each([
    ["/api/workspace/invites", "POST"], ["/api/workspace/members/m", "PATCH"], ["/api/workspace/ownership", "POST"], ["/api/workspace/mfa", "PUT"],
    ["/api/secrets", "POST"], ["/api/settings", "PUT"], ["/api/account", "DELETE"], ["/api/integrations/agent/link/approve", "POST"],
    ["/api/platform/v1/connections", "POST"], ["/api/platform/v1/github/binding", "POST"], ["/api/platform/v1/runners/tokens", "POST"],
    ["/api/platform/v1/operations/op/approve", "POST"],
    // Integration: workspace API key mutations (fix/api-keys) are trust changes too.
    ["/api/platform/v1/api-keys", "POST"], ["/api/platform/v1/api-keys/zk_ABCDEFGHIJKLMNOP/revoke", "POST"],
  ])("route %s %s still needs AAL2", async (path, method) => {
    const res = await mutation(request(path, {}, method), ctx);
    expect(res.status).toBe(403); expect(changed).not.toHaveBeenCalled();
  });
});

describe("D2: demo mode", () => {
  it("never steps up a demo deploy, even to a production-class environment", async () => {
    mocks.configured = false; mocks.demo = true;
    expect((await execute("deploy.apply", { environmentId: "e-prod" })).status).toBe(200);
    expect(mocks.claims).not.toHaveBeenCalled();
  });
  it("keys win over the flag: a configured install ignores ZENITH_DEMO_MODE", async () => {
    mocks.configured = true; mocks.demo = true;
    expect((await execute("deploy.apply", { environmentId: "e-prod" })).status).toBe(403);
  });
  it("demo admin/security actions keep refusing without an identity provider", async () => {
    mocks.configured = false; mocks.demo = true;
    expect((await execute("connection.create", { provider: "sandbox", label: "x", region: "us-east-1" })).status).toBe(503);
  });
});

describe("stepUpRequirement reasons", () => {
  const def = (id: string) => actionRegistry().get(id)!;
  it("names why, for the audit trail and the review screen", async () => {
    expect(db().environments.length).toBeGreaterThan(0);
    expect(await stepUpRequirement(def("deploy.approve"), {}, { workspaceId: "ws-a" })).toEqual({ requirement: "required", reason: "trust_or_security" });
    expect(await stepUpRequirement(def("deploy.plan"), {}, { workspaceId: "ws-a" })).toEqual({ requirement: "not_required", reason: "not_privileged" });
    expect(await stepUpRequirement(def("system.removeResource"), {}, { workspaceId: "ws-a" })).toEqual({ requirement: "required", reason: "privileged_non_deploy" });
    expect(await stepUpRequirement(def("security.resolveFinding"), {}, { workspaceId: "ws-a" })).toEqual({ requirement: "required", reason: "unresolved_target" });
    expect(await stepUpRequirement(def("deploy.apply"), { input: { environmentId: "e-prod" } }, {})).toEqual({ requirement: "required", reason: "unresolved_target" });
  });
});
