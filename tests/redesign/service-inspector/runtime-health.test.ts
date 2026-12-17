import { describe, expect, it } from "vitest";
import { healthProbeSettings } from "@/lib/view/health-probe-settings";
const web = { kind: "web", port: 3000, healthPath: "/health", ownership: "managed" } as const;

describe("provider settings (not fake live results)", () => {
  it("distinguishes bridge and export ALB timing", () => {
    const base = { service: web, provider: "aws", routed: true };
    expect(healthProbeSettings({ ...base, awsMode: "bridge" }).checks[0]).toMatchObject({ accepts: "200–399", intervalSec: 15, timeoutSec: 5, initialDelaySec: 60 });
    expect(healthProbeSettings({ ...base, awsMode: "export" }).checks[0]).toMatchObject({ intervalSec: 30 });
    expect(healthProbeSettings({ ...base, routed: false }).checks).toEqual([]);
  });
  it("uses the selected Kubernetes workload's settings and does not substitute HTTP when it has no path", () => {
    const show = (healthPath?: string) => healthProbeSettings({ provider: "zenith", routed: true, service: { ...web, healthPath } }).checks;
    expect(show()).toEqual([{ label: "Readiness", transport: "TCP", port: 3000, intervalSec: 10, failureThreshold: 3 }]);
    expect(show("/health").map(p => [p.label, p.intervalSec, p.path])).toEqual([["Startup", 5, "/health"], ["Readiness", 10, "/health"], ["Liveness", 20, "/health"]]);
  });
  it("labels simulation without reporting timing or HTTP outcomes", () => {
    expect(healthProbeSettings({ service: web, provider: "sandbox", routed: true })).toMatchObject({ label: "Simulated environment", checks: [] });
    expect(healthProbeSettings({ service: web, provider: "unknown", routed: true }).checks).toEqual([]);
  });
});
