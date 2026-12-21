/**
 * Behind a container port mapping Next reports its bind address as the request
 * origin. No auth redirect may send a browser there.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ session: vi.fn(), getUser: vi.fn(), linkIdentity: vi.fn() }));
vi.mock("@/lib/supabase/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/supabase/env")>()),
  isSupabaseConfigured: () => true, SUPABASE_OAUTH_PROVIDERS: ["google"],
}));
vi.mock("@/lib/hosted/access", () => ({ terminateAppSessionsForSubject: vi.fn() }));
vi.mock("@/lib/server/boot", () => ({ ensureBoot: vi.fn() }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => null, sessionFromRequest: async () => null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { signOut: vi.fn(), getUser: auth.getUser, linkIdentity: auth.linkIdentity } }) }));
vi.mock("@/lib/auth/session", () => ({ getSessionUser: auth.session }));
vi.mock("@/lib/waitlist/access", () => ({ getWaitlistAccess: async () => ({ allowed: true }) }));
vi.mock("@/lib/auth/server-destination", () => ({ resolveAuthDestination: async () => "/overview" }));

const { publicOrigin } = await import("@/lib/auth/public-origin");
const { POST: signout } = await import("@/app/auth/signout/route");
const { GET: callback } = await import("@/app/auth/callback/route");
const { GET: proceed } = await import("@/app/auth/continue/route");
const { POST: link } = await import("@/app/api/account/identities/link/route");

const PUBLIC = "https://zenith.example";
const BIND = "https://0.0.0.0:3400";
const at = (path: string, init?: ConstructorParameters<typeof NextRequest>[1]) => new NextRequest(`${BIND}${path}`, init);

beforeEach(() => {
  vi.stubEnv("ZENITH_PLATFORM_ORIGIN", undefined);
  vi.stubEnv("ZENITH_AGENT_ORIGIN", PUBLIC);
  auth.session.mockResolvedValue(null);
  auth.getUser.mockResolvedValue({ data: { user: { id: "u-1", identities: [] } }, error: null });
  auth.linkIdentity.mockResolvedValue({ data: { url: "https://accounts.example/authorize" }, error: null });
});
afterEach(() => vi.unstubAllEnvs());

describe("behind a proxy", () => {
  it.each([
    ["sign-out", () => signout(at("/auth/signout", { method: "POST" })), "/login"],
    ["sign-out to the owner console", () => signout(at("/auth/signout", { method: "POST", body: new URLSearchParams({ next: "/admin" }) })), "/admin"],
    ["a refused sign-in", () => callback(at("/auth/callback?error=access_denied")), "/login"],
    ["continue, signed out", () => proceed(at("/auth/continue")), "/login"],
  ])("%s stays on the public site", async (_name, run, path) => {
    const to = new URL((await run()).headers.get("location")!);
    expect([to.origin, to.pathname]).toEqual([PUBLIC, path]);
  });

  it("continue, signed in, stays on the public site", async () => {
    auth.session.mockResolvedValue({ id: "u-1", email: "a@example.test" });
    expect((await proceed(at("/auth/continue"))).headers.get("location")).toBe(`${PUBLIC}/overview`);
  });

  it("identity linking accepts the public origin and calls back to it", async () => {
    const response = await link(at("/api/account/identities/link", {
      method: "POST", headers: { origin: PUBLIC, "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ provider: "google" }),
    }));
    expect(response.status).toBe(200);
    expect(new URL(auth.linkIdentity.mock.lastCall![0].options.redirectTo).origin).toBe(PUBLIC);
  });

  it("identity linking refuses any other origin", async () => {
    const response = await link(at("/api/account/identities/link", {
      method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json" }, body: JSON.stringify({ provider: "google" }),
    }));
    expect(response.status).toBe(403);
  });
});

describe("publicOrigin", () => {
  it("ignores the Host headers", () => {
    expect(publicOrigin(at("/", { headers: { host: "evil.example", "x-forwarded-host": "evil.example" } }))).toBe(PUBLIC);
  });
  it.each([undefined, "not a url", `${PUBLIC}/path`])("falls back to the request origin for %j", (value) => {
    vi.stubEnv("ZENITH_AGENT_ORIGIN", value);
    expect(publicOrigin(new NextRequest("http://localhost:3400/login"))).toBe("http://localhost:3400");
  });
});
