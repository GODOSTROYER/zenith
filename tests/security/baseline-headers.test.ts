import { describe, expect, it } from "vitest";
import nextConfig, { BASELINE_SECURITY_HEADERS } from "../../next.config";
import { GATEWAY_SECURITY_HEADERS } from "@/lib/hosted/gateway/guard";
import { providerChipLabel } from "@/components/screens/onboarding/step-provider";

describe("baseline security headers", () => {
  it("applies anti-framing, nosniff and permissions policy to every path", async () => {
    const rules = await nextConfig.headers!();
    const all = rules.find((r) => r.source === "/:path*");
    expect(all).toBeDefined();
    const byKey = Object.fromEntries(all!.headers.map((h) => [h.key.toLowerCase(), h.value]));
    expect(byKey["x-frame-options"]).toBe("DENY");
    expect(byKey["x-content-type-options"]).toBe("nosniff");
    expect(byKey["permissions-policy"]).toContain("camera=()");
  });

  it("never disagrees with the hosted gateway on a header both set", () => {
    for (const { key, value } of BASELINE_SECURITY_HEADERS) {
      const gateway = GATEWAY_SECURITY_HEADERS[key.toLowerCase()];
      expect(gateway, key).toBe(value);
    }
  });
});

describe("onboarding provider chip", () => {
  it("labels only LocalStack as a local emulator", () => {
    expect(providerChipLabel("localstack")).toBe("Local emulator");
    expect(providerChipLabel("zenith")).toBe("Managed by Zenith");
    expect(providerChipLabel("sandbox")).toBe("Simulation");
    expect(providerChipLabel("aws")).toBe("Preview · no apply");
  });
});
