/** D3: the new-environment form offers the management mode and passes it to env.create. */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NewEnvironmentForm } from "@/app/(product)/p/[slug]/settings/environments/new-environment-form";

vi.mock("@/app/(product)/p/[slug]/settings/access", () => ({ useGate: () => () => undefined }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });

const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text)!;

it("submits the chosen management mode, and nothing when none is chosen", () => {
  const submit = vi.fn();
  act(() => root.render(<NewEnvironmentForm connections={[]} providerById={new Map()} role="editor" onSubmit={submit} />));
  act(() => button("New environment").click());
  const input = host.querySelector<HTMLInputElement>('input[placeholder="staging-2"]')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "qa");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const group = host.querySelector('[role="radiogroup"]')!;
  expect(group.getAttribute("aria-label")).toBe("How Zenith runs the new environment");
  act(() => button("Preview and create").click());
  expect(submit.mock.lastCall![0]).not.toHaveProperty("managementMode");

  act(() => group.querySelector<HTMLButtonElement>('[data-mode="manual"]')!.click());
  act(() => button("Preview and create").click());
  expect(submit).toHaveBeenLastCalledWith({ name: "qa", class: "staging", connectionId: undefined, managementMode: "manual" });
});
