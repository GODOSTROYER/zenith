/**
 * The post-deploy "Estimated running cost" view: the DEPLOYED revision per
 * resource, shared networking and a total that the rows add up to, priced
 * from the catalog for the environment, labelled as an estimate.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deployedCostBreakdown, costChangeRows, pendingChangeCount } from "@/components/cost/running-cost-model";
import { NO_BILLING_DISCLAIMER, SIMULATED_LABEL } from "@/components/cost/cost-provenance";
import { RunningCost } from "@/app/(product)/p/[slug]/observe/running-cost";
import { emptyManifest } from "@/lib/domain/types";
import { AWS, SANDBOX, deployedManifest, pricedChangeset, workingManifest } from "./_cost-fixtures";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("deployedCostBreakdown", () => {
  it("prices the deployed revision, not the working copy, and its rows add up to the server total", () => {
    const changeset = pricedChangeset(AWS);
    const b = deployedCostBreakdown(changeset, deployedManifest)!;
    expect(b.totalUsd).toBe(changeset.cost!.currentMonthlyUsd);
    // worker is deployed (and removed in the working copy); cache is only in the working copy
    expect(b.rows.map((r) => r.id).sort()).toEqual(["db", "web", "worker"]);
    expect(b.rows.find((r) => r.id === "web")!.usd).toBeCloseTo(changeset.cost!.perNodeMonthlyUsd.web - changeset.items.find((i) => i.nodeId === "web")!.costDeltaUsd, 2);
    expect(b.sumUsd).toBeCloseTo(b.totalUsd, 1);
    // The server now sends the deployed revision's own per-node figures, so the breakdown is exact.
    expect(changeset.cost!.deployedPerNodeMonthlyUsd).toBeDefined();
    expect(b.exact).toBe(true);
  });

  it("is exact when nothing is pending", () => {
    const changeset = pricedChangeset(AWS, deployedManifest, deployedManifest);
    const b = deployedCostBreakdown(changeset, deployedManifest)!;
    expect(b.exact).toBe(true);
    expect(b.sumUsd).toBeCloseTo(b.totalUsd, 1);
  });

  it("prefers a deployed breakdown the server sends", () => {
    const changeset = pricedChangeset(AWS);
    changeset.cost = { ...changeset.cost!, deployedPerNodeMonthlyUsd: { web: 1, worker: 2, db: 3 }, deployedSharedMonthlyUsd: 4 } as typeof changeset.cost;
    const b = deployedCostBreakdown(changeset, deployedManifest)!;
    expect(b.rows.map((r) => r.usd)).toEqual([3, 2, 1]);
    expect(b.sharedUsd).toBe(4);
    expect(b.exact).toBe(true);
  });
});

describe("costChangeRows", () => {
  it("lists before → after per resource, shared networking included on a first deploy", () => {
    const changeset = pricedChangeset(AWS, emptyManifest(), workingManifest);
    const rows = costChangeRows(changeset);
    const shared = rows.find((r) => r.name === "Shared networking")!;
    expect(shared.beforeUsd).toBe(0);
    expect(shared.afterUsd).toBe(changeset.cost!.sharedMonthlyUsd);
    const sum = rows.reduce((n, r) => n + r.afterUsd, 0);
    expect(sum).toBeCloseTo(changeset.projectedMonthlyUsd, 1);
    for (const r of rows) expect(r.afterUsd - r.beforeUsd).toBeCloseTo(r.deltaUsd, 2);
  });

  it("does not count the shared-networking line as a pending change", () => {
    const changeset = pricedChangeset(AWS, emptyManifest(), workingManifest);
    expect(changeset.items.some((i) => i.nodeId === "shared-infrastructure")).toBe(true);
    expect(pendingChangeCount(changeset)).toBe(changeset.items.length - 1);
  });
});

describe("<RunningCost>", () => {
  let root: Root;
  let host: HTMLDivElement;
  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("renders per-resource rows that sum to the total, provenance and the no-billing disclaimer", async () => {
    const changeset = pricedChangeset(AWS);
    const breakdown = deployedCostBreakdown(changeset, deployedManifest)!;
    await act(async () => root.render(<RunningCost environmentName="production" deployed revisionNumber={4} breakdown={breakdown} loading={false} />));
    const cells = [...host.querySelectorAll('[data-testid="running-cost-row"] td')].map((td) => Number(td.getAttribute("data-usd")));
    // three resources + shared networking
    expect(cells).toHaveLength(4);
    const total = host.querySelector('[data-testid="running-cost-total"]')!.textContent!;
    expect(Number(total.replace(/[^0-9.]/g, ""))).toBeCloseTo(cells.reduce((a, b) => a + b, 0), 1);
    expect(host.textContent).toContain("Shared networking");
    expect(host.textContent).toContain("Estimated running cost");
    expect(host.textContent).toContain("r4");
    expect(host.textContent).toContain(NO_BILLING_DISCLAIMER);
    expect(host.textContent).toContain("AWS us-east-1 list prices");
    expect(host.textContent).toContain(`catalog ${changeset.cost!.catalogVersion}`);
    expect(host.textContent).toContain(`prices as of ${changeset.cost!.priceDate}`);
    expect(host.textContent).not.toContain(SIMULATED_LABEL);
  });

  it("marks Sandbox figures as simulated, not billed", async () => {
    const changeset = pricedChangeset(SANDBOX);
    const breakdown = deployedCostBreakdown(changeset, deployedManifest)!;
    await act(async () => root.render(<RunningCost environmentName="dev" deployed revisionNumber={1} breakdown={breakdown} loading={false} />));
    expect(host.textContent).toContain(SIMULATED_LABEL);
    expect(host.textContent).toContain(NO_BILLING_DISCLAIMER);
  });

  it("says nothing is running before the first deploy", async () => {
    await act(async () => root.render(<RunningCost environmentName="dev" deployed={false} breakdown={undefined} loading={false} />));
    expect(host.textContent).toContain("Nothing is deployed to dev yet");
    expect(host.querySelector('[data-testid="running-cost-total"]')).toBeNull();
  });
});
