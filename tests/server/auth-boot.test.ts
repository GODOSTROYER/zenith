/**
 * D1 boot check: a production server with no identity provider and no explicit
 * demo flag refuses to start; a production demo starts with a loud warning.
 */
import { describe, expect, it, vi } from "vitest";
import { authBootVerdict, enforceAuthBoot, type AuthBootInput } from "@/lib/server/auth-boot";

const input = (over: Partial<AuthBootInput>): AuthBootInput => ({
  nodeEnv: "production",
  supabaseConfigured: false,
  demoFlag: undefined,
  ...over,
});

const effects = () => ({
  error: vi.fn(),
  warn: vi.fn(),
  exit: vi.fn((code: number) => {
    throw new Error(`exit ${code}`);
  }) as unknown as (code: number) => never,
});

describe("authBootVerdict", () => {
  it.each([undefined, "", "0", "true", "yes"])(
    "refuses production with no keys and ZENITH_DEMO_MODE=%j",
    (demoFlag) => {
      const verdict = authBootVerdict(input({ demoFlag }));
      expect(verdict.kind).toBe("fatal");
      if (verdict.kind !== "fatal") return;
      expect(verdict.error).toMatch(/REFUSING TO START/);
      expect(verdict.error).toMatch(/NEXT_PUBLIC_SUPABASE_URL/);
      expect(verdict.error).toMatch(/ZENITH_DEMO_MODE=1/);
    }
  );

  it("starts a production demo with a loud multi-line warning", () => {
    const verdict = authBootVerdict(input({ demoFlag: "1" }));
    expect(verdict).toMatchObject({ kind: "ok", mode: "demo" });
    if (verdict.kind !== "ok") return;
    expect(verdict.warning!.split("\n").length).toBeGreaterThan(5);
    expect(verdict.warning).toMatch(/WARNING/);
    expect(verdict.warning).toMatch(/EVERY VISITOR/);
    expect(verdict.warning).toMatch(/NOT FOR PRODUCTION/);
  });

  it("starts with keys, and says the demo flag is ignored when both are set", () => {
    expect(authBootVerdict(input({ supabaseConfigured: true }))).toEqual({ kind: "ok", mode: "supabase" });
    const both = authBootVerdict(input({ supabaseConfigured: true, demoFlag: "1" }));
    expect(both).toMatchObject({ kind: "ok", mode: "supabase" });
    expect(both.kind === "ok" && both.warning).toMatch(/ignored/);
  });

  it("keeps a development server up but says every request will be refused", () => {
    const verdict = authBootVerdict(input({ nodeEnv: "development" }));
    expect(verdict).toMatchObject({ kind: "ok", mode: "unconfigured" });
    expect(verdict.kind === "ok" && verdict.warning).toMatch(/503/);
    expect(authBootVerdict(input({ nodeEnv: "development", demoFlag: "1" }))).toMatchObject({ kind: "ok", mode: "demo" });
  });

  it("treats test as implicit demo unless ZENITH_DEMO_MODE=0", () => {
    expect(authBootVerdict(input({ nodeEnv: "test" }))).toMatchObject({ kind: "ok", mode: "demo" });
    expect(authBootVerdict(input({ nodeEnv: "test", demoFlag: "0" }))).toMatchObject({ kind: "ok", mode: "unconfigured" });
  });
});

describe("enforceAuthBoot", () => {
  it("logs the reason and exits 1 on a fatal verdict", () => {
    const fx = effects();
    expect(() => enforceAuthBoot(input({}), fx)).toThrow("exit 1");
    expect(fx.error).toHaveBeenCalledWith(expect.stringMatching(/REFUSING TO START/));
    expect(fx.exit).toHaveBeenCalledWith(1);
  });

  it("warns without exiting in production demo mode", () => {
    const fx = effects();
    expect(enforceAuthBoot(input({ demoFlag: "1" }), fx)).toMatchObject({ kind: "ok", mode: "demo" });
    expect(fx.warn).toHaveBeenCalledWith(expect.stringMatching(/DEMO MODE/));
    expect(fx.exit).not.toHaveBeenCalled();
  });

  it("is silent with keys", () => {
    const fx = effects();
    enforceAuthBoot(input({ supabaseConfigured: true }), fx);
    expect(fx.warn).not.toHaveBeenCalled();
    expect(fx.error).not.toHaveBeenCalled();
  });
});

describe("instrumentation register()", () => {
  it("runs the check on the Node runtime only, and never during next build", async () => {
    const { register } = await import("@/instrumentation");
    const exit = vi.spyOn(process, "exit").mockImplementation(((code: number) => {
      throw new Error(`exit ${code}`);
    }) as never);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("ZENITH_DEMO_MODE", "");
      vi.stubEnv("NEXT_RUNTIME", "edge");
      await expect(register()).resolves.toBeUndefined();
      vi.stubEnv("NEXT_RUNTIME", "nodejs");
      vi.stubEnv("NEXT_PHASE", "phase-production-build");
      await expect(register()).resolves.toBeUndefined();
      vi.stubEnv("NEXT_PHASE", "phase-production-server");
      await expect(register()).rejects.toThrow("exit 1");
      expect(error).toHaveBeenCalledWith(expect.stringMatching(/REFUSING TO START/));
    } finally {
      vi.unstubAllEnvs();
      exit.mockRestore();
      error.mockRestore();
    }
  });
});
