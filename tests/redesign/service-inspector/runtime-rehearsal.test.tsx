import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RuntimeRehearsal } from "@/components/panels/service/runtime-rehearsal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLElement, root: Root;
beforeEach(()=>{
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(()=>{
  act(()=>root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

const button = (label: string) => Array.from(host.querySelectorAll("button")).find(el=>el.textContent?.trim()===label);
const click = (label: string) => act(()=>button(label)?.click());

describe("runtime rehearsal from the UI", () => {
  it("shows synthetic failures and cancellation without network calls",()=>{
    const fetchSpy=vi.spyOn(globalThis,"fetch");
    act(()=>root.render(<RuntimeRehearsal kind="health"/>));
    expect(host.textContent).toMatch(/Synthetic fixture only/);
    click("Start failing fixture");
    click("Next step");
    click("Next step");
    expect(host.querySelector('[role="status"]')?.textContent).toMatch(/fixture response timed out/);
    expect(button("Cancel rehearsal")).toBeUndefined();

    click("Start passing fixture");
    click("Next step");
    click("Cancel rehearsal");
    expect(host.querySelector('[role="status"]')?.textContent).toMatch(/cancelled/);
    expect(button("Next step")).toBeUndefined();

    click("Start passing fixture");
    for(let step=0;step<3;step++) click("Next step");
    expect(host.querySelector('[role="status"]')?.textContent).toMatch(/does not verify your service/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("has no runnable fixture or misleading result when blocked",()=>{
    act(()=>root.render(<RuntimeRehearsal kind="restart" blocked="Production is excluded"/>));
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Production is excluded");
    expect(host.querySelectorAll("button")).toHaveLength(0);
    expect(host.textContent).not.toContain("Fixture passed");
  });
});
