/**
 * Threat class: cross-tenant access through a scope named in the QUERY or the BODY (PROD-OPS-08).
 *
 * cross-tenant.test.ts attacks identifiers in the path. This file attacks the routes that take the workspace, project,
 * environment, service, deployment or event as a parameter instead. The attacker is an admin of workspace B who sends
 * workspace A's real identifiers. Each answer must be the same as for an identifier that exists nowhere, must carry
 * nothing of A, and must change nothing of A.
 *
 * The inventory is read from the source: a product route that starts reading such a parameter fails here until it is
 * attacked or excused with a reason.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { buildRuntime, setOpsRuntimeForTests } from "@/lib/ops/runtime";
import { opsLimitsFromEnv } from "@/lib/ops/config";
import type { SessionUser } from "@/lib/auth/session";
import { tempDataDir } from "../_support/data-dir";
import { twoTenantFixture } from "../_support/security";

tempDataDir("zenith-adv-scope-", { fast: true });
process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";

const session = vi.hoisted(() => ({ user: null as SessionUser | null }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => session.user }));
// The identity provider is the one remote dependency of a mutating request. This stand-in says the attacker is really signed
// in, with a verified second factor; without it every mutation is refused before the tenancy checks these attacks are about.
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: {
  getClaims: async () => ({ data: { claims: { sub: session.user?.id, aal: "aal2", exp: Date.now() / 1000 + 600, amr: [{ method: "totp", timestamp: Date.now() / 1000 - 5 }] } }, error: null }),
  getUser: async () => ({ data: { user: session.user ? { id: session.user.id, email_confirmed_at: "2026-01-01T00:00:00.000Z", factors: [{ factor_type: "totp", status: "verified" }] } : null }, error: null }),
} }) }));
vi.mock("@/lib/server/boot", () => ({ ensureBoot: async () => undefined }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductRequestAccess: async () => undefined }));

const fx = twoTenantFixture();
const { alpha, bravo } = fx;
const { db, resetDb, appendEvent } = await import("@/lib/db/store");

type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>;
type Method = "GET" | "POST" | "PUT" | "PATCH";

/** The identifiers of one tenant, or of nobody. */
interface Ids { workspace: string; project: string; environment: string; service: string; deployment: string; member: string }
const ALPHA: Ids = { workspace: alpha.workspaceId, project: alpha.projectId, environment: alpha.prodEnvId, service: alpha.serviceId, deployment: alpha.deploymentId, member: alpha.memberId };
const GHOST: Ids = { workspace: "ws-ghost-01", project: "prj-ghost-01", environment: "env-ghost-prod", service: "svc-ghost-api", deployment: "dep-ghost-01", member: "u-ghost-admin" };

interface Attack { route: string; method: Method; name: string; /** a filter that finds nothing, instead of a refusal */ empty?: string; query?: (i: Ids) => Record<string, string>; body?: (i: Ids) => unknown }
const own = bravo.workspaceId;
const ask = (scope: (i: Ids) => Record<string, string>) => (i: Ids) => ({ prompt: "Show open alerts", scope: { workspaceId: own, ...scope(i) } });

const ATTACKS: Attack[] = [
  { route: "workspace/audit", method: "GET", name: "project", query: (i) => ({ project: i.project }) },
  { route: "workspace/audit", method: "GET", name: "environment", query: (i) => ({ env: i.environment }) },
  { route: "workspace/audit", method: "GET", name: "own project with a foreign environment", query: (i) => ({ project: bravo.projectId, env: i.environment }) },
  { route: "workspace/audit", method: "GET", name: "event", query: (i) => ({ id: i.deployment }) },
  { route: "workspace/approvals", method: "GET", name: "workspace", query: (i) => ({ workspaceId: i.workspace }) },
  { route: "workspace/member-activity", method: "GET", name: "workspace", query: (i) => ({ workspaceId: i.workspace }) },
  { route: "workspace/sharing", method: "GET", name: "workspace", query: (i) => ({ workspaceId: i.workspace }) },
  { route: "workspace/invites", method: "GET", name: "workspace", query: (i) => ({ workspaceId: i.workspace }) },
  { route: "workspace/invites", method: "POST", name: "workspace", body: (i) => ({ email: "new@zenith.test", role: "admin", workspaceId: i.workspace }) },
  { route: "workspace/select", method: "POST", name: "workspace", body: (i) => ({ workspaceId: i.workspace }) },
  { route: "workspace/leave", method: "POST", name: "workspace", body: (i) => ({ workspaceId: i.workspace }) },
  { route: "workspace/ownership", method: "POST", name: "workspace", body: (i) => ({ workspaceId: i.workspace, memberId: bravo.memberId }) },
  { route: "workspace/ownership", method: "POST", name: "member", body: (i) => ({ workspaceId: own, memberId: i.member }) },
  { route: "workspace/mfa", method: "PUT", name: "workspace", body: (i) => ({ workspaceId: i.workspace, requireForAllMutations: true, maxAgeSeconds: null, expectedVersion: 0 }) },
  { route: "secrets", method: "GET", name: "workspace", query: (i) => ({ workspace: i.workspace }) },
  { route: "account/guide", method: "GET", name: "workspace", query: (i) => ({ workspaceId: i.workspace }) },
  { route: "account/guide", method: "PATCH", name: "workspace", body: (i) => ({ workspaceId: i.workspace, tour: "overview", progress: { status: "completed", step: 0 } }) },
  { route: "navigator/runs", method: "GET", name: "project", empty: '"runs":[]', query: (i) => ({ projectId: i.project }) },
  { route: "navigator/ask", method: "POST", name: "workspace", body: (i) => ({ prompt: "Show open alerts", scope: { workspaceId: i.workspace, projectId: bravo.projectId } }) },
  { route: "navigator/ask", method: "POST", name: "project", body: ask((i) => ({ projectId: i.project })) },
  { route: "navigator/ask", method: "POST", name: "environment", body: ask((i) => ({ projectId: bravo.projectId, environmentId: i.environment })) },
  { route: "navigator/ask", method: "POST", name: "service", body: ask((i) => ({ projectId: bravo.projectId, environmentId: bravo.prodEnvId, serviceId: i.service })) },
  { route: "navigator/ask", method: "POST", name: "deployment", body: ask((i) => ({ projectId: bravo.projectId, deploymentId: i.deployment })) },
];

/** Routes that read such a parameter but are not a tenant's own surface. */
const EXCUSED: Record<string, string> = {
  "workspace/retention-destination": "environmentId is stored under the caller's own workspace and resolved with it (tests/retention)",
};

const API = path.join(process.cwd(), "src", "app", "api");
function staticRoutes(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) { if (!name.startsWith("[")) staticRoutes(full, out); }
    else if (name === "route.ts") out.push(path.relative(API, dir).split(path.sep).join("/"));
  }
  return out;
}

describe("inventory", () => {
  it("every product route that reads a tenant identifier from its query or body is attacked here or excused", () => {
    // platform/v1, agent, hosted, admin, internal and the integration routes have their own authenticated wrappers and suites
    const own = staticRoutes(API).filter((r) => /^(account|workspace|navigator|secrets|projects|environments|deployments|bootstrap|me)(\/|$)/.test(r));
    const reads = own.filter((r) => /searchParams\.get\("(workspace|workspaceId|project|projectId|env|environmentId|serviceId|deploymentId)"\)|\b(workspaceId|projectId|environmentId|deploymentId)\s*:\s*(z\.|id\b)/.test(readFileSync(path.join(API, r, "route.ts"), "utf8")));
    expect(reads.length).toBeGreaterThan(8);
    const attacked = new Set(ATTACKS.map((a) => a.route));
    expect(reads.filter((r) => !attacked.has(r) && !(r in EXCUSED))).toEqual([]);
    expect(Object.keys(EXCUSED).filter((r) => !reads.includes(r))).toEqual([]);
  });
});

const handlers = new Map<Attack, Handler>();
beforeAll(async () => {
  for (const a of ATTACKS) handlers.set(a, ((await import(/* @vite-ignore */ path.join(API, a.route, "route.ts"))) as Record<Method, Handler>)[a.method]);
  await (await import("@/lib/auth/mfa-policy")).workspaceMfaControl(bravo.workspaceId);
}, 60_000);
beforeEach(() => {
  resetDb(structuredClone(fx.data));
  fx.events.forEach(appendEvent);
  setOpsRuntimeForTests(buildRuntime(opsLimitsFromEnv({ ZENITH_OPS_API_RATE_PER_SEC: "1000", ZENITH_OPS_API_BURST: "1000" })));
  session.user = { id: bravo.memberId, email: "bravo@zenith.test", name: "Bob" };
});
afterAll(() => setOpsRuntimeForTests(undefined));

async function send(a: Attack, ids: Ids): Promise<{ status: number; text: string }> {
  const url = new URL(`http://localhost/api/${a.route}`);
  for (const [k, v] of Object.entries(a.query?.(ids) ?? {})) url.searchParams.set(k, v);
  const res = await handlers.get(a)!(new NextRequest(url, { method: a.method, headers: { origin: "http://localhost", "content-type": "application/json" }, ...(a.body ? { body: JSON.stringify(a.body(ids)) } : {}) }), { params: Promise.resolve({}) });
  return { status: res.status, text: await res.text() };
}
/** Both answers may repeat the identifier the caller sent, and carry a time and a request id; nothing else may differ. */
const comparable = (text: string, ids: Ids): string => Object.entries(ids).reduce((s, [k, v]) => s.replaceAll(v as string, `<${k}>`), text)
  .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "<time>").replace(/"(requestId|correlationId)":"[^"]*"/g, '"$1":"<id>"');
const alphaRows = () => JSON.stringify([db().members, db().workspaces, db().projects, db().environments, db().deployments, db().settings].map((rows) => Array.isArray(rows) ? rows.filter((r) => JSON.stringify(r).includes("alpha")) : JSON.stringify(rows).match(/ws-alpha-01/g)));

describe("another tenant's identifiers in the query or body", () => {
  it.each(ATTACKS.map((a) => [`${a.method} ${a.route}: ${a.name}`, a] as const))("%s", async (_label, attack) => {
    const before = alphaRows();
    const foreign = await send(attack, ALPHA);
    expect(alphaRows(), "workspace A changed").toBe(before);
    const ghost = await send(attack, GHOST);
    expect(foreign.status).toBe(ghost.status);
    expect(comparable(foreign.text, ALPHA)).toBe(comparable(ghost.text, GHOST));
    // nothing of A beyond what the caller itself sent
    const planted = [...alpha.canaries.all, "alpha@zenith.test", "alpha-labs", "Alice", "deploy of alpha"];
    expect(planted.filter((x) => foreign.text.includes(x))).toEqual([]);
    if (attack.empty) expect([foreign.status, foreign.text]).toEqual([200, expect.stringContaining(attack.empty)]);
    else expect([400, 403, 404, 409], foreign.text).toContain(foreign.status);
  });

  it("the same requests with the caller's own identifiers are served, so the refusals are about tenancy", async () => {
    const mine: Ids = { workspace: bravo.workspaceId, project: bravo.projectId, environment: bravo.prodEnvId, service: bravo.serviceId, deployment: bravo.deploymentId, member: bravo.memberId };
    for (const [route, name] of [["workspace/audit", "project"], ["workspace/audit", "environment"], ["workspace/approvals", "workspace"], ["workspace/member-activity", "workspace"], ["workspace/sharing", "workspace"], ["secrets", "workspace"], ["account/guide", "workspace"], ["navigator/ask", "environment"]]) {
      const attack = ATTACKS.find((a) => a.route === route && a.name === name && a.method !== "PATCH")!;
      const answer = await send(attack, mine);
      expect(answer.status, `${route} ${name} ${answer.text}`).toBe(200);
    }
  });
});
