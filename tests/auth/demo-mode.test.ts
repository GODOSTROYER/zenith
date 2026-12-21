/**
 * D1: with no Supabase keys the app fails closed unless ZENITH_DEMO_MODE=1.
 *
 * Vitest runs with NODE_ENV=test, where an unset flag counts as demo so the
 * existing suite keeps its auth-off local admin. These tests set
 * ZENITH_DEMO_MODE=0 — which beats the test default — to prove every layer
 * refuses: the flag reader, the middleware, the actor resolver, workspace
 * membership, the capability role resolvers and the banner.
 */
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tempDataDir } from "../_support/data-dir";

// Before any application import: the store pins ZENITH_DATA on first import.
tempDataDir("zenith-demo-mode-");
process.env.ZENITH_STORE = "file";

const { authMode, isDemoMode, isSupabaseConfigured } = await import("@/lib/supabase/env");
const { updateSession } = await import("@/lib/supabase/middleware");
const { demoActor, resolveActor } = await import("@/lib/server/actor");
const { ApiError } = await import("@/lib/server/errors");
const { workspacesFor } = await import("@/lib/server/workspace");
const { demoAuthActive, refuseIfAuthUnconfigured } = await import("@/lib/server/auth-mode");
const { demoBannerVisible } = await import("@/components/auth/demo-mode-banner");
const { resetDb } = await import("@/lib/db/store");
const { productRoleResolver } = await import("@/lib/capabilities/product-adapters");

afterEach(() => vi.unstubAllEnvs());

const failClosed = () => vi.stubEnv("ZENITH_DEMO_MODE", "0");

describe("the demo flag", () => {
  it("is never on by accident outside tests", () => {
    // Precondition for everything below: this suite runs without keys.
    expect(isSupabaseConfigured()).toBe(false);
    for (const env of ["production", "development"]) {
      vi.stubEnv("NODE_ENV", env);
      vi.stubEnv("ZENITH_DEMO_MODE", "");
      expect(isDemoMode()).toBe(false);
      expect(authMode()).toBe("unconfigured");
      for (const almost of ["true", "yes", "on", "2"]) {
        vi.stubEnv("ZENITH_DEMO_MODE", almost);
        expect(isDemoMode(), `"${almost}" must not open the app`).toBe(false);
      }
      vi.stubEnv("ZENITH_DEMO_MODE", "1");
      expect(isDemoMode()).toBe(true);
      expect(authMode()).toBe("demo");
    }
  });

  it("defaults to demo under vitest, and ZENITH_DEMO_MODE=0 overrides that", () => {
    vi.stubEnv("ZENITH_DEMO_MODE", "");
    expect(process.env.NODE_ENV).toBe("test");
    expect(isDemoMode()).toBe(true);
    failClosed();
    expect(isDemoMode()).toBe(false);
    expect(authMode()).toBe("unconfigured");
  });
});

describe("middleware with auth unconfigured and ZENITH_DEMO_MODE=0", () => {
  it("refuses an API call with 503 JSON naming the fix", async () => {
    failClosed();
    for (const path of ["/api/bootstrap", "/api/me", "/api/workspace/members"]) {
      const response = await updateSession(new NextRequest(`http://localhost:3400${path}`));
      expect(response.status, path).toBe(503);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const body = await response.json();
      expect(body.error.message).toMatch(/Authentication is not configured/);
      expect(body.error.fix).toMatch(/NEXT_PUBLIC_SUPABASE_URL/);
      expect(body.error.fix).toMatch(/ZENITH_DEMO_MODE=1/);
    }
  });

  it("refuses every page, public ones included, with a 503 explanation", async () => {
    failClosed();
    for (const path of ["/", "/overview", "/login", "/settings/members"]) {
      const response = await updateSession(new NextRequest(`http://localhost:3400${path}`));
      expect(response.status, path).toBe(503);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("content-type")).toMatch(/text\/html/);
      const html = await response.text();
      expect(html).toContain("Authentication is not configured");
      expect(html).toContain("NEXT_PUBLIC_SUPABASE_");
      expect(html).toContain("ZENITH_DEMO_MODE=1");
    }
  });

  it("lets only the browser's own favicon/robots requests through", async () => {
    failClosed();
    const response = await updateSession(new NextRequest("http://localhost:3400/favicon.ico"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("passes every request through in demo mode, as before", async () => {
    vi.stubEnv("ZENITH_DEMO_MODE", "1");
    const response = await updateSession(new NextRequest("http://localhost:3400/api/bootstrap"));
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("server-side second line", () => {
  it("resolveActor refuses the local admin with 503 when demo mode is off", async () => {
    failClosed();
    const error = await resolveActor(new NextRequest("http://localhost:3400/api/x")).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as InstanceType<typeof ApiError>).status).toBe(503);
    expect((error as InstanceType<typeof ApiError>).fix).toMatch(/ZENITH_DEMO_MODE=1/);
    expect(() => refuseIfAuthUnconfigured()).toThrow(ApiError);
    expect(demoAuthActive()).toBe(false);
  });

  it("resolveActor still returns the demo actor in demo mode", async () => {
    vi.stubEnv("ZENITH_DEMO_MODE", "1");
    await expect(resolveActor(new NextRequest("http://localhost:3400/api/x"))).resolves.toEqual(demoActor());
    expect(demoAuthActive()).toBe(true);
  });

  it("a session-less caller belongs to no workspace when demo mode is off", () => {
    failClosed();
    expect(workspacesFor(null)).toEqual([]);
  });

  it("the canonical capability role resolver does not make `local` an admin when demo mode is off", async () => {
    resetDb({
      workspaces: [{ id: "ws-d1", name: "D1", slug: "d1", createdAt: "2026-12-01T00:00:00.000Z" }],
      members: [{ id: "someone", workspaceId: "ws-d1", email: "someone@example.test", name: "Someone", role: "admin" }],
    } as never);
    const local = { kind: "user" as const, id: "local", name: "You" };
    vi.stubEnv("ZENITH_DEMO_MODE", "1");
    await expect(productRoleResolver().resolve(local, "ws-d1")).resolves.toEqual({ role: "admin" });
    failClosed();
    await expect(productRoleResolver().resolve(local, "ws-d1")).resolves.toEqual({ role: "none" });
  });
});

describe("demo banner", () => {
  it("shows exactly when the auth-off demo is live", () => {
    vi.stubEnv("ZENITH_DEMO_MODE", "1");
    vi.stubEnv("NODE_ENV", "production");
    expect(demoBannerVisible()).toBe(true);
    vi.stubEnv("ZENITH_DEMO_MODE", "");
    expect(demoBannerVisible()).toBe(false);
  });
});
