/**
 * 10 Metrics chart region: one example-data chip, honest marker states, a text
 * alternative, and the radio-group tiles.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MetricsChart, type MetricsChartProps } from "@/app/(product)/p/[slug]/metrics/metrics-chart";
import { MetricTiles } from "@/app/(product)/p/[slug]/metrics/metric-tiles";
import { metricTiles, revisionMarkers } from "@/lib/view/project-views-metrics";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function render(element: ReactElement): HTMLElement {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(element));
  return host;
}

const now = Date.parse("2026-12-15T09:57:00.000Z");
const points = Array.from({ length: 61 }, (_, i) => ({ x: now - (60 - i) * 60_000, y: i < 50 ? 120 : 1800 }));

const base: MetricsChartProps = {
  metric: "latency_p95",
  range: "1h",
  points,
  limit: 1000,
  label: "api response time · p95, the last hour",
  markers: [],
  markerLoad: "ready",
  onRetryMarkers: () => {},
  caption: "95% of requests finished within 1.8 s",
  stubId: "metrics.series",
};

describe("MetricsChart", () => {
  it("carries exactly one example-data chip and a text alternative", () => {
    const el = render(<MetricsChart {...base} />);
    expect(el.querySelectorAll('[data-provenance="example"]')).toHaveLength(1);
    expect(el.querySelector('[data-stub-id="metrics.series"]')).not.toBeNull();
    const svg = el.querySelector('svg[role="img"]')!;
    expect(svg.getAttribute("aria-label")).toBe(base.label);
    expect(el.querySelector("figcaption")?.textContent).toMatch(/61 samples/);
    expect(el.textContent).toContain("95% of requests finished within 1.8 s");
  });

  it("says there was no deployment in the window instead of inventing a marker", () => {
    const el = render(<MetricsChart {...base} />);
    expect(el.textContent).toContain("No deployments in the last hour");
    expect(el.textContent).not.toContain("Revision");
  });

  it("draws a real deployment as a labelled marker", () => {
    const markers = revisionMarkers(
      [{ id: "d2", revisionId: "r2", status: "succeeded", changeSummary: "", endedAt: "2026-12-15T09:41:00.000Z" }],
      [{ id: "r2", number: 2, message: "Scale" }],
      "2026-12-15T09:57:00.000Z",
      "1h"
    );
    const el = render(<MetricsChart {...base} markers={markers} />);
    expect(el.textContent).toContain("Revision 2");
    expect(el.querySelector("figcaption")?.textContent).toContain("Revision 2 at 09:41.");
    expect(el.textContent).not.toContain("No deployments");
  });

  it("keeps the chart when deployments fail to load and offers a retry", () => {
    const onRetry = vi.fn();
    const el = render(<MetricsChart {...base} markerLoad="error" onRetryMarkers={onRetry} />);
    expect(el.querySelector('svg[role="img"]')).not.toBeNull();
    expect(el.textContent).toContain("Couldn’t load deployments");
    const retry = [...el.querySelectorAll("button")].find((b) => b.textContent?.includes("Retry"))!;
    act(() => retry.click());
    expect(onRetry).toHaveBeenCalledOnce();
  });
});

describe("MetricTiles", () => {
  const s = { rps: 1800, p95Ms: 1800, cpuPct: 94, memoryMiB: 430, memoryLimitMiB: 512, measuredAt: "2026-12-15T09:57:00.000Z" };

  it("is a radio group with one tab stop; arrows select the next tile", () => {
    const onSelect = vi.fn();
    const el = render(<MetricTiles label="API metrics" tiles={metricTiles(s)} selected="latency_p95" onSelect={onSelect} />);
    const group = el.querySelector('[role="radiogroup"]')!;
    expect(group.getAttribute("aria-label")).toBe("API metrics");
    const radios = [...el.querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(radios.map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "true", "false", "false"]);
    expect(radios.map((r) => r.tabIndex)).toEqual([-1, 0, -1, -1]);
    act(() => {
      radios[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(onSelect).toHaveBeenLastCalledWith("cpu");
    act(() => radios[3].click());
    expect(onSelect).toHaveBeenLastCalledWith("memory");
    expect(el.textContent).toContain("of 512 MiB");
  });
});
