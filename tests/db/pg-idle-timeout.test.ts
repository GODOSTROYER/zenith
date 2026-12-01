import { afterEach, expect, it, vi } from "vitest";
import { pgIdleTimeoutSeconds } from "@/lib/db/pg-idle-timeout";

afterEach(() => vi.unstubAllEnvs());

it("outlives the one-minute maintenance pass on a long-lived host", () => {
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("ZENITH_SERVERLESS", "");
  expect(pgIdleTimeoutSeconds()).toBeGreaterThan(60);
});

it.each([["VERCEL", "1"], ["ZENITH_SERVERLESS", "1"]])("gives connections up quickly on serverless (%s)", (name, value) => {
  vi.stubEnv(name, value);
  expect(pgIdleTimeoutSeconds()).toBe(20);
});
