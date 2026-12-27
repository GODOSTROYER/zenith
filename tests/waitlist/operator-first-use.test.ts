/**
 * A brand-new operator (in ZENITH_WAITLIST_ADMIN_IDS, no workspace, no waitlist
 * entry) through the real middleware, product layout gate, route(), step-up and
 * invite route. Only the Supabase SDK, Next's request globals and the waitlist
 * store location are stand-ins; a live run still has to prove the real factor.
 */
import { randomUUID } from "node:crypto";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { tempDataDir } from "../_support/data-dir";

const supabase = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://auth.test";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "stub-publishable-key";
  return { user: "", aal: "aal1", factors: [] as { factor_type: string; status: string }[] };
});
const account = () => ({
  id: supabase.user, email: "new.operator@example.test", email_confirmed_at: "2026-01-01T00:00:00Z",
  created_at: "2026-01-01T00:00:00Z", factors: supabase.factors, user_metadata: {}, app_metadata: {},
});
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: {
  getClaims: async () => ({ data: { claims: {
    sub: supabase.user, email: account().email, aal: supabase.aal, session_id: "session-1", exp: Date.now() / 1000 + 600,
  } }, error: null }),
  getUser: async () => ({ data: { user: account() }, error: null }),
} }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({
  auth: { admin: { getUserById: async () => ({ data: { user: account() }, error: null }) } },
  // The sign-out revocation store: nothing is revoked here.
  from: () => ({ select: () => ({ in: async () => ({ data: [], error: null }) }) }),
}) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }), headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));

const OPERATOR = "11111111-1111-4111-8111-111111111111";
const STRANGER = "22222222-2222-4222-8222-222222222222";
const ORIGIN = "https://zenith.test";
const ctx = { params: Promise.resolve({}) };

const directory = tempDataDir("zenith-operator-first-use-", { fast: true });
vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
vi.stubEnv("ZENITH_WAITLIST_GATE_ENABLED", "1");
vi.stubEnv("ZENITH_WAITLIST_ADMIN_IDS", OPERATOR);

const { middleware } = await import("@/middleware");
const { default: ProductLayout } = await import("@/app/(product)/layout");
const { default: EnrolPage } = await import("@/app/(product)/account/mfa/enrol/page");
const { GET: verified } = await import("@/app/api/auth/mfa/verify/route");
const { POST: invite } = await import("@/app/api/admin/waitlist/access/route");
const { waitlistRepository } = await import("@/lib/waitlist/repository");

const sameOrigin = { origin: ORIGIN, "sec-fetch-site": "same-origin" };
const verify = () => verified(new NextRequest(`${ORIGIN}/api/auth/mfa/verify`, { headers: sameOrigin }), ctx);
const admit = () => invite(new NextRequest(`${ORIGIN}/api/admin/waitlist/access`, {
  method: "POST", headers: { ...sameOrigin, "content-type": "application/json" },
  body: JSON.stringify({ action: "admit", email: "first.invite@example.test", requestId: randomUUID() }),
}));
const open = (route: string) => middleware(new NextRequest(`${ORIGIN}${route}`));
const promote = () => { supabase.aal = "aal2"; supabase.factors = [{ factor_type: "totp", status: "verified" }]; };

beforeAll(() => { expect(path.isAbsolute(directory)).toBe(true); });
beforeEach(() => { supabase.user = OPERATOR; supabase.aal = "aal1"; supabase.factors = []; });

describe("a brand-new operator's first invitation", () => {
  it("reaches enrolment, verifies, and then invites by email", async () => {
    for (const route of ["/account/mfa/enrol", "/admin"]) {
      const response = await open(route);
      expect(response.status, route).toBe(200);
      expect(response.headers.get("location"), route).toBeNull();
    }
    await expect(ProductLayout({ children: null })).resolves.toBeTruthy();
    expect((await EnrolPage({ searchParams: Promise.resolve({ next: "/admin" }) })).props).toMatchObject({ mode: "enrol", returnTo: "/admin" });

    const before = await admit();
    expect(before.status).toBe(403);
    expect((await before.json()).error.fix).toContain("/account/mfa/challenge");

    // Enrolment itself is between the browser and Supabase; this is its result.
    promote();
    const proof = await verify();
    expect(proof.status).toBe(200);
    expect(await proof.json()).toEqual({ verified: true });
    expect((await admit()).status).toBe(200);
    expect(await (await waitlistRepository()).admitted("first.invite@example.test")).toBe(true);
    expect(await (await waitlistRepository()).admitted("new.operator@example.test")).toBe(false);
  });

  it("opens none of this to an account that is not an operator, even with a second factor", async () => {
    supabase.user = STRANGER;
    promote();
    await expect(ProductLayout({ children: null })).rejects.toThrow("redirect:/waitlist");
    expect((await verify()).status).toBe(403);
    expect((await admit()).status).toBe(403);
  });
});
