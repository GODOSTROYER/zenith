/**
 * 07 Overview — the stat strip carries exactly one example-data chip (not one
 * per tile), and the not-deployed environment says so with a next step.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { OverviewNotDeployed, OverviewServicesTable, OverviewStatStrip } from "@/app/(product)/p/[slug]/overview/overview-parts";

vi.mock("next/link", () => ({
  default: ({ children, ...props }: React.ComponentProps<"a">) => <a {...props}>{children}</a>,
}));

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

const tile = (key: string, label: string, value: string) => ({
  key,
  label,
  phoneLabel: label,
  value,
  points: [1, 3, 2, 5],
  trend: "last hour, 1 to 5",
});

describe("07 overview parts", () => {
  it("renders one example-data chip for the whole stat strip", () => {
    const el = render(
      <OverviewStatStrip
        stubId="metrics.current"
        tiles={[tile("rps", "API requests / s", "1,800"), tile("latency_p95", "API response time · p95", "1.8 s"), tile("cpu", "API CPU", "94%")]}
      />
    );
    expect(el.querySelectorAll('[data-provenance="example"]')).toHaveLength(1);
    expect(el.textContent).toContain("API requests / s");
    expect(el.textContent).toContain("1.8 s");
  });

  it("says plainly when nothing is deployed and offers the next step", () => {
    const el = render(<OverviewNotDeployed envName="production" deploysHref="/p/atlas/deploys?env=env-prod" canvasHref="/p/atlas?env=env-prod" />);
    expect(el.textContent).toContain("No release recorded in production");
    const links = [...el.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(links).toEqual(["/p/atlas/deploys?env=env-prod", "/p/atlas?env=env-prod"]);
  });

  it("links every service row to its panel and marks simulated health once", () => {
    const el = render(
      <OverviewServicesTable
        rows={[
          { id: "web", name: "web", nodeType: "service", mark: "web", role: "Website", address: { text: "atlas.zenith.app", simulated: false }, instances: 2, costUsd: 12, costLabel: "$12" },
          { id: "pg", name: "Postgres", nodeType: "resource", mark: "postgres", role: "Database", address: null, instances: 1, costUsd: 18, costLabel: "$18" },
        ]}
        statuses={{
          web: { state: "online", label: "Online", tone: "ok", simulated: true },
          pg: { state: "online", label: "Online", tone: "ok", simulated: true },
        }}
        healthRead={{state:"simulated",generatedAt:"2026-11-10T09:20:00.000Z",samples:{web:{state:"ok",ready:2,desired:2}}}}
        rowHref={(id) => `/p/atlas?panel=service&service=${id}`}
        simulated
        priced
      />
    );
    expect(el.querySelector("table")).not.toBeNull();
    expect([...el.querySelectorAll("tbody a")].map((a) => a.getAttribute("href"))).toEqual([
      "/p/atlas?panel=service&service=web",
      "/p/atlas?panel=service&service=pg",
    ]);
    expect(el.textContent?.match(/simulated/gi)).toHaveLength(1);
    expect(el.textContent).not.toContain("Slow");
  });
});
