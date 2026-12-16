import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement as h, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Panel, PanelBody, PanelHeader } from "@/components/ui/panel";
import { ChoiceCard, ChoiceGroup } from "@/components/ui/choice-card";
import { Stepper } from "@/components/ui/stepper";
import { StatTile } from "@/components/ui/stat-tile";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { CoachMark } from "@/components/ui/coach-mark";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let host: HTMLDivElement | undefined;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  vi.restoreAllMocks();
});

function render(node: ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return document.body;
}

const key = (el: Element, k: string) =>
  act(() => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  });

describe("<Panel>", () => {
  function Harness() {
    const [open, setOpen] = useState(false);
    return h("div", null,
      h("button", { type: "button", id: "opener", onClick: () => setOpen(true) }, "open"),
      h(Panel, {
        open,
        onClose: () => setOpen(false),
        children: [
          h(PanelHeader, { key: "h", variant: "task", title: "Domain status", breadcrumb: ["web", "Production"], onBack: () => {} }),
          h(PanelBody, { key: "b", children: h("button", { type: "button" }, "inside") }),
        ],
      }));
  }

  it("is named by its heading, focuses it on open, closes on Esc and returns focus", () => {
    const el = render(h(Harness));
    const opener = el.querySelector<HTMLButtonElement>("#opener")!;
    opener.focus();
    act(() => opener.click());
    const dialog = el.querySelector('[role="dialog"]')!;
    const heading = el.querySelector("h2")!;
    expect(dialog.getAttribute("aria-labelledby")).toBe(heading.id);
    expect(document.activeElement).toBe(heading);
    key(heading, "Escape");
    expect(el.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("closes from the ✕ button", () => {
    const el = render(h(Harness));
    act(() => el.querySelector<HTMLButtonElement>("#opener")!.click());
    act(() => el.querySelector<HTMLButtonElement>('[aria-label="Close panel"]')!.click());
    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe("<ChoiceGroup>", () => {
  it("has one tab stop and moves selection with arrow keys, skipping disabled cards", () => {
    const onChange = vi.fn();
    const el = render(
      h(ChoiceGroup, {
        label: "Size",
        value: "a",
        onChange,
        children: [
          h(ChoiceCard, { key: "a", value: "a", title: "A" }),
          h(ChoiceCard, { key: "b", value: "b", title: "B", disabled: true, disabledReason: "No" }),
          h(ChoiceCard, { key: "c", value: "c", title: "C" }),
        ],
      })
    );
    const radios = [...el.querySelectorAll<HTMLElement>('[role="radio"]')];
    expect(radios.map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    expect(radios[0].getAttribute("aria-checked")).toBe("true");
    radios[0].focus();
    key(radios[0], "ArrowDown");
    expect(onChange).toHaveBeenLastCalledWith("c");
    expect(document.activeElement).toBe(radios[2]);
  });

  it("gives the first enabled card the tab stop when nothing is selected", () => {
    const el = render(
      h(ChoiceGroup, {
        label: "Size",
        value: null,
        onChange: () => {},
        children: [
          h(ChoiceCard, { key: "a", value: "a", title: "A", disabled: true }),
          h(ChoiceCard, { key: "b", value: "b", title: "B" }),
        ],
      })
    );
    expect([...el.querySelectorAll<HTMLElement>('[role="radio"]')].map((r) => r.tabIndex)).toEqual([-1, 0]);
  });
});

describe("<Stepper>", () => {
  it("respects bounds with buttons and keys", () => {
    const onChange = vi.fn();
    const el = render(h(Stepper, { label: "Instances", value: 10, min: 1, max: 10, onChange }));
    const inc = el.querySelector<HTMLButtonElement>('[aria-label="Increase instances"]')!;
    expect(inc.disabled).toBe(true);
    const spin = el.querySelector<HTMLElement>('[role="spinbutton"]')!;
    expect(spin.getAttribute("aria-valuemax")).toBe("10");
    key(spin, "ArrowUp");
    expect(onChange).not.toHaveBeenCalled();
    key(spin, "Home");
    expect(onChange).toHaveBeenLastCalledWith(1);
    act(() => el.querySelector<HTMLButtonElement>('[aria-label="Decrease instances"]')!.click());
    expect(onChange).toHaveBeenLastCalledWith(9);
  });
});

describe("<StatTile selectable>", () => {
  it("is a toggle button reporting its pressed state", () => {
    const onClick = vi.fn();
    const el = render(h(StatTile, { label: "CPU", value: "94%", selectable: true, selected: true, onClick }));
    const btn = el.querySelector("button")!;
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    act(() => btn.click());
    expect(onClick).toHaveBeenCalled();
  });
});

describe("<KeyValueRow variant=action>", () => {
  it("makes the row a button named by label and value", () => {
    const onClick = vi.fn();
    const el = render(h(KeyValueList, null, h(KeyValueRow, { variant: "action", label: "Previous revision", value: "Revision 2", onClick })));
    const btn = el.querySelector("button")!;
    const ids = btn.getAttribute("aria-labelledby")!.split(" ");
    expect(ids.map((id) => document.getElementById(id)!.textContent).join(" ")).toBe("Previous revision Revision 2");
    act(() => btn.click());
    expect(onClick).toHaveBeenCalled();
  });
});

describe("<CoachMark>", () => {
  it("portals a named dialog, closes on Esc and from ✕", () => {
    const onClose = vi.fn();
    const el = render(
      h(CoachMark, { open: true, onClose, anchor: null, title: "Start your first project", step: { current: 1, total: 4 } }, "Body")
    );
    const dialog = el.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain("1 of 4");
    expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)!.textContent).toBe("Start your first project");
    key(document.body, "Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => el.querySelector<HTMLButtonElement>('[aria-label="Close tip"]')!.click());
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
