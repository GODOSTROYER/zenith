/**
 * The deploy review shows cost per resource and in total, now → after, with
 * provenance, and marks Sandbox/LocalStack figures "Simulated: not billed".
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Changeset } from "@/lib/domain/types";
import { emptyManifest } from "@/lib/domain/types";
import { ChangesReview } from "@/components/deploy/changes-review";
import { SIMULATED_LABEL, FLAT_FALLBACK_LABEL } from "@/components/cost/cost-provenance";
import { fmtUsd } from "@/lib/format";
import { AWS, SANDBOX, pricedChangeset, workingManifest } from "./_cost-fixtures";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("next/dynamic", () => ({ default: () => function Rehearsal() { return <div>rehearsal</div>; } }));
vi.mock("@/lib/client/api", () => ({
  api: () => new Promise(() => {}),
  planAction: () => new Promise(() => {}),
  executeAction: vi.fn(),
  useJson: () => ({ data: undefined, error: undefined, refresh: () => {} }),
  ApiError: class extends Error {},
}));
vi.mock("@/components/ui/toast", () => ({ useToasts: () => ({ push: () => {} }) }));
vi.mock("@/components/shell/project-context", () => ({
  useProjectData: () => ({
    project: { id: "p1", workingManifest },
    selectedEnv: { id: "e1", name: "dev", class: "staging", connectionId: "c1", policies: { approvalRequired: false } },
    selectedEnvId: "e1",
    workingIssues: [],
    refresh: () => {},
  }),
}));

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

const render = (changeset: Changeset) => act(async () => root.render(<ChangesReview changeset={changeset} onDeployed={() => {}} />));

describe("deploy review cost", () => {
  it("shows the simulated chip for a simulated environment's figures", async () => {
    await render(pricedChangeset(SANDBOX));
    expect(host.textContent).toContain(SIMULATED_LABEL);
  });

  it("does not claim simulation for a real cloud", async () => {
    await render(pricedChangeset(AWS));
    expect(host.textContent).not.toContain(SIMULATED_LABEL);
  });

  it("shows now → after for the total, with catalog provenance", async () => {
    const cs = pricedChangeset(AWS);
    await render(cs);
    const total = host.querySelector('[data-testid="cost-total"]')!.textContent!;
    expect(total).toContain(`now ${fmtUsd(cs.cost!.currentMonthlyUsd)}`);
    expect(total).toContain(`after ${fmtUsd(cs.projectedMonthlyUsd)}`);
    expect(host.textContent).toContain(`catalog ${cs.cost!.catalogVersion}`);
    expect(host.textContent).toContain(`prices as of ${cs.cost!.priceDate}`);
    expect(host.textContent).toContain("AWS us-east-1");
  });

  it("lists each changed resource's before, after and delta", async () => {
    const cs = pricedChangeset(AWS);
    await render(cs);
    const table = host.querySelector('section[aria-label="Cost by resource"] table')!;
    const rows = [...table.querySelectorAll("tbody tr")].map((tr) => tr.textContent ?? "");
    expect(rows).toHaveLength(3);
    const web = rows.find((r) => r.startsWith("web"))!;
    expect(web).toContain(fmtUsd(cs.cost!.perNodeMonthlyUsd.web));
    expect(web).toContain(fmtUsd(cs.items.find((i) => i.nodeId === "web")!.costDeltaUsd, { sign: true }));
    const worker = rows.find((r) => r.startsWith("worker"))!;
    expect(worker).toContain("removed");
    const foot = table.querySelector("tfoot")!.textContent!;
    expect(foot).toContain(fmtUsd(cs.cost!.currentMonthlyUsd));
    expect(foot).toContain(fmtUsd(cs.projectedMonthlyUsd));
  });

  it("renders shared networking as a cost line, not an inspectable map node", async () => {
    const cs = pricedChangeset(AWS, emptyManifest(), workingManifest);
    await render(cs);
    const rows = [...host.querySelectorAll('section[aria-label="Cost by resource"] tbody tr')].map((tr) => tr.textContent ?? "");
    expect(rows.some((r) => r.startsWith("Shared networking"))).toBe(true);
    expect(host.querySelector('button[aria-label="Inspect Shared networking"]')).toBeNull();
    expect(host.querySelector('button[aria-label="Inspect web"]')).not.toBeNull();
  });

  it("labels a flat-rate fallback", async () => {
    const cs = pricedChangeset(AWS);
    cs.cost = { ...cs.cost!, basis: "flat_fallback", label: "Rough flat-rate estimate (not provider-specific): the price catalog has no Hetzner prices." };
    await render(cs);
    expect(host.textContent).toContain(FLAT_FALLBACK_LABEL);
    expect(host.textContent).toContain("the price catalog has no Hetzner prices");
  });
});
