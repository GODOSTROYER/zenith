import { describe, expect, it } from "vitest";
import {
  axisFormatter,
  metricCaption,
  metricTiles,
  noMarkersText,
  parseMetricsState,
  revisionMarkers,
  serializeMetricsState,
  type DeploymentLike,
} from "@/lib/view/project-views-metrics";

const p = (q: string) => new URLSearchParams(q);
const SERVICES = ["svc-web", "svc-api"];

describe("metrics URL state", () => {
  it("reads valid values", () => {
    expect(parseMetricsState(p("service=svc-web&range=24h&metric=cpu"), SERVICES, "svc-api")).toEqual({
      service: "svc-web",
      range: "24h",
      metric: "cpu",
    });
  });

  it("falls back to the primary service, 1 hour and p95 for missing or invalid values", () => {
    expect(parseMetricsState(p(""), SERVICES, "svc-api")).toEqual({ service: "svc-api", range: "1h", metric: "latency_p95" });
    expect(parseMetricsState(p("service=nope&range=7d&metric=errors"), SERVICES, "svc-api")).toEqual({
      service: "svc-api",
      range: "1h",
      metric: "latency_p95",
    });
    expect(parseMetricsState(p("service=x"), SERVICES, "gone").service).toBe("svc-web");
    expect(parseMetricsState(p("service=x"), [], undefined).service).toBeUndefined();
  });

  it("writes non-default values, drops defaults and keeps env and other params", () => {
    expect(
      serializeMetricsState({ service: "svc-web", range: "24h", metric: "rps" }, "env=env-staging&x=1", "svc-api")
    ).toBe("env=env-staging&x=1&service=svc-web&range=24h&metric=rps");
    expect(
      serializeMetricsState({ service: "svc-api", range: "1h", metric: "latency_p95" }, "env=e&service=svc-web&range=24h&metric=cpu", "svc-api")
    ).toBe("env=e");
  });

  it("round-trips", () => {
    const state = { service: "svc-web", range: "24h", metric: "memory" } as const;
    expect(parseMetricsState(p(serializeMetricsState(state, "", "svc-api")), SERVICES, "svc-api")).toEqual(state);
  });
});

describe("revisionMarkers", () => {
  const now = "2026-12-15T09:57:00.000Z";
  const revisions = [
    { id: "r2", number: 2, message: "Scaled the API from 1 to 3 instances" },
    { id: "r1", number: 1, message: "First" },
  ];
  const dep = (id: string, endedAt: string | undefined, status = "succeeded", revisionId = "r2"): DeploymentLike => ({
    id,
    revisionId,
    status,
    changeSummary: "1 updated",
    endedAt,
  });

  it("keeps succeeded deployments that ended inside the window, oldest first, labelled with the revision number", () => {
    const out = revisionMarkers(
      [
        dep("d-late", "2026-12-15T09:41:00.000Z"),
        dep("d-early", "2026-12-15T09:10:00.000Z", "succeeded", "r1"),
        dep("d-failed", "2026-12-15T09:30:00.000Z", "failed"),
        dep("d-old", "2026-12-15T08:56:00.000Z"),
        dep("d-future", "2026-12-15T09:58:00.000Z"),
        dep("d-running", undefined, "applying"),
      ],
      revisions,
      now,
      "1h"
    );
    expect(out.map((m) => m.deploymentId)).toEqual(["d-early", "d-late"]);
    expect(out[1]).toMatchObject({
      label: "Revision 2",
      revisionNumber: 2,
      summary: "Scaled the API from 1 to 3 instances",
      x: Date.parse("2026-12-15T09:41:00.000Z"),
    });
  });

  it("widens with the 24 hour range and never invents a marker", () => {
    const old = [dep("d-old", "2026-12-15T02:00:00.000Z")];
    expect(revisionMarkers(old, revisions, now, "1h")).toEqual([]);
    expect(revisionMarkers(old, revisions, now, "24h")).toHaveLength(1);
    expect(revisionMarkers([], revisions, now, "24h")).toEqual([]);
    expect(noMarkersText("1h")).toBe("No deployments in the last hour");
    expect(noMarkersText("24h")).toBe("No deployments in the last 24 hours");
  });

  it("falls back to the change summary when the revision is unknown", () => {
    const [m] = revisionMarkers([dep("d", "2026-12-15T09:50:00.000Z", "succeeded", "r9")], revisions, now, "1h");
    expect(m).toMatchObject({ label: "Deployment", revisionNumber: undefined, summary: "1 updated" });
  });
});

describe("captions and tiles", () => {
  const s = { rps: 1800, p95Ms: 1800, cpuPct: 94, memoryMiB: 430, memoryLimitMiB: 512, measuredAt: "2026-12-15T09:57:00.000Z" };

  it("says one short true sentence per metric", () => {
    expect(metricCaption("latency_p95", s)).toBe("95% of requests finished within 1.8 s");
    expect(metricCaption("rps", s)).toBe("1,800 requests per second at 09:57 UTC");
    expect(metricCaption("cpu", s)).toBe("94% of CPU in use across instances at 09:57 UTC");
    expect(metricCaption("memory", s)).toBe("430 MiB of 512 MiB memory in use per instance at 09:57 UTC");
  });

  it("lists the four tiles in design order, memory with its limit", () => {
    expect(metricTiles(s)).toEqual([
      { metric: "rps", label: "Requests / s", value: "1,800" },
      { metric: "latency_p95", label: "Response time · p95", value: "1.8 s" },
      { metric: "cpu", label: "CPU", value: "94%" },
      { metric: "memory", label: "Memory", value: "430 MiB", meta: "of 512 MiB" },
    ]);
  });

  it("reads the response-time axis in seconds once it passes 1 s", () => {
    const f = axisFormatter("latency_p95", 2000);
    expect([0, 500, 1500, 2000].map(f)).toEqual(["0 ms", "0.5 s", "1.5 s", "2 s"]);
    expect(axisFormatter("latency_p95", 400)(250)).toBe("250 ms");
  });
});
