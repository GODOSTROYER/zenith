import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { LatencyChart } from "@/app/(product)/p/[slug]/observe/latency-chart";
import { ReplicaTileRow } from "@/app/(product)/p/[slug]/observe/replica-tiles";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse("2026-12-09T12:00:00.000Z");
const pt = (secondsAgo: number, ms: number) => ({ t: NOW - secondsAgo * 1000, ms });

let root: Root | undefined;
let host: HTMLElement | undefined;
const mount = (el: React.ReactElement) => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(el));
  return host;
};
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = host = undefined;
});

describe("LatencyChart", () => {
  it("says there are no samples instead of drawing a line", () => {
    const h = mount(<LatencyChart now={NOW} series={[{ id: "web", name: "web", points: [] }, { id: "worker", name: "worker", points: [] }]} />);
    expect(h.textContent).toContain("No latency samples yet for web, worker");
    expect(h.querySelector("polyline")).toBeNull();
  });

  it("draws one line per service with samples, an end label each, and flags the empty one", () => {
    const h = mount(
      <LatencyChart
        now={NOW}
        series={[
          { id: "web", name: "web", points: [pt(1800, 40), pt(0, 60)] },
          { id: "worker", name: "worker", points: [pt(900, 30), pt(0, 34)] },
          { id: "cron", name: "cron", points: [] },
        ]}
      />
    );
    expect(h.querySelectorAll("polyline")).toHaveLength(2);
    expect(h.textContent).toContain("60 ms");
    expect(h.textContent).toContain("34 ms");
    expect(h.textContent).toContain("30 min ago");
    expect(h.querySelector("li:last-child")?.textContent).toContain("no samples");
  });
});

describe("ReplicaTileRow", () => {
  it("draws N of M tiles and no per-replica names", () => {
    const h = mount(<ReplicaTileRow name="web" ready={1} desired={3} />);
    expect(h.textContent).toContain("1 of 3 ready");
    const tiles = [...h.querySelectorAll("li[role=img]")].map((n) => n.getAttribute("aria-label"));
    expect(tiles).toEqual(["Replica 1 of 3: ready", "Replica 2 of 3: not ready", "Replica 3 of 3: not ready"]);
  });
});
