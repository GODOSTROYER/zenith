/**
 * ServiceNodeCard (component sheet): presentational, usable outside React
 * Flow; variants, honesty labels and the ⋯ menu.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ServiceNodeCard, type ServiceNodeCardProps } from "@/components/map/service-node-card";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function render(props: Partial<ServiceNodeCardProps> = {}): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() =>
    root!.render(
      createElement(ServiceNodeCard, {
        name: "api",
        mark: "api",
        address: "api.atlas.app",
        status: { label: "Online", tone: "ok", simulated: false },
        meta: { kind: "replicas", count: 3 },
        ...props,
      })
    )
  );
  return host.firstElementChild as HTMLElement;
}

describe("ServiceNodeCard", () => {
  it("draws name, address, status and replicas", () => {
    const card = render();
    expect(card.textContent).toContain("api");
    expect(card.textContent).toContain("api.atlas.app");
    expect(card.textContent).toContain("Online");
    expect(card.textContent).toContain("3 replicas");
    expect(card.dataset.variant).toBe("full");
  });

  it("says 1 replica, Direct and the provider", () => {
    expect(render({ meta: { kind: "replicas", count: 1 } }).textContent).toContain("1 replica");
    act(() => root?.unmount());
    expect(render({ meta: { kind: "direct" } }).textContent).toContain("Direct");
    act(() => root?.unmount());
    expect(render({ meta: { kind: "provider", label: "AWS" } }).textContent).toContain("AWS");
  });

  it("labels simulated health visibly and in the tooltip (D2)", () => {
    const card = render({ status: { label: "Online", tone: "ok", simulated: true } });
    expect(card.textContent).toContain("Simulated");
    expect(card.querySelector('[title^="Simulated health"]')).not.toBeNull();
  });

  it("shows the ⋯ button only with onMenu, and it does not bubble a click", () => {
    expect(render().querySelector("button")).toBeNull();
    act(() => root?.unmount());
    const onMenu = vi.fn();
    const onClick = vi.fn();
    const card = render({ onMenu, onClick });
    act(() => card.querySelector("button")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(onMenu).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("changed: orange border and the change line in place of the meta", () => {
    const card = render({ changed: "3 → 4 replicas", changedStatus: "Scaling" });
    expect(card.className).toContain("border-signal");
    expect(card.textContent).toContain("3 → 4 replicas");
    expect(card.textContent).toContain("Scaling");
    expect(card.textContent).not.toContain("3 replicas");
  });

  it("compact keeps status in the header row and passes data-tour and HTML props", () => {
    const card = render({ variant: "compact", tour: "canvas-node", role: "button", tabIndex: 0, "aria-label": "api card" } as Partial<ServiceNodeCardProps>);
    expect(card.dataset.variant).toBe("compact");
    expect(card.dataset.tour).toBe("canvas-node");
    expect(card.getAttribute("role")).toBe("button");
    expect(card.getAttribute("aria-label")).toBe("api card");
    expect(card.firstElementChild?.textContent).toContain("Online");
  });

  it("ghosts a staged delete", () => {
    const card = render({ diff: "delete" });
    expect(card.textContent).toContain("Removed on next deploy");
    expect(card.textContent).toContain("removing");
    expect(card.className).toContain("border-dashed");
  });
});
