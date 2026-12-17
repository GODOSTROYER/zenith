import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement as h, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Switch } from "@/components/ui/switch";
import { ToggleRow } from "@/components/ui/toggle-row";
import { Field } from "@/components/ui/field";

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

const described = (el: Element) =>
  (el.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .filter(Boolean)
    .map((id) => document.getElementById(id)?.textContent);

describe("<Switch aria-describedby>", () => {
  it("passes the description through and merges it with a Field's help", () => {
    const el = render(
      h("div", null,
        h("p", { id: "why" }, "Applies at once."),
        h(Field, { label: "Autoscaling", help: "Adjust capacity as traffic changes.",
          children: h(Switch, { checked: false, onChange: () => {}, "aria-describedby": "why" }) }))
    );
    const sw = el.querySelector('[role="switch"]')!;
    expect(described(sw)).toEqual(["Applies at once.", "Adjust capacity as traffic changes."]);
  });

  it("has no aria-describedby when nothing describes it", () => {
    const el = render(h(Switch, { checked: true, onChange: () => {}, label: "Automatic deploys" }));
    expect(el.querySelector('[role="switch"]')!.hasAttribute("aria-describedby")).toBe(false);
  });
});

describe("<ToggleRow>", () => {
  it("names the switch by its title and describes it by help and the disabled reason", () => {
    const onChange = vi.fn();
    const el = render(
      h(ToggleRow, {
        title: "Can approve production",
        description: "Approve deploys to Production.",
        checked: false,
        onChange,
        disabled: true,
        disabledReason: "Owners always approve.",
      })
    );
    const sw = el.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(el.querySelector(`label[for="${sw.id}"]`)!.textContent).toBe("Can approve production");
    expect(described(sw)).toEqual(["Approve deploys to Production.", "Owners always approve."]);
    expect(sw.disabled).toBe(true);
  });

  it("toggles on click", () => {
    const onChange = vi.fn();
    const el = render(h(ToggleRow, { title: "Automatic deploys", checked: true, onChange }));
    const sw = el.querySelector<HTMLButtonElement>('[role="switch"]')!;
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(sw.hasAttribute("aria-describedby")).toBe(false);
    act(() => sw.click());
    expect(onChange).toHaveBeenCalledWith(false);
  });
});
