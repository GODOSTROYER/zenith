/**
 * Integration item 7: /api/healthz and /api/readyz (fix/prod-infra) pass the edge gate
 * (fix/auth-hardening) without auth, session refresh or the anonymous rate-limit bucket,
 * on a build with Supabase keys where every other API path meets the cookie gate.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const gate = vi.hoisted(() => ({ session: vi.fn(), hosted: vi.fn(), admit: vi.fn() }));
vi.mock("@/lib/supabase/middleware", () => ({ updateSession: gate.session }));
vi.mock("@/lib/hosted/edge", () => ({ hostedRewrite: gate.hosted, isPlatformStaticPath: () => false }));
vi.mock("@/lib/ops/edge", () => ({ edgeAdmit: gate.admit }));
import { HEALTH_PROBE_PATHS, middleware } from "@/middleware";

beforeEach(() => {
  vi.clearAllMocks();
  gate.hosted.mockReturnValue(undefined);
  gate.admit.mockReturnValue(NextResponse.json({ error: "rate limited" }, { status: 429 }));
  // What a Supabase build's cookie gate answers an anonymous API call.
  gate.session.mockImplementation(async () => NextResponse.json({ error: "sign in" }, { status: 401 }));
});

describe("health probes on an auth-on build", () => {
  it("lets GET and HEAD probes through without the cookie gate or the edge limiter", async () => {
    expect([...HEALTH_PROBE_PATHS].sort()).toEqual(["/api/healthz", "/api/readyz"]);
    for (const path of HEALTH_PROBE_PATHS) {
      for (const method of ["GET", "HEAD"]) {
        const response = await middleware(new NextRequest(`https://zenith.test${path}`, { method }));
        expect(response.headers.get("x-middleware-next"), `${method} ${path}`).toBe("1");
        expect(response.status).toBe(200);
        // Platform security headers still apply.
        expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      }
    }
    expect(gate.session).not.toHaveBeenCalled();
    expect(gate.admit).not.toHaveBeenCalled();
  });

  it("keeps every other method and lookalike path behind the gate", async () => {
    for (const [method, path] of [["POST", "/api/healthz"], ["DELETE", "/api/readyz"], ["GET", "/api/healthz/x"], ["GET", "/api/healthzz"], ["GET", "/api/me"]]) {
      gate.admit.mockReturnValueOnce(undefined);
      const response = await middleware(new NextRequest(`https://zenith.test${path}`, { method }));
      expect(response.status, `${method} ${path}`).toBe(401);
    }
    expect(gate.session).toHaveBeenCalledTimes(5);
  });
});
