/**
 * "Est. $65/mo" in the project toolbar — the stand-in for the old compact
 * context summary (UI-4). What is pinned: the pill names the cost, the
 * environment and the pending count for assistive technology; its popover keeps
 * the estimate's provenance (est. wording, Simulated, flat-rate fallback) and
 * leads through to the pending changes rather than only counting them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { CostPill } from "@/components/shell/project-toolbar";
import { FLAT_FALLBACK_LABEL, NO_BILLING_DISCLAIMER } from "@/components/cost/cost-provenance";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("next/navigation", () => ({ usePathname: () => "/p/atlas", useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const project = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock("@/components/shell/project-context", () => ({
  useProjectData: () => project.data,
  useProjectDataOptional: () => project.data,
}));

const item = (nodeId: string) => ({ nodeId, nodeType: "service", op: "update" });
function setProject(changeset: Record<string, unknown> | undefined, envName = "Production") {
  project.data = {
    project: { id: "p1", slug: "atlas", name: "Atlas" },
    selectedEnvId: "prod",
    selectedEnv: { id: "prod", name: envName, class: "production" },
    changesets: changeset ? { prod: { items: [], projectedMonthlyUsd: 65, ...changeset } } : {},
  };
}

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  setProject({});
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const trigger = () => host.querySelector<HTMLButtonElement>('[data-tour="cost"]')!;
async function open() {
  await act(async () => root.render(<CostPill />));
  const button = trigger();
  button.focus();
  await act(async () => button.click());
  return document.querySelector<HTMLElement>('[role="dialog"][aria-label="Estimated monthly cost"]')!;
}

describe("the cost pill", () => {
  it("names the estimate, the environment and the pending count", async () => {
    setProject({ items: [item("api"), item("web"), item("db")] });
    await act(async () => root.render(<CostPill />));
    expect(trigger().getAttribute("aria-label")).toBe("Estimated $65/mo for Production, 3 pending changes");
    expect(trigger().textContent).toBe("Est.$65/mo");
  });

  it("says nothing about pending changes when nothing waits, and is singular for one", async () => {
    await act(async () => root.render(<CostPill />));
    expect(trigger().getAttribute("aria-label")).toBe("Estimated $65/mo for Production");
    setProject({ items: [item("api")] });
    await act(async () => root.render(<CostPill />));
    expect(trigger().getAttribute("aria-label")).toBe("Estimated $65/mo for Production, 1 pending change");
  });

  it("shows a dash before the changeset has arrived", async () => {
    setProject(undefined);
    await act(async () => root.render(<CostPill />));
    expect(trigger().textContent).toContain("—");
  });

  it("opens from the keyboard and leads to the pending changes, keeping the environment", async () => {
    setProject({ items: [item("api"), item("web")] });
    const panel = await open();
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(panel.textContent).toContain("$65/mo est. — the monthly list-price estimate of the working configuration in Production.");
    expect(panel.textContent).toContain(NO_BILLING_DISCLAIMER);
    const link = Array.from(panel.querySelectorAll<HTMLAnchorElement>("a")).find((a) => a.textContent?.startsWith("Review"))!;
    expect(link.textContent).toBe("Review 2 pending changes →");
    expect(link.getAttribute("href")).toBe("/p/atlas?env=prod&panel=review");
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger());
  });

  it("says so plainly, naming the environment, when nothing is waiting to deploy", async () => {
    setProject({}, "Development");
    const panel = await open();
    expect(panel.textContent).toContain("Nothing is waiting to deploy to Development.");
    expect(panel.querySelector("a")).toBeNull();
  });

  it("labels a simulated estimate on the pill and in the popover", async () => {
    setProject({ cost: { simulated: true, basis: "list_price", label: "Sandbox list prices" } });
    await act(async () => root.render(<CostPill />));
    expect(trigger().textContent).toContain("Simulated");
    expect(trigger().getAttribute("aria-label")).toBe("Estimated $65/mo for Production, simulated");
    await act(async () => trigger().click());
    const panel = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Estimated monthly cost"]')!;
    expect(panel.textContent).toContain("Simulated: nothing is billed.");
    expect(panel.textContent).toContain("Sandbox list prices");
  });

  it("flags a flat-rate fallback estimate", async () => {
    setProject({ cost: { basis: "flat_fallback", label: "No price list for this region" } });
    const panel = await open();
    expect(panel.textContent).toContain(`${FLAT_FALLBACK_LABEL}.`);
    expect(trigger().textContent).not.toContain("Simulated");
  });
});
