import { afterEach, describe, expect, it } from "vitest";
import { act, createElement as h, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Step, StepList } from "@/components/ui/step-list";
import { CoachMark, placeCoach } from "@/components/ui/coach-mark";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLDivElement | undefined;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
});

function render(node: ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

describe("<StepList>", () => {
  it("mutes pending titles on the numbered variant (15, 15b, 15c) but not on tiles (39, 40)", () => {
    const steps = [
      h(Step, { key: "a", state: "done", title: "Build" }),
      h(Step, { key: "b", state: "pending", title: "Verify" }),
    ];
    const numbered = render(h(StepList, { label: "Deployment steps", children: steps }));
    const title = [...numbered.querySelectorAll("li span")].find((el) => el.textContent === "Verify")!;
    expect(title.className).toContain("text-ink-mute");
    act(() => root!.unmount());
    host!.remove();

    const tiles = render(h(StepList, { variant: "tile", label: "Access checks", children: steps }));
    const tileTitle = [...tiles.querySelectorAll("li span")].find((el) => el.textContent === "Verify")!;
    expect(tileTitle.className).toContain("text-ink");
    expect(tileTitle.className).not.toContain("text-ink-mute");
    expect(tiles.querySelector('[aria-label="Access checks"]')!.textContent).toContain("Waiting");
  });

  it("marks the active step as the current one", () => {
    const el = render(
      h(StepList, {
        variant: "tile",
        children: [
          h(Step, { key: "a", state: "done", title: "Connection details" }),
          h(Step, { key: "b", state: "active", title: "Test connection" }),
        ],
      })
    );
    expect(el.querySelector('[aria-current="step"]')!.textContent).toContain("Test connection");
  });
});

describe("placeCoach", () => {
  const card = { width: 352, height: 200 };
  const vp = { width: 1440, height: 900 };

  it("keeps the card beside an anchor that is scrolled out of view", () => {
    const below = placeCoach({ top: 2400, left: 100, width: 160, height: 44 }, card, vp);
    expect(below.side).toBe("right");
    expect(below.top).toBe(2400 + 22 - 100);
    expect(below.arrow).toBe(100);
  });
});

describe("<CoachMark>", () => {
  it("draws in document coordinates, so it scrolls with its anchor", () => {
    const anchor = document.createElement("button");
    document.body.appendChild(anchor);
    anchor.getBoundingClientRect = () => ({ top: 300, left: 100, width: 160, height: 44, right: 260, bottom: 344, x: 100, y: 300, toJSON: () => ({}) });
    Object.defineProperty(window, "scrollY", { configurable: true, value: 500 });
    render(h(CoachMark, { open: true, onClose: () => {}, anchor: { current: anchor }, title: "Start your first project" }));
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.className).toContain("absolute");
    expect(parseFloat(dialog.style.top)).toBeGreaterThan(500);
    Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
    anchor.remove();
  });
});
