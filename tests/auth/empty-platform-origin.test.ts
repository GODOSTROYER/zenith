/**
 * Integration item 9 (found on fix/github-connect): an EMPTY ZENITH_PLATFORM_ORIGIN must count as unset.
 * With `??` a blank `ZENITH_PLATFORM_ORIGIN=` line read as "configured but malformed", which refused every
 * browser mutation (waitlist sameOrigin), MFA step-up (requireStepUp) and public-origin redirects.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { configuredOriginSetting, publicOrigin } from "@/lib/auth/public-origin";
import { sameOrigin } from "@/lib/waitlist/http";

const saved = { platform: process.env.ZENITH_PLATFORM_ORIGIN, agent: process.env.ZENITH_AGENT_ORIGIN };
beforeEach(() => { delete process.env.ZENITH_PLATFORM_ORIGIN; delete process.env.ZENITH_AGENT_ORIGIN; });
afterEach(() => {
  vi.unstubAllEnvs();
  if (saved.platform === undefined) delete process.env.ZENITH_PLATFORM_ORIGIN; else process.env.ZENITH_PLATFORM_ORIGIN = saved.platform;
  if (saved.agent === undefined) delete process.env.ZENITH_AGENT_ORIGIN; else process.env.ZENITH_AGENT_ORIGIN = saved.agent;
});

const post = (origin = "https://zenith.test") => new NextRequest("https://zenith.test/api/waitlist", { method: "POST", headers: { origin, "sec-fetch-site": "same-origin" } });

describe("configuredOriginSetting", () => {
  it("treats empty and whitespace values as unset and falls through to ZENITH_AGENT_ORIGIN", () => {
    for (const blank of ["", " ", "\t\n"]) {
      expect(configuredOriginSetting({ ZENITH_PLATFORM_ORIGIN: blank })).toBeUndefined();
      expect(configuredOriginSetting({ ZENITH_PLATFORM_ORIGIN: blank, ZENITH_AGENT_ORIGIN: "https://agent.test" })).toBe("https://agent.test");
    }
    expect(configuredOriginSetting({ ZENITH_PLATFORM_ORIGIN: " https://zenith.example.com " })).toBe("https://zenith.example.com");
    expect(configuredOriginSetting({ ZENITH_PLATFORM_ORIGIN: "https://p.test", ZENITH_AGENT_ORIGIN: "https://a.test" })).toBe("https://p.test");
    expect(configuredOriginSetting({})).toBeUndefined();
  });
});

describe("consumers", () => {
  it("publicOrigin uses the request origin when the setting is blank", () => {
    process.env.ZENITH_PLATFORM_ORIGIN = "";
    expect(publicOrigin(new NextRequest("https://zenith.test/login"))).toBe("https://zenith.test");
    process.env.ZENITH_PLATFORM_ORIGIN = "https://public.test";
    expect(publicOrigin(new NextRequest("https://zenith.test/login"))).toBe("https://public.test");
  });

  it("waitlist sameOrigin accepts a same-origin request when the setting is blank, and still refuses a malformed one", () => {
    process.env.ZENITH_PLATFORM_ORIGIN = "";
    expect(() => sameOrigin(post())).not.toThrow();
    expect(() => sameOrigin(post("https://evil.test"))).toThrow();
    process.env.ZENITH_PLATFORM_ORIGIN = "not a url";
    expect(() => sameOrigin(post())).toThrow();
  });

  it("requireStepUp's origin check treats a blank setting as unset (it then reaches the identity check, not the origin refusal)", async () => {
    vi.resetModules();
    vi.doMock("@/lib/supabase/env", async (orig) => ({ ...(await orig<typeof import("@/lib/supabase/env")>()), isSupabaseConfigured: () => false }));
    const { requireStepUp } = await import("@/lib/auth/mfa");
    const req = new NextRequest("https://zenith.test/api/actions/x", { method: "POST", headers: { origin: "https://zenith.test", "sec-fetch-site": "same-origin" } });
    process.env.ZENITH_PLATFORM_ORIGIN = "";
    // Past the origin gate: the unconfigured identity provider answers 503 policy_unavailable.
    await expect(requireStepUp(req, { subject: "u" })).rejects.toMatchObject({ status: 503 });
    process.env.ZENITH_PLATFORM_ORIGIN = "::malformed::";
    // A malformed (non-blank) origin still refuses at the origin gate.
    await expect(requireStepUp(req, { subject: "u" })).rejects.toMatchObject({ status: 403 });
    vi.doUnmock("@/lib/supabase/env");
  });
});
