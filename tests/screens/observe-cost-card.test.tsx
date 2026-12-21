/** M4: the Observe cost card's "Largest costs" reads the deployed revision, priced for the environment. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Revision } from "@/lib/domain/types";
import { CostCard } from "@/app/(product)/p/[slug]/observe/cost-card";
import { deployedCostBreakdown } from "@/components/cost/running-cost-model";
import { SIMULATED_LABEL } from "@/components/cost/cost-provenance";
import { fmtUsd } from "@/lib/format";
import { AWS, SANDBOX, deployedManifest, pricedChangeset, workingManifest } from "./_cost-fixtures";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@/lib/client/api", () => ({ api: vi.fn() }));

const running: Revision = { id: "r3", projectId: "p1", number: 3, manifest: deployedManifest, message: "", author: { type: "user", id: "u", name: "U" }, createdAt: "2026-10-01T00:00:00.000Z" };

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

const render = async (target = AWS) => {
  const changeset = pricedChangeset(target);
  await act(async () => root.render(
    <CostCard working={workingManifest} changeset={changeset} breakdown={deployedCostBreakdown(changeset, running.manifest)} running={running} revisions={[]} budget={undefined} environmentName="production" deployed runningLoading={false} />
  ));
  return changeset;
};

describe("observe cost card", () => {
  it("lists the largest costs of the deployed revision, not the working copy", async () => {
    await render();
    const section = host.textContent ?? "";
    expect(section).toContain("Largest costs · deployed r3");
    // worker is deployed (removed in the working copy); cache exists only in the working copy
    expect(section).toContain("worker · service · worker");
    expect(section).not.toContain("cache · resource");
  });

  it("headlines the catalog figure for what runs now and the working-copy change", async () => {
    const cs = await render();
    expect(host.textContent).toContain(fmtUsd(cs.cost!.currentMonthlyUsd));
    expect(host.textContent).toContain(fmtUsd(cs.projectedMonthlyUsd));
    expect(host.textContent).toContain(`catalog ${cs.cost!.catalogVersion}`);
    expect(host.textContent).not.toContain(SIMULATED_LABEL);
  });

  it("marks a Sandbox environment's figures as simulated", async () => {
    await render(SANDBOX);
    expect(host.textContent).toContain(SIMULATED_LABEL);
  });
});
