/**
 * The platform Content-Security-Policy (src/lib/security/csp.ts) and its
 * wiring in src/middleware.ts: a fresh nonce per request, forwarded on the
 * request so Next stamps it on its own scripts, echoed on the response, HSTS
 * in production — and none of it on a hosted customer app's rewrite.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import {
  HSTS_VALUE, buildContentSecurityPolicy, createNonce, nonceFromPolicy, originOf, requestIsHttps,
} from "@/lib/security/csp";

const gate = vi.hoisted(() => ({ session: vi.fn() }));
vi.mock("@/lib/supabase/middleware", () => ({ updateSession: gate.session }));
import { middleware } from "@/middleware";

const directives = (policy: string) =>
  Object.fromEntries(policy.split("; ").map((d) => { const [name, ...rest] = d.split(" "); return [name, rest]; }));

describe("buildContentSecurityPolicy", () => {
  it("allows scripts only by nonce, with strict-dynamic and no unsafe-inline", () => {
    const d = directives(buildContentSecurityPolicy({ nonce: "abc123==" }));
    expect(d["script-src"]).toEqual(["'self'", "'nonce-abc123=='", "'strict-dynamic'"]);
    expect(d["script-src"]).not.toContain("'unsafe-inline'");
    expect(d["script-src"]).not.toContain("'unsafe-eval'");
    expect(d["default-src"]).toEqual(["'self'"]);
    expect(d["object-src"]).toEqual(["'none'"]);
    expect(d["base-uri"]).toEqual(["'self'"]);
    expect(d["form-action"]).toEqual(["'self'"]);
    expect(d["frame-ancestors"]).toEqual(["'none'"]);
    expect(d["img-src"]).toEqual(["'self'", "data:", "blob:"]);
    expect(d["font-src"]).toEqual(["'self'", "data:"]);
    expect(d["style-src"]).toEqual(["'self'", "'unsafe-inline'"]);
  });

  it("adds unsafe-eval only for next dev", () => {
    expect(directives(buildContentSecurityPolicy({ nonce: "n", dev: true }))["script-src"]).toContain("'unsafe-eval'");
  });

  it("upgrades insecure requests only for https production responses", () => {
    expect(buildContentSecurityPolicy({ nonce: "n", https: true })).toMatch(/; upgrade-insecure-requests$/);
    // A production build on http://localhost must keep loading its own assets.
    expect(buildContentSecurityPolicy({ nonce: "n", https: false })).not.toContain("upgrade-insecure-requests");
    expect(buildContentSecurityPolicy({ nonce: "n", https: true, dev: true })).not.toContain("upgrade-insecure-requests");
  });

  it("lets the browser reach the Supabase origin and nothing else cross-origin", () => {
    const d = directives(buildContentSecurityPolicy({ nonce: "n", supabaseUrl: "https://proj.supabase.co/auth/v1" }));
    expect(d["connect-src"]).toEqual(["'self'", "https://proj.supabase.co"]);
    expect(directives(buildContentSecurityPolicy({ nonce: "n", supabaseUrl: "" }))["connect-src"]).toEqual(["'self'"]);
    expect(directives(buildContentSecurityPolicy({ nonce: "n", supabaseUrl: "javascript:alert(1)" }))["connect-src"]).toEqual(["'self'"]);
  });

  it("refuses a nonce that could break out of its quotes", () => {
    expect(() => buildContentSecurityPolicy({ nonce: "x' 'unsafe-inline" })).toThrow();
    expect(() => buildContentSecurityPolicy({ nonce: "x; script-src *" })).toThrow();
  });
});

describe("csp helpers", () => {
  it("creates 128-bit base64 nonces that differ per call", () => {
    const a = createNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(createNonce()).not.toBe(a);
  });

  it("reads the nonce back out of a policy", () => {
    expect(nonceFromPolicy(buildContentSecurityPolicy({ nonce: "Zm9vYmFy" }))).toBe("Zm9vYmFy");
    expect(nonceFromPolicy(null)).toBeUndefined();
  });

  it("detects https from the first forwarded proto, else the URL", () => {
    expect(requestIsHttps("http:", "https")).toBe(true);
    expect(requestIsHttps("http:", "https, http")).toBe(true);
    expect(requestIsHttps("https:", "http")).toBe(false);
    expect(requestIsHttps("https:", null)).toBe(true);
    expect(requestIsHttps("http:", null)).toBe(false);
  });

  it("normalises origins", () => {
    expect(originOf("http://127.0.0.1:54321")).toBe("http://127.0.0.1:54321");
    expect(originOf("not a url")).toBeNull();
    expect(originOf(undefined)).toBeNull();
  });

  it("sends HSTS without includeSubDomains, so hosted app subdomains are not pinned", () => {
    expect(HSTS_VALUE).toBe("max-age=63072000");
  });
});

describe("middleware CSP wiring", () => {
  beforeEach(() => {
    gate.session.mockReset();
    gate.session.mockImplementation(async (request: NextRequest) => NextResponse.next({ request }));
  });
  afterEach(() => vi.unstubAllEnvs());

  const page = (path: string, headers: Record<string, string> = {}) =>
    new NextRequest(`http://localhost:3000${path}`, { headers: { host: "localhost:3000", ...headers } });

  it("forwards the nonce policy to the renderer and echoes it on the response", async () => {
    const res = await middleware(page("/overview"));
    const policy = res.headers.get("content-security-policy")!;
    expect(nonceFromPolicy(policy)).toBeTruthy();
    // NextResponse.next({ request }) forwards request headers through these two.
    expect(res.headers.get("x-middleware-override-headers")).toContain("content-security-policy");
    expect(res.headers.get("x-middleware-request-content-security-policy")).toBe(policy);
    expect(policy).not.toContain("upgrade-insecure-requests");
  });

  it("uses a new nonce for every request", async () => {
    const a = (await middleware(page("/"))).headers.get("content-security-policy");
    const b = (await middleware(page("/"))).headers.get("content-security-policy");
    expect(nonceFromPolicy(a)).not.toBe(nonceFromPolicy(b));
  });

  it("replaces a client-supplied CSP request header instead of trusting its nonce", async () => {
    const res = await middleware(page("/", { "content-security-policy": "script-src 'nonce-attacker'" }));
    expect(res.headers.get("x-middleware-request-content-security-policy")).not.toContain("attacker");
  });

  it("covers the gate's own redirects and the early pass-throughs", async () => {
    gate.session.mockImplementation(async () => NextResponse.redirect("http://localhost:3000/login"));
    expect((await middleware(page("/account"))).headers.get("content-security-policy")).toContain("'strict-dynamic'");
    const passthrough = await middleware(page("/api/oidc/jwks"));
    expect(gate.session).toHaveBeenCalledOnce();
    expect(passthrough.headers.get("x-middleware-request-content-security-policy")).toContain("'strict-dynamic'");
  });

  it("upgrades insecure requests behind a TLS-terminating proxy", async () => {
    const res = await middleware(page("/", { "x-forwarded-proto": "https" }));
    expect(res.headers.get("content-security-policy")).toContain("upgrade-insecure-requests");
  });

  it("adds HSTS in production only", async () => {
    expect((await middleware(page("/"))).headers.get("strict-transport-security")).toBeNull();
    vi.stubEnv("NODE_ENV", "production");
    expect((await middleware(page("/"))).headers.get("strict-transport-security")).toBe(HSTS_VALUE);
  });

  it("never puts the platform policy or HSTS on a hosted customer app", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const res = await middleware(page("/", { host: "shop.apps.localhost" }));
    expect(res.headers.get("x-middleware-rewrite")).toBeTruthy();
    expect(res.headers.get("content-security-policy")).toBeNull();
    expect(res.headers.get("strict-transport-security")).toBeNull();
    expect(res.headers.get("x-middleware-request-content-security-policy")).toBeNull();
    expect(gate.session).not.toHaveBeenCalled();
  });
});

describe("pages the nonce policy depends on", () => {
  const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");

  it("renders the root layout per request and nonces its inline theme script", () => {
    const layout = read("src/app/layout.tsx");
    expect(layout).toMatch(/await headers\(\)/);
    expect(layout).toMatch(/<script\s+nonce=\{nonce\}/);
  });

  it("does not prerender any page: a static page has no nonce, so its scripts would be blocked", () => {
    for (const file of walk("src/app").filter((f) => /\/(page|layout)\.tsx$/.test(f))) {
      expect(read(file), file).not.toMatch(/export const dynamic = "force-static"/);
    }
  });

  it("gives every server-rendered inline script a nonce", () => {
    // global-error.tsx is the one exception: a client component that only
    // renders when the root layout itself failed, has no request to read a
    // nonce from, and re-applies the theme in useLayoutEffect anyway.
    for (const file of walk("src").filter((f) => f.endsWith(".tsx") && !f.endsWith("global-error.tsx"))) {
      for (const tag of read(file).match(/<script\b[^>]*>/g) ?? []) {
        expect(tag, file).toMatch(/nonce=/);
      }
    }
  });

  it("turns off zod's eval probe in the browser only", async () => {
    vi.resetModules();
    await import("@/components/security/csp-client-setup");
    expect((await import("zod")).z.config().jitless).toBeFalsy(); // Node (SSR): no window, JIT kept
    vi.stubGlobal("window", {});
    vi.resetModules();
    const fresh = await import("zod");
    await import("@/components/security/csp-client-setup");
    expect(fresh.z.config().jitless).toBe(true);
    vi.unstubAllGlobals();
  });
});

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}
