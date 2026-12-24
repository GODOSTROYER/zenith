import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ViewTabs } from "@/components/shell/view-tabs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const nav = vi.hoisted(() => ({ pathname: "/p/atlas" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
const project = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock("@/components/shell/project-context", () => ({ useProjectDataOptional: () => project.data }));

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  nav.pathname = "/p/atlas";
  project.data = { project: { slug: "atlas" }, selectedEnvId: "staging" };
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const render = () => act(async () => root.render(<ViewTabs />));
const tabs = () => Array.from(host.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Project views"] a'));
const more = () => host.querySelector<HTMLButtonElement>('button[title="More"]')!;
const current = () => tabs().filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.textContent);

describe("project view tabs", () => {
  it("links every view in the selected environment", async () => {
    await render();
    expect(tabs().map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Canvas", "/p/atlas?env=staging"],
      ["Overview", "/p/atlas/overview?env=staging"],
      ["Deploys", "/p/atlas/deploys?env=staging"],
      ["Logs", "/p/atlas/logs?env=staging"],
      ["Metrics", "/p/atlas/metrics?env=staging"],
    ]);
  });

  it.each([
    ["/p/atlas", "Canvas"],
    ["/p/atlas/overview", "Overview"],
    ["/p/atlas/deploys/dep_1", "Deploys"],
    ["/p/atlas/logs", "Logs"],
    ["/p/atlas/metrics", "Metrics"],
  ])("marks the tab of %s as the current page", async (pathname, label) => {
    nav.pathname = pathname;
    await render();
    expect(current()).toEqual([label]);
    expect(more().getAttribute("aria-label")).toBe("More project pages");
  });

  it("selects no tab on a More destination and marks the More button instead", async () => {
    nav.pathname = "/p/atlas/security";
    await render();
    expect(current()).toEqual([]);
    expect(more().getAttribute("aria-label")).toBe("More project pages, current: Security");
    expect(more().className).toContain("bg-signal-dim");
  });

  it("opens the More menu with the More destinations, in the environment, the current one marked", async () => {
    nav.pathname = "/p/atlas/settings/secrets";
    await render();
    more().focus();
    await act(async () => more().click());
    expect(more().getAttribute("aria-expanded")).toBe("true");
    const menu = document.querySelector<HTMLElement>('[role="menu"][aria-label="More project pages"]')!;
    const items = Array.from(menu.querySelectorAll<HTMLAnchorElement>('a[role="menuitem"]'));
    expect(items.map((a) => a.getAttribute("href"))).toEqual([
      "/p/atlas/source?env=staging",
      "/p/atlas/security?env=staging",
      // Activity is the workspace audit log filtered to the project (no env).
      "/workspace/audit?project=atlas",
      "/p/atlas/settings?env=staging",
    ]);
    const marked = items.filter((a) => a.textContent?.includes("Current"));
    expect(marked).toHaveLength(1);
    expect(marked[0].textContent).toContain("Project settings");
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(more().getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(more());
  });

  it("links without an environment when none is selected", async () => {
    project.data = null;
    nav.pathname = "/p/atlas/logs";
    await render();
    expect(tabs()[0].getAttribute("href")).toBe("/p/atlas");
    expect(current()).toEqual(["Logs"]);
  });
});
