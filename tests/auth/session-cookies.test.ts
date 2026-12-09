/**
 * sb-* cookie flags (auth.md §3 C2): Secure in production over https only,
 * SameSite=Lax, Path=/, and a 7-day max-age instead of the 400 days
 * @supabase/ssr forces on every write. httpOnly only where nothing in the
 * browser needs the cookie: server-written PKCE flow slots.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_COOKIE_MAX_AGE,
  browserCookieMethods,
  cookieSecure,
  sessionCookieOptions,
  sessionCookieWrite,
} from "@/lib/supabase/cookies";

const LIBRARY_MAX_AGE = 400 * 24 * 60 * 60;

const ssr = vi.hoisted(() => ({
  options: [] as { cookieOptions?: unknown; cookies: { setAll: (c: unknown[]) => void } }[],
  batch: [] as { name: string; value: string; options: Record<string, unknown> }[],
}));
vi.mock("@/lib/supabase/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/supabase/env")>()),
  SUPABASE_URL: "https://test.supabase.co",
  SUPABASE_PUBLIC_KEY: "test-public-key",
  isSupabaseConfigured: () => true,
}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, options: (typeof ssr.options)[number]) => {
    ssr.options.push(options);
    return {
      auth: {
        // The middleware's getClaims() is what refreshes: replay the library's write.
        getClaims: async () => {
          options.cookies.setAll(ssr.batch);
          return { data: { claims: { sub: "u-1" } }, error: null };
        },
      },
    };
  },
}));

const clearSiteEnv = () => {
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
  vi.stubEnv("ZENITH_PLATFORM_ORIGIN", "");
  vi.stubEnv("ZENITH_AGENT_ORIGIN", "");
};

beforeEach(() => {
  ssr.options = [];
  ssr.batch = [];
  clearSiteEnv();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("Secure decision", () => {
  it("is Secure in production behind an https public origin, even when the hop to the app is http", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://zenith.example");
    expect(cookieSecure()).toBe(true);
    // TLS terminated at the proxy: the request itself says http.
    expect(cookieSecure("http:")).toBe(true);
    expect(sessionCookieOptions("http:")).toEqual({ path: "/", sameSite: "lax", secure: true, httpOnly: false });
  });

  it("is not Secure for a production build served on http://localhost (local e2e, docker on a laptop)", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "http://localhost:3400");
    expect(cookieSecure("http:")).toBe(false);
    clearSiteEnv();
    expect(cookieSecure("http:")).toBe(false);
    expect(cookieSecure("http")).toBe(false); // a bare x-forwarded-proto value
  });

  it("follows the request protocol when no origin is configured, and fails safe when nothing is known", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(cookieSecure("https:")).toBe(true);
    expect(cookieSecure("https")).toBe(true);
    expect(cookieSecure()).toBe(true);
  });

  it("falls through a malformed configured origin to the next name", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "not a url");
    vi.stubEnv("ZENITH_PLATFORM_ORIGIN", "http://127.0.0.1:3400");
    expect(cookieSecure("https:")).toBe(false);
  });

  it("is never Secure outside production (next dev on http)", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://zenith.example");
    expect(cookieSecure("https:")).toBe(false);
  });

  it("in the browser, the page's own protocol decides", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://zenith.example");
    vi.stubGlobal("location", { protocol: "http:" });
    expect(cookieSecure()).toBe(false);
    vi.stubGlobal("location", { protocol: "https:" });
    expect(cookieSecure()).toBe(true);
  });
});

describe("each write", () => {
  const session = "sb-127-auth-token.0";

  it("replaces the library's 400-day max-age with the 7-day sliding one and pins Lax and Path", () => {
    const out = sessionCookieWrite(session, { path: "/", sameSite: "lax", httpOnly: false, maxAge: LIBRARY_MAX_AGE }, { secure: true, server: true });
    expect(out).toMatchObject({ path: "/", sameSite: "lax", secure: true, httpOnly: false, maxAge: SESSION_COOKIE_MAX_AGE });
    expect(SESSION_COOKIE_MAX_AGE).toBe(7 * 24 * 3600);
  });

  it("keeps a deletion a deletion", () => {
    expect(sessionCookieWrite(session, { maxAge: 0 }, { secure: false, server: true }).maxAge).toBe(0);
    const expired = sessionCookieWrite(session, { expires: new Date(0) }, { secure: false, server: true });
    expect(expired.expires).toEqual(new Date(0));
    expect(expired.maxAge).toBeUndefined();
  });

  it("never makes the session cookie httpOnly — the browser client reads it from document.cookie", () => {
    for (const name of ["sb-x-auth-token", "sb-x-auth-token.1", "sb-x-auth-token-code-verifier", "sb-x-auth-token-flows-code-verifier"])
      expect(sessionCookieWrite(name, { maxAge: LIBRARY_MAX_AGE, httpOnly: true }, { secure: true, server: true }).httpOnly).toBe(false);
  });

  it("makes a server-written PKCE flow slot httpOnly, and cannot from the browser", () => {
    const slot = "sb-x-auth-token-flow-0123456789abcdef-code-verifier";
    expect(sessionCookieWrite(slot, { maxAge: LIBRARY_MAX_AGE }, { secure: true, server: true }).httpOnly).toBe(true);
    expect(sessionCookieWrite(slot, { maxAge: LIBRARY_MAX_AGE }, { secure: true, server: false }).httpOnly).toBe(false);
  });
});

describe("the writers", () => {
  it("middleware refresh re-issues the session cookie with the app's flags, not the library's", async () => {
    vi.stubEnv("NODE_ENV", "production");
    ssr.batch = [{ name: "sb-test-auth-token", value: "base64-abc", options: { path: "/", sameSite: "lax", httpOnly: false, maxAge: LIBRARY_MAX_AGE } }];
    const { updateSession } = await import("@/lib/supabase/middleware");
    const response = await updateSession(new NextRequest("https://zenith.test/overview"));
    expect(ssr.options[0].cookieOptions).toEqual({ path: "/", sameSite: "lax", secure: true, httpOnly: false });
    const header = response.headers.get("set-cookie") ?? "";
    expect(header).toContain("sb-test-auth-token=base64-abc");
    expect(header).toContain(`Max-Age=${SESSION_COOKIE_MAX_AGE}`);
    expect(header).toMatch(/Secure/i);
    expect(header).toMatch(/SameSite=lax/i);
    expect(header).not.toMatch(/HttpOnly/i);
  });

  it("middleware on a production build over http://localhost writes no Secure flag", async () => {
    vi.stubEnv("NODE_ENV", "production");
    ssr.batch = [{ name: "sb-test-auth-token", value: "base64-abc", options: { path: "/", sameSite: "lax", maxAge: LIBRARY_MAX_AGE } }];
    const { updateSession } = await import("@/lib/supabase/middleware");
    const response = await updateSession(new NextRequest("http://localhost:3400/overview"));
    expect(response.headers.get("set-cookie")).not.toMatch(/Secure/i);
  });

  it("the browser adapter writes document.cookie with the 7-day max-age and reads values back decoded", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubGlobal("location", { protocol: "https:" });
    const written: string[] = [];
    vi.stubGlobal("document", {
      get cookie() { return "sb-x-auth-token=base64-eyJh%3D; other=1"; },
      set cookie(value: string) { written.push(value); },
    });
    const methods = browserCookieMethods();
    expect(methods.getAll()).toEqual([{ name: "sb-x-auth-token", value: "base64-eyJh=" }, { name: "other", value: "1" }]);
    methods.setAll([
      { name: "sb-x-auth-token", value: "base64-new", options: { path: "/", sameSite: "lax", maxAge: LIBRARY_MAX_AGE } },
      { name: "sb-x-auth-token.1", value: "", options: { path: "/", sameSite: "lax", maxAge: 0 } },
    ]);
    expect(written[0]).toBe(`sb-x-auth-token=base64-new; Max-Age=${SESSION_COOKIE_MAX_AGE}; Path=/; SameSite=Lax; Secure`);
    expect(written[1]).toBe("sb-x-auth-token.1=; Max-Age=0; Path=/; SameSite=Lax; Secure");
  });
});
