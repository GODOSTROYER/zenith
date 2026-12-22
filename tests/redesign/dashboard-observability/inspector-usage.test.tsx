import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { UsageReadings } from "@/components/panels/service/usage-readings";
import type { DashboardReading, ObservationState } from "@/lib/view/dashboard-observability";

const mock = vi.hoisted(() => ({
  useDashboardMetric: vi.fn(),
  state: "unconfigured" as ObservationState,
  signals: {} as { cpu?: DashboardReading; memory?: DashboardReading },
}));
vi.mock("@/lib/client/dashboard-observability", () => ({ useDashboardMetric: mock.useDashboardMetric }));
const render = (revisionId: string | undefined, memoryOnly = false) => renderToStaticMarkup(
  <UsageReadings environmentId="env-a" revisionId={revisionId} serviceId="api" memoryOnly={memoryOnly}/>,
);
beforeEach(() => {
  mock.state = "unconfigured"; mock.signals = {};
  mock.useDashboardMetric.mockReset().mockImplementation(() => ({ state: mock.state, signals: mock.signals }));
});

describe("inspector service usage", () => {
  it("never shows sample or zero-filled CPU and memory when no telemetry is configured", () => {
    const output = render("rev-a");
    expect(mock.useDashboardMetric).toHaveBeenCalledWith("env-a", "api", "15m", "rev-a");
    expect(output).toContain("No telemetry source connected.");
    expect(output).toContain("—");
    expect(output).not.toMatch(/\d+(%| MiB)|Example data/);
  });

  it("labels a real zero fixture reading; a missing or stale signal never borrows it", () => {
    mock.state = "fresh";
    mock.signals = { cpu: { state: "fresh", at: "2026-01-01T00:00:00Z", value: 0, points: [] }, memory: { state: "stale" } };
    const output = render("rev-a");
    expect(output).toContain("0%"); expect(output).toContain("Local fixture · not live"); expect(output).toContain("Telemetry is stale");
    expect(render("rev-a", true)).not.toContain("0%");
  });

  it("does not request telemetry for a draft without a deployed revision", () => {
    expect(render(undefined)).toContain("No deployed revision.");
    expect(mock.useDashboardMetric).toHaveBeenCalledWith(undefined, "api", "15m", undefined);
  });
});
