import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { V2Body } from "@/app/_landing/v2/v2-body";

let root: Root;
let host: HTMLDivElement;
const render = (href = "/waitlist", signedIn = false, waitlistIntakeEnabled = false) =>
  act(() => root.render(<V2Body href={href} signedIn={signedIn} waitlistIntakeEnabled={waitlistIntakeEnabled} />));
const links = () => [...host.querySelectorAll<HTMLAnchorElement>("[data-waitlist-trigger]")];

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener() {} }));
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("redesigned public landing body", () => {
  it("renders all homepage sections, the example download, and waitlist links", () => {
    render();
    expect([...host.querySelectorAll("section[id]")].map(section => section.id)).toEqual([
      "problem", "overview", "plan-first", "navigator", "observe", "cloud", "export", "pricing",
    ]);
    expect(links()).toHaveLength(5);
    expect(links().every(link => link.textContent?.trim() === "Check early access")).toBe(true);
    expect(host.querySelector("#observe")?.textContent).toContain("does not show a live environment");
    expect(links().every(link => link.getAttribute("href") === "/waitlist")).toBe(true);
    expect(host.querySelector("#pricing")?.textContent).toMatch(/Private beta pricing isn.t final/);
    expect(host.querySelector('a[href="/examples/zenith-export-example.tf"][download]')).not.toBeNull();
  });

  it("labels the link honestly before hydration", () => {
    const html = renderToStaticMarkup(<V2Body href="/waitlist" signedIn={false} />);
    expect(html).toContain("Check early access");
    expect(html).not.toMatch(/Join (?:the )?waitlist/);
  });

  it("only promises joining when public intake is enabled", () => {
    render("/waitlist", false, true);
    expect(links()).toHaveLength(5);
    expect(links().every(link => link.textContent?.trim() === "Join waitlist")).toBe(true);
  });

  it("keeps the sections mounted and sends admitted users to their workspace", () => {
    render();
    const section = host.querySelector("#overview");
    render("/overview", true);
    expect(host.querySelector("#overview")).toBe(section);
    expect(links().every(link => link.getAttribute("href") === "/overview" && link.textContent?.trim() === "Open Zenith")).toBe(true);
    render("/waitlist", true);
    expect(links().every(link => link.textContent?.trim() === "Check access")).toBe(true);
  });

  it("changes the Navigator and infrastructure preview selections", () => {
    render();
    const navigator = host.querySelector<HTMLButtonElement>('#navigator button[data-tab="debug"]')!;
    act(() => navigator.click());
    expect(navigator.getAttribute("aria-selected")).toBe("true");
    expect(host.querySelector("#nav-copy-title")?.textContent).toBe("Trace issues across every service");
    const cost = host.querySelector<HTMLButtonElement>("#pf-tab-cost")!;
    act(() => cost.click());
    expect(cost.getAttribute("aria-selected")).toBe("true");
  });
});
